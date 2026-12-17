import { IconMicrophone } from '@tabler/icons-react';
import type { InferClientInputs, InferClientOutputs } from '@orpc/client';
import { useMutation } from '@tanstack/react-query';
import type { Client } from '@frontline/api';
import { PanelField, PanelSection, TextField } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { orpc } from '~/orpc.ts';
import { useChange } from '~/shared/hooks.ts';
import { OperatorList } from './PbxLines.tsx';
import type { Account } from './useIntegrations.ts';

const CallProConfig = z.object({
  recordUrl: z.string().default(''),
  missedText: z.string().default(''),
});

type Settings = InferClientOutputs<Client>['integrations']['call']['settings'];

type SaveInput = InferClientInputs<Client>['integrations']['callpro']['saveSettings'];

/**
 * A CallPro line's recordings address and its operators, each saved as it changes: a call's
 * `owner` gives its conversation to the member with that operator number, and an answered call's
 * recording is copied from the address with the call's id, as the old integration did.
 */
export const CallProSettings = ({
  account,
  settings,
}: {
  account: Account;
  settings: Settings;
}) => {
  const { t } = useTranslation('frontline');

  const save = useMutation(
    orpc.integrations.callpro.saveSettings.mutationOptions(useChange(orpc.integrations.key())),
  );

  const { recordUrl, missedText } = CallProConfig.parse(account.config);
  const operators = settings.operators.map(({ userId, extension }) => ({ userId, extension }));

  const change = (patch: Partial<Omit<SaveInput, 'accountId'>>) =>
    save.mutate({ accountId: account.id, recordUrl, missedText, operators, ...patch });

  return (
    <>
      <PanelSection title={t('recordings', 'Recordings')} icon={IconMicrophone}>
        <PanelField icon={IconMicrophone} label={t('record-url', 'Recordings address')}>
          <TextField
            scope="frontline-callpro.recordUrl"
            value={recordUrl}
            placeholder="https://…?key=…"
            onSave={(value) => value.trim() !== recordUrl && change({ recordUrl: value.trim() })}
          />
        </PanelField>
      </PanelSection>
      <PanelSection title={t('callbacks', 'Callbacks')} icon={IconMicrophone}>
        <PanelField icon={IconMicrophone} label={t('missed-sms', 'Missed call SMS')}>
          <TextField
            scope="frontline-callpro.missedText"
            value={missedText}
            placeholder={t('sms-blank', 'Once per day. Leave blank to turn off.')}
            onSave={(value) => value.trim() !== missedText && change({ missedText: value.trim() })}
          />
        </PanelField>
      </PanelSection>
      <OperatorList
        callPro
        operators={operators}
        onChange={(next) => change({ operators: next })}
      />
    </>
  );
};
