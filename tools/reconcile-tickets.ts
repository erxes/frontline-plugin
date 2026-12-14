// Use the target plugin's API environment, including DATA_URL, CORE_URL and PLUGIN_SECRET.
// node tools/reconcile-tickets.ts --org ORG [--apply] < snapshot.json
// Feed a dated export with core member/customer ids and field options. Never replay a later edit.
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { Client } from 'pg';
import { type JSONType, z } from 'zod';
import { config } from '../api/src/config.ts';
import { chunks, core } from '../api/src/core.ts';
import { ticketOption } from '../api/src/modules/tickets/conditions.ts';

const id = z.string().min(1);
const time = z.iso.datetime({ offset: true });

const snapshot = z
  .object({
    orgId: id,
    capturedAt: time,
    memberIds: id.array(),
    customerIds: id.array(),
    fields: z.array(
      z.object({
        id,
        sourceId: id.optional(),
        type: id,
        options: z.array(z.object({ value: id, label: id, sourceId: id.optional() })).default([]),
      }),
    ),
    integrations: z.array(z.object({ id, channelId: id, logo: id.nullable() })).default([]),
    tickets: z.array(
      z.object({
        id,
        channelId: id,
        statusId: id,
        departmentId: id.nullable(),
        assigneeId: id.nullable(),
        customerId: id.nullable(),
        propertiesData: z.record(id, z.json()),
      }),
    ),
    moves: z
      .array(
        z.object({
          id,
          ticketId: id,
          fromStatusId: id,
          toStatusId: id,
          createdAt: time,
          createdBy: id.nullable(),
        }),
      )
      .default([]),
  })
  .parse(JSON.parse(readFileSync(0, 'utf8')));

const {
  values: { apply, org: target },
} = parseArgs({ options: { org: { type: 'string' }, apply: { type: 'boolean', default: false } } });

const org = id.parse(target);

if (snapshot.orgId !== org) throw new Error('The snapshot belongs to another organisation');

const targetCore = core.forOrg(org);

const verifiedIds = async (kind: 'users' | 'customers', ids: string[]) => {
  const found = new Set<string>();

  for (const list of chunks(ids)) {
    const { data } = await targetCore[kind].list({ ids: list.join(','), limit: list.length });

    for (const row of data) found.add(row.id);
  }

  return found;
};

const members = await verifiedIds('users', snapshot.memberIds);
const customers = await verifiedIds('customers', snapshot.customerIds);
const client = new Client({ connectionString: config.dataUrl });
const fields = new Map(snapshot.fields.map((field) => [field.sourceId ?? field.id, field]));
const unmatched: string[] = [];
const edits: string[] = [];
const changes: string[] = [];

const mapFields = (ticket: (typeof snapshot.tickets)[number]) =>
  Object.fromEntries<JSONType>(
    Object.entries(ticket.propertiesData).map(([key, value]) => {
      const field = fields.get(key);

      if (!field) unmatched.push(`field/${ticket.id}/${key}`);

      if (!field || value === null || !['select', 'multiSelect'].includes(field.type))
        return [field?.id ?? key, value] as const;

      const choices = [value].flat().map((raw) => {
        const option = ticketOption(field.options, raw);

        if (!option) unmatched.push(`option/${ticket.id}/${key}`);

        return option?.value ?? null;
      });

      if (field.type === 'select' && choices.length !== 1)
        unmatched.push(`single/${ticket.id}/${key}`);

      return [field.id, field.type === 'select' ? (choices[0] ?? null) : choices] as const;
    }),
  );

const reconcile = async (ticket: (typeof snapshot.tickets)[number]) => {
  const before = unmatched.length;
  const properties = mapFields(ticket);

  if (ticket.customerId && !customers.has(ticket.customerId))
    unmatched.push(`customer/${ticket.id}`);

  if (ticket.assigneeId && !members.has(ticket.assigneeId)) unmatched.push(`member/${ticket.id}`);

  const {
    rows: [current],
  } = await client.query<{ later: boolean; linked: boolean; changed: boolean }>(
    `
    select updated_at > $3 as later,
      channel_id = $4 and status_id = $5 and ($6::text is null or exists
        (select 1 from frontline_teams where kind='department' and id=$6 and org_id=$1)) as linked,
      (department_id,assignee_id,customer_id,properties_data) is distinct from ($6::text,$7::text,$8::text,properties_data || $9::jsonb) as changed
    from frontline_tickets where org_id=$1 and id=$2 for update`,
    [
      org,
      ticket.id,
      snapshot.capturedAt,
      ticket.channelId,
      ticket.statusId,
      ticket.departmentId,
      ticket.assigneeId,
      ticket.customerId,
      JSON.stringify(properties),
    ],
  );

  if (current?.later) {
    unmatched.length = before;
    edits.push(ticket.id);
  } else if (!current?.linked) unmatched.push(`ticket/${ticket.id}`);
  else if (current.changed && unmatched.length === before) {
    changes.push(ticket.id);
    await client.query(
      `update frontline_tickets set department_id=$3,assignee_id=$4,customer_id=$5,
        properties_data=properties_data || $6::jsonb, updated_at=$7 where org_id=$1 and id=$2`,
      [
        org,
        ticket.id,
        ticket.departmentId,
        ticket.assigneeId,
        ticket.customerId,
        JSON.stringify(properties),
        snapshot.capturedAt,
      ],
    );
  }
};

await client.connect();

try {
  await client.query('begin');
  await client.query("select set_config('app.org_id',$1,true)", [org]);

  for (const ticket of snapshot.tickets) await reconcile(ticket);

  for (const integration of snapshot.integrations) {
    const {
      rows: [row],
    } = await client.query<{ later: boolean; matches: boolean }>(
      `
      select updated_at>$3 as later,channel_id=$4 and (config->>'logo') is not distinct from $5::text as matches
      from frontline_integrations where org_id=$1 and id=$2`,
      [org, integration.id, snapshot.capturedAt, integration.channelId, integration.logo],
    );

    if (row?.later) edits.push(integration.id);
    else if (!row?.matches) unmatched.push(`channel-or-logo/${integration.id}`);
  }

  for (const move of snapshot.moves) {
    if (Date.parse(move.createdAt) > Date.parse(snapshot.capturedAt)) {
      edits.push(move.id);
      continue;
    }

    if (move.createdBy && !members.has(move.createdBy)) {
      unmatched.push(`actor/${move.id}`);
      continue;
    }

    const {
      rows: [row],
    } = await client.query<{ event: string | null }>(
      `
      select core_publish_event($1,'frontline','frontline.ticket.moved',
        p_entity_type=>'frontline.ticket',p_entity_id=>t.id,p_actor_user_id=>$5,p_occurred_at=>$6,
        p_dedupe_key=>$7,p_summary=>'Moved from '||a.name||' to '||b.name,
        p_payload=>jsonb_build_object('fromStatusId',a.id,'toStatusId',b.id)) as event
      from frontline_tickets t join frontline_pipeline_statuses a on a.org_id=t.org_id and a.id=$3
      join frontline_pipeline_statuses b on b.org_id=t.org_id and b.id=$4 where t.org_id=$1 and t.id=$2`,
      [
        org,
        move.ticketId,
        move.fromStatusId,
        move.toStatusId,
        move.createdBy,
        move.createdAt,
        `legacy-move:${move.id}`,
      ],
    );

    if (!row) unmatched.push(`move/${move.id}`);
    else if (row.event) changes.push(move.id);
  }

  const stages = await client.query(
    `select status_id,count(*)::int as count from frontline_tickets where org_id=$1 group by status_id order by status_id`,
    [org],
  );

  const source = Object.fromEntries(
    Array.from(
      Map.groupBy(snapshot.tickets, (ticket) => ticket.statusId),
      ([status, rows]) => [status, rows.length],
    ),
  );

  await client.query(apply ? 'commit' : 'rollback');
  process.stdout.write(
    JSON.stringify({
      apply,
      capturedAt: snapshot.capturedAt,
      source,
      target: stages.rows,
      changes,
      edits,
      unmatched,
    }) + '\n',
  );
} finally {
  await client.end();
}
