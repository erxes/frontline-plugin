import { textOf, useConfirm } from 'erxes-ui';
import { useEffect, useEffectEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { DraftAttachment, draftsOf, useDraft } from '~/shared/drafts.ts';
import { PRIORITIES } from '@/pipelines/queries.ts';
import { useChoices } from './queries.ts';

/**
 * The new ticket being written, kept per member in the tab until it is created or discarded. An
 * empty pipeline takes the opener's, an empty status the pipeline's first.
 */
const ticketDrafts = draftsOf(
  'ticket',
  z.object({
    pipelineId: z.string(),
    statusId: z.string(),
    name: z.string(),
    description: z.string(),
    priority: z.literal(PRIORITIES),
    assigneeId: z.string().nullable(),
    customerId: z.string().nullable(),
    /** The inbox conversation it is made from, and the name and customer that filled in. */
    conversationId: z.string().nullable(),
    opened: z.object({ name: z.string(), customerId: z.string().nullable() }).nullable(),
    startDate: z.coerce.date().nullable(),
    targetDate: z.coerce.date().nullable(),
    attachments: z.array(DraftAttachment),
    branchId: z.string().nullable(),
    departmentId: z.string().nullable(),
    subscribedUserIds: z.array(z.string()),
    tagIds: z.array(z.string()),
    /** Field values by Data Extensions field id; null clears one. */
    propertiesData: z.record(z.string(), z.json().nullable()),
  }),
);

export type TicketDraft = z.infer<typeof ticketDrafts.schema>;

const NO_TICKET: TicketDraft = {
  pipelineId: '',
  statusId: '',
  name: '',
  description: '',
  priority: 0,
  assigneeId: null,
  customerId: null,
  conversationId: null,
  opened: null,
  startDate: null,
  targetDate: null,
  attachments: [],
  branchId: null,
  departmentId: null,
  subscribedUserIds: [],
  tagIds: [],
  propertiesData: {},
};

/** The signed-in member's new ticket, one per tab. */
const useTicketDraft = () => useDraft(ticketDrafts, 'new', NO_TICKET);

type Draft = ReturnType<typeof useTicketDraft>;

/** The draft's fields the member writes, without its filing, conversation and description. */
const contentOf = (draft: TicketDraft) =>
  JSON.stringify({
    ...draft,
    pipelineId: '',
    statusId: '',
    conversationId: null,
    opened: null,
    description: '',
  });

/**
 * Whether the member wrote anything into the draft beyond what its conversation filled in. A
 * description the editor emptied again holds blocks without a `"text"` in them.
 */
export const written = (draft: TicketDraft) =>
  /"text":"[^"]/.test(draft.description) ||
  contentOf(draft) !== contentOf({ ...NO_TICKET, ...draft.opened });

/**
 * What a draft starts from: "+" on a column gives its filing, a conversation its customer and name,
 * a customer's or order's Tickets tab its customer.
 */
type Opener = Pick<
  TicketDraft,
  'pipelineId' | 'statusId' | 'name' | 'customerId' | 'conversationId'
>;

/** The opener in `openNew(TICKET_TYPE, defaults)`'s defaults. */
const openerOf = (defaults: Record<string, unknown>): Opener => ({
  pipelineId: textOf(defaults.pipelineId),
  statusId: textOf(defaults.statusId),
  name: textOf(defaults.name),
  customerId: textOf(defaults.customerId) || null,
  conversationId: textOf(defaults.conversationId) || null,
});

/**
 * Whether `opener` starts another draft than `held`: another conversation or customer, or another
 * pipeline or status for a draft from none. A panel reopened without an opener, as after a
 * reload, starts none and shows the draft.
 */
const startsElsewhere = (held: TicketDraft, opener: Opener) => {
  const { pipelineId, statusId, conversationId, customerId } = opener;

  if (!pipelineId && !conversationId && !customerId) return false;

  // A customer's panel opens a draft for them alone: it starts over for another customer.
  const filedElsewhere = customerId
    ? customerId !== held.customerId
    : pipelineId !== held.pipelineId || (statusId !== '' && statusId !== held.statusId);

  return conversationId !== held.conversationId || (conversationId === null && filedElsewhere);
};

/** The draft `opener` starts. */
const startOf = (opener: Opener): TicketDraft => ({
  ...NO_TICKET,
  ...opener,
  opened:
    opener.conversationId || opener.customerId
      ? { name: opener.name, customerId: opener.customerId }
      : null,
});

/**
 * The draft the panel shows: an unwritten one opened elsewhere starts over from `opener` as it
 * renders, so what the member types into the panel from its first frame is kept.
 */
const shownOf = (held: TicketDraft, opener: Opener) =>
  !written(held) && startsElsewhere(held, opener) ? startOf(opener) : held;

/**
 * A written draft opened elsewhere asks once to be dropped, as the old create sheet did, and
 * keeping it shows the draft where it was. Returns how many times the draft was dropped, so the
 * form remounts with the new values.
 */
const useDropElsewhere = (draft: Draft, opener: Opener) => {
  const { t } = useTranslation('frontline');
  const { confirm } = useConfirm();
  const [drops, setDrops] = useState(0);

  const ask = useEffectEvent(
    (
      pipelineId: string,
      statusId: string,
      conversationId: string | null,
      customerId: string | null,
    ) => {
      const from = { ...opener, pipelineId, statusId, conversationId, customerId };

      if (!written(draft.value) || !startsElsewhere(draft.value, from)) return;

      const drop = () => {
        draft.save(() => startOf(from));
        setDrops((count) => count + 1);
      };

      void confirm({
        message: t('discard-ticket-elsewhere', 'Drop the new ticket you started elsewhere?'),
        options: { okLabel: t('discard', 'Discard') },
      }).then(drop);
    },
  );

  const { pipelineId, statusId, conversationId, customerId } = opener;

  useEffect(
    () => ask(pipelineId, statusId, conversationId, customerId),
    [pipelineId, statusId, conversationId, customerId],
  );

  return `${drops}:${pipelineId}:${statusId}:${conversationId}:${customerId}`;
};

const recentPipeline = draftsOf('ticket-pipeline', z.string());

export const useTicketForm = (defaults: Record<string, unknown>) => {
  const { pipelines, statuses } = useChoices();
  const recent = useDraft(recentPipeline, 'last', '');
  const draft = useTicketDraft();
  const opener = openerOf(defaults);
  const starts = useDropElsewhere(draft, opener);
  const shown = shownOf(draft.value, opener);
  // What the conversation filled in only tells `written` apart; the ticket doesn't take it.
  const { pipelineId: picked, statusId: pickedStatus, opened, ...fields } = shown;

  const permitted = pipelines.filter((pipeline) =>
    statuses.some((status) => status.canMove && status.pipelineId === pipeline.id),
  );

  const pipelineId =
    [picked, opener.pipelineId, recent.value, permitted[0]?.id].find((id) =>
      permitted.some((pipeline) => pipeline.id === id),
    ) ?? '';

  const reset = picked && picked !== pipelineId ? { propertiesData: {} } : {};
  const choices = statuses.filter((status) => status.canMove && status.pipelineId === pipelineId);

  const statusId =
    (
      choices.find((status) => status.id === (picked ? pickedStatus : opener.statusId)) ??
      choices[0]
    )?.id ?? '';

  return {
    draft,
    remember: () => recent.save(() => pipelineId),
    starts,
    pipelineId,
    statusId,
    fields: { ...fields, ...reset },
    save: (patch: Partial<TicketDraft>) =>
      draft.save((last) => ({
        ...shownOf(last, opener),
        pipelineId,
        statusId,
        ...reset,
        ...patch,
      })),
    /**
     * Files the draft in another pipeline, under its first status. Its properties follow the old
     * pipeline, so they go; ones typed before any pipeline apply to every pipeline, so they stay.
     */
    pickPipeline: (next: string) =>
      draft.save((last) => {
        const held = shownOf(last, opener);

        return {
          ...held,
          pipelineId: next,
          statusId: '',
          propertiesData: pipelineId ? {} : held.propertiesData,
        };
      }),
  };
};
