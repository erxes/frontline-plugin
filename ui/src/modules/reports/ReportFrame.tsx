import { IconChartBar, IconRefresh } from '@tabler/icons-react';
import { useIsFetching, useQueryClient } from '@tanstack/react-query';
import { Button, PageContainer, ScrollArea } from 'erxes-ui';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { orpc } from '~/orpc.ts';
import { PLUGIN } from '~/plugin.ts';
import { AppHeader } from '~/shared/Header.tsx';
import { PeriodPick, type PeriodLook } from './PeriodPick.tsx';
import { RECORDS_KEY } from './records.ts';

export const REPORTS_PATH = `/${PLUGIN}/reports`;

/** Asks every report on the page again. */
const RefreshButton = () => {
  const { t } = useTranslation('frontline');
  const queryClient = useQueryClient();
  const fetching = useIsFetching({ queryKey: orpc.reports.key() }) > 0;

  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={t('refresh', 'Refresh')}
      onClick={() => {
        void queryClient.invalidateQueries(
          { queryKey: orpc.reports.key() },
          { cancelRefetch: false },
        );
        void queryClient.invalidateQueries({ queryKey: RECORDS_KEY }, { cancelRefetch: false });
      }}
    >
      <IconRefresh className={fetching ? 'animate-spin' : undefined} />
    </Button>
  );
};

/** A report page under its header: the report's name and Refresh. */
export const ReportFrame = ({ name, children }: { name: string; children: ReactNode }) => {
  const { t } = useTranslation('frontline');

  return (
    <PageContainer>
      <AppHeader
        icon={IconChartBar}
        app={{ label: t('reports', 'Reports'), to: REPORTS_PATH }}
        levels={[{ label: name }]}
      >
        <RefreshButton />
      </AppHeader>
      <ScrollArea>
        <div className="flex w-full flex-col gap-4 p-4">{children}</div>
      </ScrollArea>
    </PageContainer>
  );
};

/** A report page's headline numbers under the period they count. */
export const SummaryCard = ({
  timeZone,
  period,
  setPeriod,
  children,
}: {
  timeZone: string;
  period: PeriodLook;
  setPeriod: (period: PeriodLook) => void;
  children: ReactNode;
}) => {
  const { t } = useTranslation('frontline');

  return (
    <section
      aria-label={t('report-summary', 'Summary')}
      className="rounded-xl border bg-background shadow-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2">
        <span className="text-xs text-muted-foreground">{timeZone}</span>
        <PeriodPick
          look={period}
          compact={false}
          change={(patch) => setPeriod({ ...period, ...patch })}
        />
      </div>
      {children}
    </section>
  );
};
