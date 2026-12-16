import { IconPhone } from '@tabler/icons-react';
import { useQuery, useMutation } from '@tanstack/react-query';
import { Empty, PageContainer, ScrollArea, Skeleton, Button } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { ListError } from '~/shared/List.tsx';
import { CallsHeader } from './CallsHeader.tsx';
import { phoneLinesQuery } from './queries.ts';
import { orpc } from '~/orpc.ts';
import { useChange } from '~/shared/hooks.ts';
import type { Phone } from './softphone/useSip.ts';
import { AgentStatus } from './QueuesPage.tsx';
import { useLivePhone } from './softphone/live.ts';
import { PhonePanel } from './softphone/PhonePanel.tsx';

/**
 * The member's phone: dial a number, or take the call that rings, with its tools and note. The
 * softphone stays signed in on every page (core's floating widget); this page draws it, scrolling
 * when the call's note and tools run past the window. The header pauses and resumes the member's
 * queue calls.
 */
const Outcome = ({ phone }: { phone: Phone }) => {
  const { t } = useTranslation('frontline');

  const save = useMutation(
    orpc.calls.callbacks.setOutcome.mutationOptions(useChange(orpc.calls.callbacks.key())),
  );

  const pending = phone.outcome;

  if (!pending) return null;

  const choices = [
    ['reached', t('callback-reached', 'Reached')],
    ['booked', t('callback-booked', 'Booked')],
    ['no_answer', t('callback-unanswered', 'No answer')],
    ['wrong_number', t('callback-wrong', 'Wrong number')],
  ] as const;

  return (
    <section className="mx-auto mt-4 max-w-xl rounded-lg border p-4">
      <h2 className="mb-2 font-medium">
        {t('callback-result', 'How did the call to {{number}} go?', { number: pending.number })}
      </h2>
      <div className="flex flex-wrap gap-2">
        {choices.map(([outcome, label]) => (
          <Button
            key={outcome}
            variant="secondary"
            disabled={save.isPending}
            onClick={() =>
              save.mutate({ id: pending.id, outcome }, { onSuccess: phone.clearOutcome })
            }
          >
            {label}
          </Button>
        ))}
      </div>
    </section>
  );
};

export const PhonePage = () => {
  const { t } = useTranslation('frontline');
  const lines = useQuery(phoneLinesQuery);
  const live = useLivePhone();

  return (
    <PageContainer>
      <CallsHeader levels={[{ label: t('softphone', 'Phone') }]}>
        <AgentStatus />
      </CallsHeader>
      {lines.error ? (
        <ListError error={lines.error} />
      ) : live ? (
        <ScrollArea>
          <Outcome phone={live.phone} />
          <PhonePanel live={live} />
        </ScrollArea>
      ) : lines.isPending || lines.data.length > 0 ? (
        <Skeleton radius="lg" className="mx-auto mt-8 h-96 w-full max-w-md" />
      ) : (
        <Empty className="m-auto">
          <Empty.Header>
            <Empty.Media>
              <IconPhone />
            </Empty.Media>
            <Empty.Title>{t('no-phone-line', 'You have no phone line')}</Empty.Title>
            <Empty.Description>
              {t(
                'no-phone-line-description',
                'An admin gives your extension a SIP password in the PBX’s operators.',
              )}
            </Empty.Description>
          </Empty.Header>
        </Empty>
      )}
    </PageContainer>
  );
};
