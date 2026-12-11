import { sql } from 'drizzle-orm';
import { tickets } from '#/db/tickets.ts';
import type { TicketField } from './properties.ts';

/** A ticket's field as the people outside read it: its choices by their labels. */
type ShownField = Pick<TicketField, 'id' | 'label' | 'type'> & { value: unknown };

/** Each ticket's values of `fields` that are filled in, with the fields' names and no other value. */
export const valuesOf = (fields: TicketField[]) => {
  const shown = fields.map(({ id, label, type, options }) => ({
    id,
    label,
    type,
    labels: Object.fromEntries(options.map((option) => [option.value, option.label])),
  }));

  return sql<ShownField[]>`coalesce((
    select jsonb_agg(
      (field - 'labels') || jsonb_build_object('value',
        case jsonb_typeof(value)
          when 'array' then (
            select jsonb_agg(coalesce(field -> 'labels' -> (item #>> '{}'), item) order by place)
            from jsonb_array_elements(value) with ordinality as items(item, place)
          )
          else coalesce(field -> 'labels' -> (value #>> '{}'), value)
        end)
      order by nth)
    from jsonb_array_elements(${JSON.stringify(shown)}::jsonb) with ordinality as shown(field, nth)
    cross join lateral (select ${tickets.propertiesData} -> (field ->> 'id') as value) as held
    where value not in ('null'::jsonb, '""'::jsonb, '[]'::jsonb)
  ), '[]'::jsonb)`;
};
