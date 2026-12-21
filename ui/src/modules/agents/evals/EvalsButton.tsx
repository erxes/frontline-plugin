import { IconChecklist } from '@tabler/icons-react';
import { Badge, Button } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { evalsPath, passRate, useEvalRuns } from './queries.ts';

/** Opens the agent's evals, with how its latest finished run did. */
export const EvalsButton = ({ agentId }: { agentId: string }) => {
  const { t } = useTranslation('frontline');
  const finished = useEvalRuns(agentId).data?.find((run) => run.status === 'completed');
  const rate = finished ? passRate(finished) : null;

  return (
    <Button variant="outline" render={<Link to={evalsPath(agentId)} />}>
      <IconChecklist />
      <span className="max-sm:sr-only">{t('eval-evals', 'Evals')}</span>
      {rate !== null && (
        <Badge variant={rate >= 80 ? 'success' : rate >= 50 ? 'warning' : 'destructive'}>
          {rate}%
        </Badge>
      )}
    </Button>
  );
};
