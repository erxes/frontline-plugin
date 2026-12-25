import { lazy } from 'react';
import { Route, Routes } from 'react-router-dom';
import { AgentPage } from './AgentPage.tsx';
import { AgentsPage } from './AgentsPage.tsx';
import { NewAgentPage } from './NewAgentPage.tsx';

const AgentEvalsPage = lazy(async () => ({
  default: (await import('./evals/AgentEvalsPage.tsx')).AgentEvalsPage,
}));

const MinePage = lazy(async () => ({ default: (await import('./evals/MinePage.tsx')).MinePage }));

/** `/frontline/agents/*`: the list, a new agent, each agent's page and its evals. */
export const AgentRoutes = () => (
  <Routes>
    <Route index element={<AgentsPage />} />
    <Route path="new" element={<NewAgentPage />} />
    <Route path=":id" element={<AgentPage />} />
    <Route path=":id/evals" element={<AgentEvalsPage />} />
    <Route path=":id/evals/mine" element={<MinePage />} />
  </Routes>
);
