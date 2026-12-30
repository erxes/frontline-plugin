// The slots `frontline:channel` fills in core's side panel (`ui/src/config.tsx`), loaded together.
export { ChannelNew as New } from './ChannelNew.tsx';

export {
  ChannelActions as Actions,
  ChannelDetail as Detail,
  ChannelSubtitle as Subtitle,
  ChannelSummary as Summary,
  ChannelTitle as Title,
} from './ChannelPanel.tsx';

export {
  ChannelIntegrationsTab as IntegrationsTab,
  ChannelMembersTab as MembersTab,
  ChannelPipelinesTab as PipelinesTab,
  ChannelTemplatesTab as TemplatesTab,
} from './ChannelTabs.tsx';
