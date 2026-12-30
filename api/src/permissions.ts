/**
 * The actions members can be granted in core's roles. It imports nothing, so the UI reads it
 * (`@frontline/api/permissions`) to show only what the API lets a member do.
 */
export const PERMISSIONS = {
  /** See the channels you belong to; change the ones you are an admin of. */
  channelView: 'frontline.channel.view',
  /**
   * Create channels, and see and change every channel: its tickets, pipelines, templates,
   * integrations and reports. The inbox, forms and surveys still list only the member's own.
   */
  channelManage: 'frontline.channel.manage',
  /** Read every knowledge base topic, category and article. */
  kbView: 'frontline.knowledgebase.view',
  /** Create, change and delete topics. */
  kbTopicManage: 'frontline.knowledgebase_topic.manage',
  /** Create, change and delete categories. */
  kbCategoryManage: 'frontline.knowledgebase_category.manage',
  /** Write, change and delete articles. */
  kbArticleManage: 'frontline.knowledgebase_article.manage',
  /** Change the tags and ticket properties every channel shares. */
  settingsManage: 'frontline.settings.manage',
  /** See the help centers. */
  helpCenterView: 'frontline.help_center.view',
  /** Create, change and delete help centers and connect their domains. */
  helpCenterManage: 'frontline.help_center.manage',
  /** Read and answer the conversations of the channels you belong to, in each channel's inbox. */
  inboxView: 'frontline.inbox.view',
  /** Use the main inbox: the conversations of every channel you belong to in one list. */
  inboxAll: 'frontline.inbox.view_all',
  /** Say yes or no when an AI agent asks before it acts for a customer, in the channels you belong to. */
  agentApprove: 'frontline.agent.approve',
  /** Send a channel's active surveys into its conversations. */
  surveySend: 'frontline.survey.send',
  /**
   * Bring conversations over from an old inbox as they stood. Owners only: no permission set holds
   * it.
   */
  conversationImport: 'frontline.conversation.import',
  /** Change the custom fields of the conversations you can read. */
  conversationEditFields: 'frontline.conversation.edit_fields',
  /** See the connected pages, bots and mailboxes. */
  integrationView: 'frontline.integration.view',
  /** Connect, check and remove pages, bots and mailboxes. */
  integrationManage: 'frontline.integration.manage',
  /** See the calls of your channels, and the queues of the PBXs you answer. */
  callView: 'frontline.call.view',
  /** Export the tickets and form submissions of your channels in core's Import & export. */
  recordsExport: 'frontline.records.export',
  /** Import tickets and form submissions into your channels there. */
  recordsImport: 'frontline.records.import',
} as const;
