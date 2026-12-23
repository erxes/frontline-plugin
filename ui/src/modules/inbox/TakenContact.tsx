import { IconArrowMerge, IconMail, IconPhone } from '@tabler/icons-react';
import { contactQueries, orpc as core } from '@erxes/core-contract/client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Can, useConfirm } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { useRefusal } from '~/shared/hooks.ts';
import { InfoRow } from '~/shared/Panel.tsx';
import { ContactChip, useCustomer } from '~/shared/Person.tsx';
import { LEAD_NAME } from './ConversationIdentity.tsx';
import { type Conversation, refreshInbox } from './queries.ts';

type Contact = {
  id: string;
  primaryEmail: string | null;
  emails: string[];
  primaryPhone: string | null;
  phones: string[];
};

type Lead = Contact & { firstName: string | null };

const digits = (phone: string | null) => phone?.replaceAll(/\D/g, '') ?? '';

/** Whether `customer` has the email, else the phone, the visitor typed. */
const holds = (customer: Contact, { takenEmail, takenPhone }: Conversation) =>
  takenEmail
    ? [customer.primaryEmail, ...customer.emails].some(
        (email) => email?.toLowerCase() === takenEmail.toLowerCase(),
      )
    : [customer.primaryPhone, ...customer.phones].some(
        (phone) => digits(phone) === digits(takenPhone),
      );

/**
 * The other customer who has the email or phone the visitor typed, found through core's search
 * with the member's own access: none when they may not list customers.
 */
const useMatch = (conversation: Conversation, lead: Lead) =>
  useQuery({
    ...core.customers.list.queryOptions({
      input: { search: conversation.takenEmail ?? conversation.takenPhone ?? '', limit: 20 },
    }),
    enabled: Boolean(conversation.takenEmail ?? conversation.takenPhone),
    retry: false,
    select: ({ data }) =>
      data.find((customer) => customer.id !== lead.id && holds(customer, conversation)),
  }).data;

/**
 * Folds the visitor's lead into `matchId` through core's merge. The lead's placeholder name never
 * replaces the customer's; anything else the lead has fills what the customer lacks.
 */
const useMerge = (lead: Lead, matchId: string) => {
  const { t } = useTranslation('frontline');
  const queryClient = useQueryClient();
  const { confirm } = useConfirm();
  const { name } = useCustomer(matchId);

  const merge = useMutation(
    core.customers.merge.mutationOptions({
      onSuccess: async () => {
        refreshInbox(queryClient);
        await queryClient.invalidateQueries({ queryKey: core.customers.key() });
        await queryClient.invalidateQueries({
          queryKey: contactQueries.customer(lead.id).queryKey,
        });
      },
      onError: useRefusal(),
    }),
  );

  const start = async () => {
    await confirm({
      message: t('merge-visitor-confirm', 'Merge this visitor into {{name}}?', { name }),
      options: {
        okLabel: t('merge', 'Merge'),
        description: t(
          'merge-visitor-description',
          'Their conversations move to {{name}}, and the visitor’s lead is deleted.',
          { name },
        ),
      },
    });
    merge.mutate({
      ids: [lead.id, matchId],
      keepId: matchId,
      fields: lead.firstName === LEAD_NAME ? { firstName: matchId } : {},
    });
  };

  return { start, isPending: merge.isPending };
};

const MergeButton = ({ lead, matchId }: { lead: Lead; matchId: string }) => {
  const { t } = useTranslation('frontline');
  const merge = useMerge(lead, matchId);

  return (
    <Button
      variant="outline"
      size="sm"
      disabled={merge.isPending}
      onClick={() => void merge.start()}
    >
      <IconArrowMerge />
      {t('merge', 'Merge')}
    </Button>
  );
};

/** The customer who has what the visitor typed, and for a member who may merge, Merge. */
const Match = ({ conversation, lead }: { conversation: Conversation; lead: Lead }) => {
  const { t } = useTranslation('frontline');
  const match = useMatch(conversation, lead);

  if (!match) return null;

  return (
    <Alert className="mx-2 w-auto">
      <IconArrowMerge />
      <Alert.Title>
        {conversation.takenEmail
          ? t('taken-email-match', 'Another customer has this email')
          : t('taken-phone-match', 'Another customer has this phone')}
      </Alert.Title>
      <Alert.Description>
        <span className="flex flex-wrap items-center gap-2">
          <ContactChip contentId={match.id} />
          <Can action="contacts.merge">
            <MergeButton lead={lead} matchId={match.id} />
          </Can>
        </span>
      </Alert.Description>
    </Alert>
  );
};

/**
 * What a messenger visitor typed that core kept off their lead, because another customer has it,
 * and that customer to merge the lead into.
 */
export const TakenContact = ({
  conversation,
  lead,
}: {
  conversation: Conversation;
  lead: Lead | undefined;
}) => {
  const { t } = useTranslation('frontline');
  const { takenEmail, takenPhone } = conversation;

  // Merged, the lead reads as the customer who has it, before core's merge event clears it here.
  if (lead && holds(lead, conversation)) return null;

  return (
    <>
      {takenEmail && (
        <InfoRow icon={IconMail} label={t('typed-email', 'Typed email')}>
          <span className="truncate">{takenEmail}</span>
        </InfoRow>
      )}
      {takenPhone && (
        <InfoRow icon={IconPhone} label={t('typed-phone', 'Typed phone')}>
          {takenPhone}
        </InfoRow>
      )}
      {lead && <Match conversation={conversation} lead={lead} />}
    </>
  );
};
