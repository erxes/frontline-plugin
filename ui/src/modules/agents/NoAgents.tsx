import { IconRobot } from '@tabler/icons-react';
import { buttonVariants, Empty } from 'erxes-ui';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { newAgentPath } from './queries.ts';

/** What a page about customer agents says before there is one, with a way to make it. */
export const NoAgents = ({ manage }: { manage: boolean }) => {
  const { t } = useTranslation('frontline');

  return (
    <Empty variant="outline" className="m-3">
      <Empty.Header>
        <Empty.Media>
          <IconRobot />
        </Empty.Media>
        <Empty.Title>{t('agents-none', 'No AI agents yet')}</Empty.Title>
      </Empty.Header>
      {manage && (
        <Empty.Content>
          <Link to={newAgentPath()} className={buttonVariants()}>
            {t('agent-new', 'Create agent')}
          </Link>
        </Empty.Content>
      )}
    </Empty>
  );
};
