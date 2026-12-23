import { useTranslation } from 'react-i18next';
import { CallNote } from './CallNote.tsx';
import type { NotedCall } from './current.ts';

/**
 * The notes of the calls the member talked on, while they work on another page, newest first:
 * each with its tickets, as the Phone page keeps them, until they close it. A new call leaves them.
 */
export const CallNotes = ({
  notes,
  onClose,
}: {
  notes: NotedCall[];
  onClose: (id: string) => void;
}) => {
  const { t } = useTranslation('frontline');

  return (
    <section
      aria-label={t('call-notes', 'Call notes')}
      className="flex max-h-120 w-80 flex-col gap-2 overflow-y-auto"
    >
      {notes.map(({ call, caller }) => (
        <div key={call.id} className="rounded-lg border bg-background p-3 shadow-lg">
          <CallNote
            callId={call.id}
            tagIds={call.tagIds}
            conversationId={call.conversationId}
            customerId={call.customerId}
            customerPhone={call.customerPhone}
            caller={caller}
            onClose={() => onClose(call.id)}
          />
        </div>
      ))}
    </section>
  );
};
