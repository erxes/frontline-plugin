import { eq, sql } from 'drizzle-orm';
import type { Tx } from '#/db/client.ts';
import { type formFields, formSubmissions, type forms } from '#/db/forms.ts';
import { formAdapter } from '../inbox/adapters.ts';
import { managedIntegration } from '../inbox/insertIntegration.ts';
import { receiveIn } from '../inbox/receive.ts';
import { signalConversations } from '../inbox/shared.ts';

type Form = Pick<typeof forms.$inferSelect, 'id' | 'name' | 'title' | 'channelId' | 'createdBy'>;

type Field = Pick<typeof formFields.$inferSelect, 'id' | 'label'>;

/**
 * A visitor's submission as a conversation of the form's channel, in its Forms integration: one
 * message from the customer, the form's name, with a `form` block of the form's title and each
 * answered question's label and answer, in the form's order. It arrives as a customer's message
 * does: unread, assigned and heard. A submission without a customer, or one to a channel whose
 * Forms integration is archived, makes none.
 */
export const conversationOfSubmission = async (
  tx: Tx,
  orgId: string,
  submission: {
    id: string;
    customerId: string | null;
    form: Form;
    fields: Field[];
    values: Record<string, unknown>;
  },
) => {
  const { form, customerId } = submission;

  if (!customerId) return;

  // A visitor makes no integration of their own: the form's author does.
  const integration = await managedIntegration(
    tx,
    { orgId, userId: form.createdBy },
    form.channelId,
    formAdapter,
  );

  if (!integration.isActive) return;

  const { message, changed } = await receiveIn(tx, orgId, {
    integrationId: integration.id,
    customerId,
    externalConversationId: submission.id,
    externalId: submission.id,
    content: form.name,
    blocks: [
      {
        kind: 'form',
        title: form.title || form.name,
        answers: submission.fields.flatMap((field) =>
          field.id in submission.values
            ? [{ label: field.label, value: submission.values[field.id] }]
            : [],
        ),
      },
    ],
  });

  await tx
    .update(formSubmissions)
    .set({ conversationId: message.conversationId })
    .where(eq(formSubmissions.id, submission.id));

  if (changed) await signalConversations(tx, orgId, [changed]);
};

/**
 * Submissions from before, or copied in, as conversations: each with a customer and no
 * conversation gets one, resolved and answered, as history is imported; one whose conversation
 * came in with `conversations.import` gets its answers there, and moves from the channel's
 * Imported history to its Forms integration (`frontline_form_conversations()`, migration 0053).
 * Nothing is announced or started.
 */
export const pastConversations = async (tx: Tx, submissionIds: string[]) => {
  await tx.execute(sql`select frontline_form_conversations(${sql.param(submissionIds)}::text[])`);
};
