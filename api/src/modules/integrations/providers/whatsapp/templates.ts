import type { PluginMember } from '@erxes/plugin-sdk';
import { ORPCError } from '@orpc/server';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { withOrg } from '#/db/client.ts';
import { integrations } from '#/db/inbox.ts';
import { readsWithCore, writesWithCore } from '#/orpc.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { clearDraft } from '#/modules/inbox/agentDrafts.ts';
import { takeOver } from '#/modules/inbox/assign.ts';
import { postMessage } from '#/modules/inbox/post.ts';
import { conversationsFor } from '#/modules/inbox/shared.ts';
import { markRefused } from '../../health.ts';
import { openSecret } from '../../secrets.ts';
import { accountRow } from '../../store.ts';
import { Secret, Settings, setupError, templatesOf } from './graph.ts';

type Component = Awaited<ReturnType<typeof templatesOf>>[number]['components'][number];

const variable = /\{\{\s*([a-z0-9_]+)\s*\}\}/g;

/** The body's variables, each once, in the order Meta numbers or names them. */
const variablesOf = (text: string) => {
  const keys = [...new Set([...text.matchAll(variable)].map((match) => match[1] ?? ''))];

  return keys.every((key) => /^\d+$/.test(key))
    ? keys.toSorted((a, b) => Number(a) - Number(b))
    : keys;
};

/** Frontline fills body variables only: no media headers, other variables or special buttons. */
const sendable = (component: Component) => {
  if (component.type === 'BODY') return Boolean(component.text);

  if (component.type === 'HEADER')
    return component.format === 'TEXT' && !component.text?.includes('{{');

  if (component.type === 'BUTTONS')
    return Boolean(
      component.buttons?.every(
        ({ type, url }) =>
          type === 'QUICK_REPLY' ||
          type === 'PHONE_NUMBER' ||
          (type === 'URL' && !url?.includes('{{')),
      ),
    );

  return component.type === 'FOOTER';
};

const Template = z.object({
  name: z.string(),
  language: z.string(),
  header: z.string().nullable(),
  body: z.string(),
  footer: z.string().nullable(),
  variables: z.array(z.string()),
});

/** The conversation's WhatsApp number and its account's approved templates Frontline can send. */
const approvedFor = async (member: PluginMember, conversationId: string) => {
  const row = await withOrg(member.orgId, async (tx) => {
    const [conversation] = await conversationsFor(tx, member, [conversationId]);

    const [integration] = await tx
      .select({ kind: integrations.kind, config: integrations.config })
      .from(integrations)
      .where(eq(integrations.id, conversation?.integrationId ?? ''));

    if (integration?.kind !== 'whatsapp')
      throw new ORPCError('BAD_REQUEST', { message: 'This is not a WhatsApp conversation' });

    return accountRow(tx, z.string().parse(integration.config.accountId));
  });

  const { wabaId } = Settings.parse(row.config);
  const { token } = openSecret(row.orgId, row.secret, Secret);

  const all = await templatesOf(token, wabaId).catch(async (error: unknown) => {
    await markRefused(row, error);

    return setupError(error);
  });

  return all
    .filter(
      ({ status, category, components }) =>
        status === 'APPROVED' &&
        category !== 'AUTHENTICATION' &&
        components.every((component) => sendable(component)),
    )
    .map(({ name, language, components }) => {
      const textOf = (type: string) =>
        components.find((component) => component.type === type)?.text ?? null;

      const body = textOf('BODY') ?? '';

      return {
        name,
        language,
        header: textOf('HEADER'),
        body,
        footer: textOf('FOOTER'),
        variables: variablesOf(body),
      };
    });
};

const list = readsWithCore(
  PERMISSIONS.inboxView,
  z.object({ conversationId: z.string() }),
  (member, input) => approvedFor(member, input.conversationId),
)
  .route({ summary: "List the approved WhatsApp templates of a conversation's business account" })
  .output(z.object({ templates: z.array(Template) }))
  .handler(({ context: { fromCore } }) => ({ templates: fromCore }));

/** Meta refuses new lines, tabs and runs of four spaces in a variable's value. */
const Value = z
  .string()
  .trim()
  .min(1)
  .max(1024)
  .regex(/^(?!.* {4})[^\n\r\t]*$/);

const send = writesWithCore(
  PERMISSIONS.inboxView,
  z.object({
    conversationId: z.string(),
    name: z.string().min(1).max(512),
    language: z.string().min(2).max(20),
    values: z.record(z.string(), Value).default({}),
  }),
  async (member, input) => {
    const template = (await approvedFor(member, input.conversationId)).find(
      ({ name, language }) => name === input.name && language === input.language,
    );

    const values = template?.variables.map((key) => ({ key, text: input.values[key] }));

    if (!template || !values?.every(({ text }) => text))
      throw new ORPCError('BAD_REQUEST', {
        message: 'Pick an approved template and fill in all of its variables.',
      });

    const content = [template.header, template.body, template.footer]
      .filter(Boolean)
      .join('\n\n')
      .replace(variable, (match, key: string) => input.values[key] ?? match);

    return {
      content,
      template: {
        name: template.name,
        language: { code: template.language },
        ...(values.length && {
          components: [
            {
              type: 'body',
              parameters: values.map(({ key, text }) => ({
                type: 'text',
                text,
                ...(!/^\d+$/.test(key) && { parameter_name: key }),
              })),
            },
          ],
        }),
      },
    };
  },
)
  .route({ summary: 'Send an approved WhatsApp template, also after the 24-hour window' })
  .output(z.object({ id: z.string() }))
  .handler(async ({ input, context: { tx, member, fromCore } }) => {
    const [conversation] = await conversationsFor(tx, member, [input.conversationId]);

    if (!conversation) throw new ORPCError('NOT_FOUND', { message: 'No such conversation' });

    await takeOver(tx, [conversation.id]);
    // The template answers the customer, so a shadow agent's draft has had its turn.
    await clearDraft(tx, conversation.id);

    const { id } = await postMessage(tx, member, conversation, {
      content: fromCore.content,
      html: null,
      attachments: [],
      internal: false,
      mentionedUserIds: [],
      replyToId: null,
      providerData: { template: fromCore.template },
    });

    return { id };
  });

export const templateProcedures = { templates: list, sendTemplate: send };
