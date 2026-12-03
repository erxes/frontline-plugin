import { Button } from 'erxes-ui';
import { type ReactNode, useId } from 'react';
import { useTranslation } from 'react-i18next';
import { MailRecipients } from './MailRecipients.tsx';

/** One hairline-separated row inside an email header stack (`From`, `To`, `Cc`, `Bcc`, `Subject`). */
const MailHeaderRow = ({
  label,
  htmlFor,
  children,
  end,
}: {
  label: string;
  htmlFor?: string;
  children: ReactNode;
  end?: ReactNode;
}) => (
  <div className="flex items-center gap-2 border-b px-3 py-1 text-sm">
    <label htmlFor={htmlFor} className="w-16 shrink-0 text-xs text-muted-foreground">
      {label}
    </label>
    <div className="flex min-w-0 flex-1 items-center gap-1">{children}</div>
    {end}
  </div>
);

type MailHeaderFieldsProps = {
  from: ReactNode;
  to: string[];
  onTo: (emails: string[]) => void;
  cc: string[];
  onCc: (emails: string[]) => void;
  bcc: string[];
  onBcc: (emails: string[]) => void;
  showCc: boolean;
  onShowCc: () => void;
  showBcc: boolean;
  onShowBcc: () => void;
  subject: string;
  onSubject: (subject: string) => void;
};

/** Shared email header stack: From, To with Cc/Bcc toggles, optional Cc/Bcc rows, and Subject. */
export const MailHeaderFields = (props: MailHeaderFieldsProps) => {
  const { t } = useTranslation('frontline');
  const toId = useId();
  const ccId = useId();
  const bccId = useId();
  const subjectId = useId();

  return (
    <>
      <MailHeaderRow label={t('from', 'From')}>{props.from}</MailHeaderRow>
      <MailHeaderRow
        label={t('to', 'To')}
        htmlFor={toId}
        end={
          (!props.showCc || !props.showBcc) && (
            <span className="flex shrink-0 items-center gap-1">
              {!props.showCc && (
                <Button type="button" variant="ghost" size="xs" onClick={props.onShowCc}>
                  {t('cc', 'Cc')}
                </Button>
              )}
              {!props.showBcc && (
                <Button type="button" variant="ghost" size="xs" onClick={props.onShowBcc}>
                  {t('bcc', 'Bcc')}
                </Button>
              )}
            </span>
          )
        }
      >
        <MailRecipients
          id={toId}
          label={t('to', 'To')}
          value={props.to}
          onChange={props.onTo}
          placeholder={t('choose-recipient', 'A customer or an address')}
        />
      </MailHeaderRow>
      {props.showCc && (
        <MailHeaderRow label={t('cc', 'Cc')} htmlFor={ccId}>
          <MailRecipients
            id={ccId}
            label={t('cc', 'Cc')}
            value={props.cc}
            onChange={props.onCc}
            placeholder={t('choose-recipient', 'A customer or an address')}
          />
        </MailHeaderRow>
      )}
      {props.showBcc && (
        <MailHeaderRow label={t('bcc', 'Bcc')} htmlFor={bccId}>
          <MailRecipients
            id={bccId}
            label={t('bcc', 'Bcc')}
            value={props.bcc}
            onChange={props.onBcc}
            placeholder={t('choose-recipient', 'A customer or an address')}
          />
        </MailHeaderRow>
      )}
      <MailHeaderRow label={t('subject', 'Subject')} htmlFor={subjectId}>
        <input
          id={subjectId}
          type="text"
          value={props.subject}
          onChange={(event) => props.onSubject(event.target.value)}
          placeholder={t('subject', 'Subject')}
          className="min-w-0 flex-1 bg-background py-1 text-sm outline-none"
        />
      </MailHeaderRow>
    </>
  );
};
