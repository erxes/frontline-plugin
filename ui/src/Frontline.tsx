import { addPluginStyles, IconsProvider, RecordPage } from 'erxes-ui';
import { lazy } from 'react';
import { Navigate, Outlet, Route, Routes, useParams } from 'react-router-dom';
import {
  CALL_TYPE,
  ACCOUNT_TYPE,
  FORM_SUBMISSION_TYPE,
  CONVERSATION_TYPE,
  INTEGRATION_TYPE,
  KB_CATEGORY_TYPE,
  META_BOT_TYPE,
  PIPELINE_TYPE,
  PLUGIN,
  RESPONSE_TEMPLATE_TYPE,
  TICKET_TYPE,
} from '~/plugin.ts';
import { FrontlineLayout, SettingsLayout } from './Layout.tsx';
import { withText } from '~/i18n/withText.ts';
import { inboxPage, ticketsPage } from '~/pages.ts';
import { ChannelScope } from '~/shared/channelScope.ts';
import css from './styles.css?inline';

addPluginStyles(PLUGIN, css);

/** A record on its own page, where its panel's expand button leads: core draws it full size. */
const RecordRoute = ({ contentType }: { contentType: string }) => (
  <RecordPage contentType={contentType} contentId={useParams().id ?? ''} />
);

// A module's screens load on first visit, so what web loads on every page stays small. Each
// brings the Mongolian text, its own chunk, beside it, so no screen shows in English first.
const ResponseTemplatesPage = lazy(
  withText(async () => ({
    default: (await import('@/responseTemplates/ResponseTemplatesPage.tsx')).ResponseTemplatesPage,
  })),
);

const PipelinesPage = lazy(
  withText(async () => ({
    default: (await import('@/pipelines/PipelinesPage.tsx')).PipelinesPage,
  })),
);

const ChannelMembersPage = lazy(
  withText(async () => ({ default: (await import('@/channels/pages.ts')).ChannelMembersPage })),
);

const TopicsPage = lazy(
  withText(async () => ({ default: (await import('@/knowledgebase/pages.ts')).TopicsPage })),
);

const TopicPage = lazy(
  withText(async () => ({ default: (await import('@/knowledgebase/pages.ts')).TopicPage })),
);

const ArticlePage = lazy(
  withText(async () => ({ default: (await import('@/knowledgebase/pages.ts')).ArticlePage })),
);

const ArticleNewPage = lazy(
  withText(async () => ({ default: (await import('@/knowledgebase/pages.ts')).ArticleNewPage })),
);

const TagsPage = lazy(
  withText(async () => ({ default: (await import('@/settings/TagsPage.tsx')).TagsPage })),
);

// Help centers route their own list, record and appearance pages, so the page module holds one.
const HelpCenterRoutes = lazy(
  withText(async () => ({
    default: (await import('@/helpcenter/HelpCenterRoutes.tsx')).HelpCenterRoutes,
  })),
);

// So do customer agents.
const AgentRoutes = lazy(
  withText(async () => ({ default: (await import('@/agents/AgentRoutes.tsx')).AgentRoutes })),
);

const InboxPage = lazy(inboxPage);

const MessengerPage = lazy(
  withText(async () => ({
    default: (await import('@/messenger/MessengerPage.tsx')).MessengerPage,
  })),
);

const ChannelsPage = lazy(
  withText(async () => ({ default: (await import('@/channels/pages.ts')).ChannelsPage })),
);

const ChannelSettingsPage = lazy(
  withText(async () => ({ default: (await import('@/channels/pages.ts')).ChannelSettingsPage })),
);

const PersonalChannel = lazy(
  withText(async () => ({ default: (await import('@/channels/pages.ts')).PersonalChannel })),
);

const TicketsPage = lazy(ticketsPage);

const FormsPage = lazy(
  withText(async () => ({ default: (await import('@/forms/FormsPage.tsx')).FormsPage })),
);

const FormPage = lazy(
  withText(async () => ({ default: (await import('@/forms/FormPage.tsx')).FormPage })),
);

const ReportsPage = lazy(
  withText(async () => ({ default: (await import('@/reports/ReportsPage.tsx')).ReportsPage })),
);

const SurveysPage = lazy(
  withText(async () => ({ default: (await import('@/surveys/SurveysPage.tsx')).SurveysPage })),
);

const SurveyPage = lazy(
  withText(async () => ({ default: (await import('@/surveys/SurveyPage.tsx')).SurveyPage })),
);

/**
 * An old link's new place: `/frontline/<path>/<the link's param>`, then `rest`. The param `*`
 * carries the rest of the old address, each of its segments kept.
 */
const Redirect = ({
  path,
  param = 'id',
  rest = '',
}: {
  path: string;
  param?: string;
  rest?: string;
}) => {
  const value = (useParams()[param] ?? '').split('/').map(encodeURIComponent).join('/');

  return <Navigate to={`/${PLUGIN}/${path}/${value}${rest}`} replace />;
};

const CallHistoryPage = lazy(
  withText(async () => ({ default: (await import('@/calls/pages.ts')).CallHistoryPage })),
);

const CallbacksPage = lazy(
  withText(async () => ({ default: (await import('@/calls/pages.ts')).CallbacksPage })),
);

const PhonePage = lazy(
  withText(async () => ({ default: (await import('@/calls/pages.ts')).PhonePage })),
);

const QueuesPage = lazy(
  withText(async () => ({ default: (await import('@/calls/pages.ts')).QueuesPage })),
);

const QueuePage = lazy(
  withText(async () => ({ default: (await import('@/calls/pages.ts')).QueuePage })),
);

/** Frontline's settings, under `/frontline/settings`, in their own sidebar. */
const settingsRoutes = (
  <Route path="settings" element={<SettingsLayout />}>
    <Route index element={<Navigate to="channels" replace />} />
    <Route path="channels">
      <Route index element={<ChannelsPage />} />
      {/* A channel's settings, as a team's are in Operation: its sections beside the sidebar. */}
      <Route path=":id" element={<ChannelSettingsPage />} />
      <Route path=":id/:section" element={<ChannelSettingsPage />} />
      <Route path=":id/integrations/:kind" element={<ChannelSettingsPage />} />
      {/* A section's whole list, filtered and paged, where its Manage link leads. */}
      <Route path=":id/members/all" element={<ChannelMembersPage />} />
      <Route path=":id/pipelines/all" element={<PipelinesPage />} />
      <Route path=":id/templates/all" element={<ResponseTemplatesPage />} />
      {/* The old channel pages' links open their record's new place. */}
      <Route
        path=":id/response/:responseId"
        element={<Redirect path="settings/response-templates" param="responseId" />}
      />
      <Route
        path=":id/pipelines/:pipelineId/*"
        element={<Redirect path="settings/pipelines" param="pipelineId" />}
      />
      <Route path=":id/forms/create" element={<Navigate to={`/${PLUGIN}/forms`} replace />} />
      <Route path=":id/forms/:formId" element={<Redirect path="forms" param="formId" />} />
      <Route
        path=":id/forms/submissions/:formId"
        element={<Redirect path="forms" param="formId" rest="/submissions" />}
      />
      {[':id/surveys/*', ':id/surveys/create'].map((path) => (
        <Route key={path} path={path} element={<Navigate to={`/${PLUGIN}/surveys`} replace />} />
      ))}
      <Route path=":id/surveys/:surveyId" element={<Redirect path="surveys" param="surveyId" />} />
      {/* The old integration detail page, one per channel and kind: a channel's settings list its own now. */}
      <Route
        path="details/:id/:integrationType"
        element={<Redirect path="settings/channels" rest="/integrations" />}
      />
    </Route>
    <Route
      path="personal-channel/*"
      element={<Navigate to={`/${PLUGIN}/personal-channel`} replace />}
    />
    <Route path="pipelines/:id" element={<RecordRoute contentType={PIPELINE_TYPE} />} />
    <Route
      path="response-templates/:id"
      element={<RecordRoute contentType={RESPONSE_TEMPLATE_TYPE} />}
    />
    <Route path="tags" element={<TagsPage />} />
    {/* Help centers moved out of settings. */}
    <Route path="help-centers/*" element={<Redirect path="help-centers" param="*" />} />
    <Route path="accounts/:id" element={<RecordRoute contentType={ACCOUNT_TYPE} />} />
    <Route path="meta/bots/:id" element={<RecordRoute contentType={META_BOT_TYPE} />} />
    {/*
      Any other settings address opens the channels: a record's list without its id, and old links
      to branches, departments and ticket properties, which are core's. These stay in settings:
      leaving the plugin would keep the old page as the tab's last place, so every return would
      leave again.
    */}
    <Route path="*" element={<Navigate to={`/${PLUGIN}/settings/channels`} replace />} />
  </Route>
);

/**
 * Inside a channel: its inbox and tickets, each page narrowed to the channel. A new channel starts
 * its pages afresh, with none of the last one's rows.
 */
const ChannelWorkspace = () => {
  const { channelId = '' } = useParams();

  return (
    <ChannelScope value={channelId}>
      <Outlet key={channelId} />
    </ChannelScope>
  );
};

/** The calls pages, and the old dashboard's addresses that lead to the queues. */
const callRoutes = (
  <Route path="calls">
    <Route index element={<Navigate to="history" replace />} />
    <Route path="history" element={<CallHistoryPage />} />
    <Route path="history/:id" element={<RecordRoute contentType={CALL_TYPE} />} />
    <Route path="callbacks" element={<CallbacksPage />} />
    <Route path="phone" element={<PhonePage />} />
    <Route path="queues" element={<QueuesPage />} />
    <Route path="queues/:id" element={<QueuePage />} />
    <Route path="dashboard" element={<Navigate to="../queues" replace />} />
    <Route path="statistics" element={<Navigate to="../queues" replace />} />
    {/* The old dashboard's queue links open that queue's board. */}
    <Route path="dashboard/:id" element={<Redirect path="calls/queues" />} />
    <Route path="statistics/:id" element={<Redirect path="calls/queues" />} />
    <Route path=":id" element={<Redirect path="calls/queues" />} />
  </Route>
);

/** A channel's own pages, each narrowed to it. */
const channelRoutes = (
  <Route path="channels/:channelId" element={<ChannelWorkspace />}>
    <Route index element={<Navigate to="inbox" replace />} />
    <Route path="inbox" element={<InboxPage />} />
    <Route path="tickets" element={<TicketsPage />} />
    {/* A channel's forms sit in its settings. */}
    <Route
      path="forms"
      element={<Redirect path="settings/channels" param="channelId" rest="/forms" />}
    />
  </Route>
);

/**
 * Frontline's routes. The icons members pick for channels and categories load in the background
 * for every page, its settings included.
 */
export const Frontline = () => (
  <IconsProvider>
    <Routes>
      <Route element={<FrontlineLayout />}>
        <Route index element={<Navigate to="inbox" replace />} />
        <Route path="inbox">
          <Route index element={<InboxPage />} />
          <Route path="integrations/:id" element={<RecordRoute contentType={INTEGRATION_TYPE} />} />
          <Route
            path="conversations/:id"
            element={<RecordRoute contentType={CONVERSATION_TYPE} />}
          />
          {/* One route, so moving between sections keeps the page and its unsaved settings. */}
          <Route path="messengers/:id/:section?" element={<MessengerPage />} />
        </Route>
        {channelRoutes}
        <Route path="tickets">
          <Route index element={<TicketsPage />} />
          <Route path=":id" element={<RecordRoute contentType={TICKET_TYPE} />} />
        </Route>
        <Route path="forms">
          <Route index element={<FormsPage />} />
          {/* The old link opens that form's submissions. */}
          <Route
            path="submissions/:formId"
            element={<Redirect path="forms" param="formId" rest="/submissions" />}
          />
          <Route
            path="submission/:id"
            element={<RecordRoute contentType={FORM_SUBMISSION_TYPE} />}
          />
          <Route path=":id" element={<FormPage />} />
          {/* The builder had its own address; it is the page's Fields now. */}
          <Route path=":id/builder" element={<Redirect path="forms" />} />
          <Route path=":id/:section" element={<FormPage />} />
        </Route>
        <Route path="surveys">
          <Route index element={<SurveysPage />} />
          <Route path=":id" element={<SurveyPage />} />
          {/* The builder had its own address; it is the page's Questions now. */}
          <Route path=":id/builder" element={<Redirect path="surveys" />} />
          <Route path=":id/:section" element={<SurveyPage />} />
        </Route>
        <Route path="reports">
          <Route index element={<ReportsPage section="conversations" />} />
          <Route path="ticket" element={<ReportsPage section="tickets" />} />
          <Route path="facebook" element={<ReportsPage section="meta" />} />
          <Route path="call" element={<ReportsPage section="calls" />} />
          <Route path="*" element={<Navigate to={`/${PLUGIN}/reports`} replace />} />
        </Route>
        <Route path="personal-channel" element={<PersonalChannel />} />
        {callRoutes}
        <Route path="knowledgebase">
          <Route index element={<TopicsPage />} />
          <Route path="category/:id" element={<RecordRoute contentType={KB_CATEGORY_TYPE} />} />
          <Route path="article/:id" element={<ArticlePage />} />
          <Route path=":topicId" element={<TopicPage />} />
          {/* A topic's settings had their own address; they are the page's Settings now. */}
          <Route
            path=":topicId/kbsettings"
            element={<Redirect path="knowledgebase" param="topicId" rest="/settings" />}
          />
          <Route path=":topicId/articles/new" element={<ArticleNewPage />} />
          <Route path=":topicId/:section" element={<TopicPage />} />
        </Route>
        <Route path="agents/*" element={<AgentRoutes />} />
        <Route path="help-centers/*" element={<HelpCenterRoutes />} />
        <Route path="knowledge-base/*" element={<Redirect path="knowledgebase" param="*" />} />
        {/* Any other address opens the inbox rather than an empty page. */}
        <Route path="*" element={<Navigate to={`/${PLUGIN}/inbox`} replace />} />
      </Route>
      {settingsRoutes}
      <Route path="helpcenter" element={<Navigate to="../help-centers" replace />} />
    </Routes>
  </IconsProvider>
);
