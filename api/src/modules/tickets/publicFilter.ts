import { ORPCError } from '@orpc/server';
import { and, inArray, sql } from 'drizzle-orm';
import type { Request } from 'express';
import { z } from 'zod';
import { pipelineStatuses, STATUS_TYPES, tickets } from '#/db/tickets.ts';
import type { TicketField } from './properties.ts';
import { numbered } from './shownPublicly.ts';

/** A query parameter given once or several times: any of its values. */
const anyOf = <T extends z.ZodType>(value: T) =>
  z.preprocess((given) => [given].flat(), z.array(value).max(50));

const Stages = anyOf(z.coerce.number().pipe(z.enum(STATUS_TYPES)));

const Values = anyOf(z.string().max(500));

const FIELD = 'field.';

/** Whether a ticket's `field` reads as one of `values`: a choice by its label, as it is shown. */
const holds = ({ id, options }: TicketField, values: string[]) => {
  const kept = [
    ...options.filter(({ label }) => values.includes(label)).map(({ value }) => value),
    ...values.filter((value) => options.every((option) => option.value !== value)),
  ];

  return sql`exists (
    select 1
    from (select ${tickets.propertiesData} -> ${id}::text as value) as held
    cross join lateral jsonb_array_elements_text(
      case jsonb_typeof(value) when 'array' then value else jsonb_build_array(value) end
    ) as item
    where item = any(${sql.param(kept)}::text[])
  )`;
};

/**
 * What `query` narrows a public list to: `number`, one ticket's, `statusType`, the stages
 * (`STATUS_TYPES`), and `field.<id>`, a field's values as the list shows them. Either may repeat, for any of its
 * values. Refuses a field outside `fields`, whose values it would give away.
 */
export const publicFilter = (query: Request['query'], fields: TicketField[]) => {
  const stages = Stages.optional().parse(query.statusType);

  const held = Object.entries(query)
    .filter(([key]) => key.startsWith(FIELD))
    .map(([key, values]) => {
      const field = fields.find(({ id }) => id === key.slice(FIELD.length));

      if (!field)
        throw new ORPCError('BAD_REQUEST', { message: 'Filter by a field the pipeline shows' });

      return holds(field, Values.parse(values));
    });

  const number = z.string().max(100).optional().parse(query.number);

  return and(
    number ? numbered(number) : undefined,
    stages && inArray(pipelineStatuses.type, stages),
    ...held,
  );
};
