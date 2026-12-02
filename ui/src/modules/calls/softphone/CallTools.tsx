import { IconArrowForwardUp } from '@tabler/icons-react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Button, Select, toast } from 'erxes-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { orpc } from '~/orpc.ts';

/** Shows why a change on a call was refused. */
export const failed = (error: Error) => toast({ variant: 'destructive', title: error.message });

/** Hands the call on to another of the PBX's extensions. */
export const Transfer = ({ accountId, onDone }: { accountId: string; onDone: () => void }) => {
  const { t } = useTranslation('frontline');
  const [extension, setExtension] = useState('');
  const extensions = useQuery(orpc.calls.phone.extensions.queryOptions({ input: { accountId } }));

  const transfer = useMutation(
    orpc.calls.phone.transfer.mutationOptions({ onSuccess: onDone, onError: failed }),
  );

  const extensionName = (value: string) =>
    extensions.data?.find((row) => row.extension === value)?.name || value;

  return (
    <div className="flex gap-1">
      <Select value={extension} onValueChange={(next) => next && setExtension(next)}>
        <Select.Trigger variant="bordered" aria-label={t('transfer-to', 'Transfer to')}>
          <Select.Value placeholder={t('transfer-to', 'Transfer to')}>
            {(value: string) => `${value} ${extensionName(value)}`}
          </Select.Value>
        </Select.Trigger>
        <Select.Content>
          {extensions.data?.map((row) => (
            <Select.Item key={row.extension} value={row.extension}>
              {row.extension} {row.name}
            </Select.Item>
          ))}
        </Select.Content>
      </Select>
      <Button
        disabled={!extension || transfer.isPending}
        onClick={() => transfer.mutate({ accountId, extension })}
      >
        <IconArrowForwardUp />
        {t('transfer', 'Transfer')}
      </Button>
    </div>
  );
};
