import { IconRefresh } from '@tabler/icons-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button, toast, useFormat, useLiveSignal } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { orpc } from '~/orpc.ts';
import { PLUGIN } from '~/plugin.ts';
import { RECORDS_KEY } from './records.ts';

/**
 * When Meta's counts of the posts were last read, and a button that has them read again. The
 * reading is a job's: the report and the posts load again when it signals that it is done.
 */
export const PostSync = ({ at }: { at: Date | null }) => {
  const { t } = useTranslation('frontline');
  const format = useFormat();
  const client = useQueryClient();

  useLiveSignal(PLUGIN, 'reports.meta', () => {
    void client.invalidateQueries({ queryKey: orpc.reports.meta.key() });
    void client.invalidateQueries({ queryKey: [...RECORDS_KEY, 'posts'] });
  });

  const refresh = useMutation(
    orpc.reports.refreshMetaPosts.mutationOptions({
      onSuccess: () =>
        toast({
          title: t('meta-sync-started', 'Reading the counts from Meta'),
          description: t('meta-sync-soon', 'The table updates when they arrive.'),
        }),
      onError: (error) => toast({ variant: 'destructive', title: error.message }),
    }),
  );

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 pb-2 text-xs text-muted-foreground">
      <span>
        {at
          ? t('meta-synced-at', 'Meta counts read {{time}}', {
              time: format.date(at, 'yyyy-MM-dd HH:mm'),
            })
          : t('meta-never-synced', 'Meta counts not read yet')}
      </span>
      <Button
        variant="ghost"
        size="sm"
        disabled={refresh.isPending}
        onClick={() => refresh.mutate({})}
      >
        <IconRefresh className={refresh.isPending ? 'animate-spin' : undefined} />
        {t('meta-sync', 'Read again from Meta')}
      </Button>
    </div>
  );
};
