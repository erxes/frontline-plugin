import {
  IconChevronRight,
  IconGitBranch,
  IconMinus,
  IconPlus,
  IconUser,
} from '@tabler/icons-react';
import { Button, Collapsible, IconComponent, Sidebar, storedFamily } from 'erxes-ui';
import { useAtom } from 'jotai';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';
import { z } from 'zod';
import { useQuery } from '@tanstack/react-query';
import { choicesQuery } from '~/shared/reference.ts';
import { PLUGIN } from '~/plugin.ts';
import { useCan } from '~/shared/permissions.ts';
import { channelOfPath, channelPath } from '~/shared/channelScope.ts';
import { channelTicketsPath } from '~/shared/listPath.ts';
import { type InboxChannel as Channel, useInboxAccess } from '~/shared/inboxes.ts';
import { inboxKindsOf, KindIcon, useKindNames } from '~/shared/kinds.tsx';
import { ChannelActions, ChannelsMenu } from './ChannelMenus.tsx';
import {
  Count,
  kindRule,
  NavGroup,
  useFilterLink,
  useIsFilteredBy,
  usePrefetchInbox,
} from './navLinks.tsx';
import { useInboxDestination } from './inboxLocation.ts';
import type { Counts } from './queries.ts';

/** Up to this many team channels all show; past it, the quiet ones fold behind one row. */
const SHOWN = 8;

/** More team channels than this get a filter box above them. */
const FILTER_FROM = SHOWN;

type ChannelBadge = Counts['channels'][number];

/**
 * Whether the member folded or unfolded each channel, remembered in the browser. Until they do,
 * the channel the page is inside starts unfolded and the others folded.
 */
const channelOpen = storedFamily({
  key: `${PLUGIN}:sidebar-channel`,
  schema: z.boolean().nullable(),
  initial: null,
});

/** The channel the open page is inside, from the address. */
const useOpenChannelId = () => channelOfPath(useLocation().pathname);

/**
 * One kind of integration in a channel, such as Messenger or Phone, with what waits unread in it:
 * its link filters the channel's inbox to that kind, or clears the filter when it is on, as the old
 * sidebar's rows under each channel did.
 */
const KindLink = ({ inbox, kind, unread }: { inbox: string; kind: string; unread?: number }) => {
  const names = useKindNames();
  const { active, to } = useFilterLink(inbox, kindRule(kind));
  const prefetch = usePrefetchInbox();

  return (
    <Sidebar.SubItem>
      <Sidebar.SubButton
        isActive={active}
        className="@max-[11rem]:h-auto @max-[11rem]:flex-wrap"
        render={
          <Link
            to={to}
            aria-current={active ? 'page' : undefined}
            title={names[kind] ?? kind}
            {...prefetch(to)}
          />
        }
      >
        <KindIcon kind={kind} />
        <div className="min-w-0 flex-1 truncate @max-[11rem]:order-first @max-[11rem]:basis-full @max-[11rem]:wrap-anywhere @max-[11rem]:whitespace-normal">
          {names[kind] ?? kind}
        </div>
        <Count count={unread} />
      </Sidebar.SubButton>
    </Sidebar.SubItem>
  );
};

/** Keep a short team or region suffix visible when channels share a long prefix. */
const ChannelName = ({ name }: { name: string }) => {
  const suffix = name.match(/ \S{1,5}$/u)?.[0];

  return (
    <span className="flex min-w-0 flex-1 @max-[11rem]:block @max-[11rem]:wrap-anywhere">
      <span className="truncate @max-[11rem]:whitespace-normal">
        {suffix ? name.slice(0, -suffix.length) : name}
      </span>
      {suffix && <span className="shrink-0 whitespace-pre-wrap">{suffix}</span>}
    </span>
  );
};

/** The name opens the team's last view. The chevron reveals sources without changing teams. */
export const ChannelItem = ({ channel, badge }: { channel: Channel; badge?: ChannelBadge }) => {
  const { t } = useTranslation('frontline');
  const [toggled, setToggled] = useAtom(channelOpen(`${useInboxAccess()}:${channel.id}`));
  const inside = useOpenChannelId() === channel.id;
  const open = toggled ?? inside;
  const prefetch = usePrefetchInbox();
  const inbox = channelPath(channel.id, 'inbox');
  const to = useInboxDestination(channel.id);
  const works = useCan()('channelView');

  const pipelines = useChannelPipelines(channel.id, works);
  const kinds = channel.kinds.flatMap(inboxKindsOf);
  const filteredBy = useIsFilteredBy();
  const active = inside && (!open || !kinds.some((kind) => filteredBy(kindRule(kind))));
  const name = channel.personal ? t('my-inbox', 'My inbox') : channel.name;

  return (
    <Collapsible
      className="group/channel @container"
      open={open}
      onOpenChange={setToggled}
      render={<Sidebar.MenuItem />}
    >
      <div className="relative flex items-center">
        {(kinds.length > 0 || pipelines.length > 0) && (
          <Collapsible.Trigger
            render={
              <Button
                variant="ghost"
                size="icon"
                className="size-5 shrink-0 @max-[11rem]:size-3"
                aria-label={t('channel-kinds', '{{name}} integrations', { name })}
              />
            }
          >
            <IconChevronRight className="size-3.5 text-muted-foreground transition-transform group-data-open/channel:rotate-90" />
          </Collapsible.Trigger>
        )}
        <Sidebar.MenuButton
          className="flex-1 @max-[11rem]:h-auto"
          isActive={active}
          tooltip={{
            children: name,
            className: 'max-w-xs wrap-anywhere',
            sideOffset: works ? 28 : 8,
          }}
          tooltipVisibility="always"
          render={<Link to={to} aria-current={active ? 'page' : undefined} {...prefetch(to)} />}
        >
          <div className="flex min-w-0 flex-1 items-center gap-1 @max-[11rem]:flex-col @max-[11rem]:items-start @max-[11rem]:[&>svg]:hidden">
            {channel.icon ? (
              <IconComponent name={channel.icon} className="size-3.5 shrink-0" />
            ) : (
              channel.personal && <IconUser className="size-3.5 shrink-0" />
            )}
            <ChannelName name={name} />
            <Count count={badge?.unread} compact />
          </div>
        </Sidebar.MenuButton>
        {works && <ChannelActions channel={channel} />}
      </div>
      <Collapsible.Panel>
        <Sidebar.Sub className="@max-[11rem]:ml-0">
          {kinds.map((kind) => (
            <KindLink
              key={kind}
              inbox={inbox}
              kind={kind}
              unread={badge?.kinds.find((row) => row.kind === kind)?.unread}
            />
          ))}
          {pipelines}
        </Sidebar.Sub>
      </Collapsible.Panel>
    </Collapsible>
  );
};

const useChannelPipelines = (id: string, enabled: boolean) => {
  const { data } = useQuery({ ...choicesQuery, enabled });

  if (!enabled || !data) return [];

  return data.pipelines
    .filter((pipeline) => pipeline.channelId === id)
    .map((pipeline) => (
      <Sidebar.SubItem key={pipeline.id}>
        <Sidebar.SubButton
          className="@max-[11rem]:h-auto @max-[11rem]:flex-wrap"
          render={<Link to={channelTicketsPath(id, pipeline.id)} title={pipeline.name} />}
        >
          <IconGitBranch />
          <div className="min-w-0 truncate @max-[11rem]:wrap-anywhere @max-[11rem]:whitespace-normal">
            {pipeline.name}
          </div>
        </Sidebar.SubButton>
      </Sidebar.SubItem>
    ));
};

/** A count in flight never marks an inbox quiet. */
const visibleTeams = (
  channels: Channel[],
  badges: ReadonlyMap<string, ChannelBadge>,
  openId?: string,
) => {
  if (channels.length <= SHOWN) return channels;
  const busy = channels.filter(({ id }) => badges.get(id)?.unread !== 0 || id === openId);
  const first = (busy.length ? busy : channels).slice(0, SHOWN);

  return channels.filter((channel) => first.includes(channel) || channel.id === openId);
};

/** Keep the selected team visible even when the quiet channels are folded. */
export const Channels = ({
  channels,
  badges,
  hasPersonal,
}: {
  channels: Channel[];
  badges: ReadonlyMap<string, ChannelBadge>;
  hasPersonal: boolean;
}) => {
  const { t } = useTranslation('frontline');
  const [expanded, setExpanded] = useState(false);
  const [search, setSearch] = useState('');
  const openId = useOpenChannelId();
  const works = useCan()('channelView');

  const query = search.trim().toLowerCase();
  const folded = visibleTeams(channels, badges, openId);

  const shown = query
    ? channels.filter((channel) => channel.name.toLowerCase().includes(query))
    : expanded
      ? channels
      : folded;

  const hidden = channels.length - folded.length;

  const hiddenQuiet = channels.every(
    (channel) => folded.includes(channel) || badges.get(channel.id)?.unread === 0,
  );

  return (
    <NavGroup
      id="team"
      label={t('channels', 'Channels')}
      action={works && <ChannelsMenu hasPersonal={hasPersonal} />}
    >
      {channels.length > FILTER_FROM && (
        <Sidebar.MenuItem>
          <Sidebar.Input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t('filter-channels', 'Filter channels')}
            aria-label={t('filter-channels', 'Filter channels')}
          />
        </Sidebar.MenuItem>
      )}
      {shown.map((channel) => (
        <ChannelItem key={channel.id} channel={channel} badge={badges.get(channel.id)} />
      ))}
      {query && shown.length === 0 && (
        <Sidebar.MenuItem>
          <span className="block px-2 py-1 text-xs text-muted-foreground">
            {t('no-channels-match', 'No channel matches')}
          </span>
        </Sidebar.MenuItem>
      )}
      {!query && hidden > 0 && (
        <Sidebar.MenuItem>
          <Button
            variant="ghost"
            size="sm"
            className="w-full justify-start"
            onClick={() => setExpanded((value) => !value)}
          >
            {expanded ? <IconMinus /> : <IconPlus />}
            {expanded
              ? t('show-fewer-channels', 'Show fewer channels')
              : hiddenQuiet
                ? t('quiet-channels', {
                    defaultValue_one: '{{count}} quiet channel',
                    defaultValue_other: '{{count}} quiet channels',
                    count: hidden,
                  })
                : t('more-channels', {
                    defaultValue_one: '{{count}} more channel',
                    defaultValue_other: '{{count}} more channels',
                    count: hidden,
                  })}
          </Button>
        </Sidebar.MenuItem>
      )}
    </NavGroup>
  );
};
