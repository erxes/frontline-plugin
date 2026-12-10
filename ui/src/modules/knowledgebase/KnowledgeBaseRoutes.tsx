import { Route, Routes } from 'react-router-dom';
import { ArticleNewPage } from './ArticleNewPage.tsx';
import { ArticlePage } from './ArticlePage.tsx';
import { TopicPage } from './TopicPage.tsx';
import { TopicsPage } from './TopicsPage.tsx';

/** `/frontline/knowledgebase/*`: the topics, each topic's page open at a section, and articles. */
export const KnowledgeBaseRoutes = () => (
  <Routes>
    <Route index element={<TopicsPage />} />
    <Route path="article/:id" element={<ArticlePage />} />
    <Route path=":topicId" element={<TopicPage />} />
    <Route path=":topicId/articles/new" element={<ArticleNewPage />} />
    <Route path=":topicId/:section" element={<TopicPage />} />
  </Routes>
);
