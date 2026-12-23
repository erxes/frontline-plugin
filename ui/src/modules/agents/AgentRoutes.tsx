import { Route, Routes } from 'react-router-dom';
import { AgentPage } from './AgentPage.tsx';
import { AgentsPage } from './AgentsPage.tsx';
import { NewAgentPage } from './NewAgentPage.tsx';

/** `/frontline/agents/*`: the list, a new agent, and each agent's page. */
export const AgentRoutes = () => (
  <Routes>
    <Route index element={<AgentsPage />} />
    <Route path="new" element={<NewAgentPage />} />
    <Route path=":id" element={<AgentPage />} />
  </Routes>
);
