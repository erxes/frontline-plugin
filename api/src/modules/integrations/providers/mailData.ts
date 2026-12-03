import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { messages } from '#/db/inbox.ts';

const AddressEntry = z.union([
  z.string(),
  z.object({ name: z.string().optional(), address: z.string() }),
]);

const AddressList = z.union([AddressEntry, z.array(AddressEntry)]);

/** Normalizes any mail address field (`string`, `{ address }`, or array of either) to lowercase emails. */
export const addressesOf = (value: z.infer<typeof AddressList> | undefined): string[] => {
  if (!value) return [];

  const list = Array.isArray(value) ? value : [value];

  return [
    ...new Set(
      list
        .map((entry) => (typeof entry === 'string' ? entry : entry.address).trim().toLowerCase())
        .filter(Boolean),
    ),
  ];
};

/**
 * What a mail message keeps in `providerData` for threading and display: compatible with both
 * frontline's own IMAP/SMTP messages and emails imported from old erxes.
 */
export const MailData = z.object({
  subject: z.string().optional(),
  root: z.string().optional(),
  inReplyTo: z.string().nullable().optional(),
  references: z.union([z.string(), z.array(z.string())]).optional(),
  from: AddressList.optional(),
  to: AddressList.optional(),
  cc: AddressList.optional(),
  bcc: AddressList.optional(),
});

export type MailData = z.infer<typeof MailData>;

/** A reply's subject: the one it answers, with one `Re:`. */
export const replySubject = (subject: string) =>
  !subject || /^re:/i.test(subject) ? subject : `Re: ${subject}`;

/** SQL extracting a flat `text[]` of lowercase email addresses from `provider_data -> key`. */
const mailAddressArraySql = (key: 'to' | 'cc' | 'bcc') => sql<string[]>`coalesce(
  case
    when jsonb_typeof(${messages.providerData} -> ${sql.raw(`'${key}'`)}) = 'array' then array(
      select lower(trim(val))
      from (
        select coalesce(
          elem ->> 'address',
          case when jsonb_typeof(elem) = 'string' then elem #>> '{}' end
        ) as val
        from jsonb_array_elements(${messages.providerData} -> ${sql.raw(`'${key}'`)}) as elem
      ) parsed
      where val is not null and trim(val) <> ''
    )
    when jsonb_typeof(${messages.providerData} -> ${sql.raw(`'${key}'`)}) = 'object'
      and trim(coalesce(${messages.providerData} -> ${sql.raw(`'${key}'`)} ->> 'address', '')) <> ''
      then array[lower(trim(${messages.providerData} -> ${sql.raw(`'${key}'`)} ->> 'address'))]
    when jsonb_typeof(${messages.providerData} -> ${sql.raw(`'${key}'`)}) = 'string'
      and trim(${messages.providerData} ->> ${sql.raw(`'${key}'`)}) <> ''
      then array[lower(trim(${messages.providerData} ->> ${sql.raw(`'${key}'`)}))]
    else array[]::text[]
  end,
  array[]::text[]
)`;

/** Flat email header columns projected directly from `messages.provider_data`. */
export const mailHeaderColumns = {
  mailSubject: sql<string | null>`nullif(${messages.providerData} ->> 'subject', '')`,
  mailFrom: sql<string | null>`nullif(
    lower(trim(coalesce(
      ${messages.providerData} -> 'from' ->> 'address',
      ${messages.providerData} -> 'from' -> 0 ->> 'address',
      case when jsonb_typeof(${messages.providerData} -> 'from') = 'string'
        then ${messages.providerData} ->> 'from' end,
      case when jsonb_typeof(${messages.providerData} -> 'from' -> 0) = 'string'
        then ${messages.providerData} -> 'from' ->> 0 end
    ))),
    ''
  )`,
  mailTo: mailAddressArraySql('to'),
  mailCc: mailAddressArraySql('cc'),
  mailBcc: mailAddressArraySql('bcc'),
};

/** Schema fields matching `mailHeaderColumns` on message API outputs. */
export const MailHeaderFields = {
  mailSubject: z.string().nullable(),
  mailFrom: z.string().nullable(),
  mailTo: z.array(z.string()),
  mailCc: z.array(z.string()),
  mailBcc: z.array(z.string()),
};

/** A list of valid email addresses accepted on mail reply, compose and forward inputs. */
export const MailRecipientsInput = z.array(z.email().max(320)).max(50);
