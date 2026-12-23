import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it, vi } from 'vite-plus/test';
import { z } from 'zod';
import { only } from '#/test/filter.ts';
import { serve } from '#/test/http.ts';
import { clientAs } from '#/test/member.ts';
import { fakeCoreSessions } from '#/test/session.ts';

// Core finds or makes the customer of each email: `customer-<email>`.
vi.mock('#/core.ts', async (importOriginal) =>
  (await import('../../integrations/__tests__/standIns.ts')).coreStandIn(await importOriginal()),
);

const api = serve('');

let tokens: Awaited<ReturnType<typeof fakeCoreSessions>>;

beforeAll(async () => {
  tokens = await fakeCoreSessions();
});

const Created = z.object({ submissionId: z.string(), customerId: z.string().nullable() });

/** Sends answers to the form as its embed does. */
const submit = async (
  owner: ReturnType<typeof clientAs>,
  formId: string,
  answers: Record<string, unknown>,
) => {
  // The embed gives the form's page, `/forms/:key/:code`; its answers go to the public API.
  const { url } = await owner.forms.embed({ id: formId });
  const [, , key, code] = new URL(url).pathname.split('/');

  return api.post(`/api/public/${key}/forms/${code}`, { answers });
};

describe('form conversations', () => {
  it("makes each submission a conversation of the form's channel that takes notes only", async () => {
    const owner = clientAs('org-fc-live');
    const channel = await owner.channels.create({ name: 'Sales' });

    const form = await owner.forms.create({
      channelId: channel.id,
      name: 'Contact',
      title: 'Talk to us',
    });

    const email = await owner.forms.fields.add({
      formId: form.id,
      type: 'core:customer:email',
      label: 'Email',
    });

    const topic = await owner.forms.fields.add({ formId: form.id, type: 'text', label: 'Topic' });

    const sent = await submit(owner, form.id, {
      [topic.id]: 'Refund',
      [email.id]: 'ada@example.com',
    });

    expect(sent.status).toBe(201);

    const { submissionId } = Created.parse(sent.body);
    const formKind = { channelId: channel.id, filter: only('subject.kind', 'form') };
    const { conversations } = await owner.conversations.list(formKind);

    expect(conversations).toMatchObject([
      {
        kind: 'form',
        integrationName: 'Forms',
        customerId: 'customer-ada@example.com',
        content: 'Contact',
        status: 'new',
      },
    ]);

    const conversationId = conversations[0]?.id ?? '';

    // The answers show in the form's order, under its title.
    expect((await owner.conversations.messages.list({ conversationId })).messages).toMatchObject([
      {
        customerId: 'customer-ada@example.com',
        content: 'Contact',
        blocks: [
          {
            kind: 'form',
            title: 'Talk to us',
            answers: [
              { label: 'Email', value: 'ada@example.com' },
              { label: 'Topic', value: 'Refund' },
            ],
          },
        ],
      },
    ]);
    await expect(owner.forms.submissions.get({ id: submissionId })).resolves.toMatchObject({
      conversationId,
    });

    await expect(
      owner.conversations.messages.create({ conversationId, content: 'Thanks' }),
    ).rejects.toMatchObject({ message: 'This conversation takes internal notes only' });
    await expect(
      owner.conversations.messages.create({
        conversationId,
        content: 'Called back',
        internal: true,
      }),
    ).resolves.toMatchObject({ internal: true });

    // Each submission is its own conversation in the channel's one Forms integration, including
    // an anonymous one with no customer identity fields.
    expect((await submit(owner, form.id, { [email.id]: 'bo@example.com' })).status).toBe(201);

    const anon = await submit(owner, form.id, { [topic.id]: 'Nobody' });

    expect(anon.status).toBe(201);

    const anonBody = Created.parse(anon.body);

    expect(anonBody.customerId).toBeTruthy();

    const all = (await owner.conversations.list(formKind)).conversations;

    expect(all.map((conversation) => conversation.customerId)).toEqual([
      anonBody.customerId,
      'customer-bo@example.com',
      'customer-ada@example.com',
    ]);
    expect(new Set(all.map((conversation) => conversation.integrationId)).size).toBe(1);

    const anonConversation = all[0];

    expect(
      (await owner.conversations.messages.list({ conversationId: anonConversation?.id ?? '' }))
        .messages,
    ).toMatchObject([
      {
        blocks: [
          {
            kind: 'form',
            title: 'Talk to us',
            answers: [{ label: 'Topic', value: 'Nobody' }],
          },
        ],
      },
    ]);

    // The sidebar counts the kind under the channel, and its filter finds them beside other kinds.
    const counts = await owner.conversations.counts({});

    expect(counts.channels.find((one) => one.id === channel.id)?.kinds).toContainEqual(
      expect.objectContaining({ kind: 'form' }),
    );
    await expect(
      owner.integrations.create({ channelId: channel.id, kind: 'form', name: 'Forms' }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });

    // An archived Forms integration takes no more; the submission is still kept.
    await owner.integrations.update({ id: all[0]?.integrationId ?? '', isActive: false });

    expect((await submit(owner, form.id, { [email.id]: 'cy@example.com' })).status).toBe(201);
    expect((await owner.conversations.list(formKind)).conversations).toHaveLength(3);
    await expect(owner.forms.get({ id: form.id })).resolves.toMatchObject({ submissionCount: 4 });
  });

  it('brings an imported answer in as a resolved conversation showing it', async () => {
    const orgId = `org-fc-${randomUUID()}`;
    const owner = clientAs(orgId);
    const channel = await owner.channels.create({ name: 'Support', memberIds: ['user-1'] });
    const form = await owner.forms.create({ channelId: channel.id, name: 'Contact' });

    await owner.forms.fields.add({ formId: form.id, type: 'text', label: 'Topic' });
    await owner.forms.fields.add({ formId: form.id, type: 'number', label: 'Seats' });

    const requestId = randomUUID();

    // Core's import of a submissions file, one row, signed over its body.
    const request = {
      requestId,
      orgId,
      userId: 'user-1',
      type: 'frontline:form_submission',
      kind: 'import',
      importId: randomUUID(),
      mode: 'create',
      dryRun: false,
      rows: [
        {
          rowNumber: 2,
          values: {
            form: 'Contact',
            customer: 'ada@example.com',
            answers: 'Topic: refund; Seats: 2',
          },
        },
      ],
    };

    const token = await tokens.transfer(JSON.stringify(request), { requestId, orgId });

    expect((await api.post('/api/transfer/import', request, token)).body).toMatchObject({
      rows: [{ rowNumber: 2, action: 'create' }],
    });

    const { conversations } = await owner.conversations.list({
      channelId: channel.id,
      filter: JSON.stringify({
        match: 'all',
        rules: [
          { path: 'subject.kind', op: 'in', value: ['form'] },
          { path: 'subject.status', op: 'in', value: ['resolved'] },
        ],
      }),
    });

    const [submission] = (await owner.forms.submissions.list({ formId: form.id })).submissions;

    expect(conversations).toMatchObject([
      {
        id: submission?.conversationId,
        customerId: 'customer-ada@example.com',
        content: 'Contact',
      },
    ]);
    expect(
      (await owner.conversations.messages.list({ conversationId: conversations[0]?.id ?? '' }))
        .messages,
    ).toMatchObject([
      {
        blocks: [
          {
            kind: 'form',
            title: 'Contact',
            answers: [
              { label: 'Topic', value: 'refund' },
              { label: 'Seats', value: 2 },
            ],
          },
        ],
      },
    ]);
  });
});
