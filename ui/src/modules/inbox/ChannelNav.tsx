import {
  IconCaretRightFilled,
  IconCircles,
  IconForms,
  IconInbox,
  IconLayoutKanban,
  IconMinus,
  IconPlus,
  IconTicket,
  IconUser,
} from '@tabler/icons-react';
import { Button, Collapsible, IconComponent, Sidebar, storedFamily } from 'erxes-ui';
import { useAtom } from 'jotai';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';
import { z } from 'zod';
import { useChoices } from '@/tickets/queries.ts';
import { PLUGIN } from '~/plugin.ts';
import { useCan } from '~/shared/permissions.ts';
import { channelOfPath, channelPath } from '~/shared/channelScope.ts';
import { channelTicketsPath, PIPELINE_PARAM } from '~/shared/listPath.ts';
import { KindIcon, useKindNames } from '~/shared/kinds.tsx';
import { ChannelActions, ChannelsMenu } from './ChannelMenus.tsx';
import {
  Count,
  kindRule,
  NavGroup,
  useFilterLink,
  useIsFilteredBy,
  usePrefetchInbox,
} from './navLinks.tsx';
import type { InboxCounts } from './queries.ts';

/** Up to this many team channels all show; past it, the quiet ones fold behind one row. */
const SHOWN = 8;

/** More team channels than this get a filter box above them. */
const FILTER_FROM = 8;

type Channel = InboxCounts['channels'][number];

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
const KindLink = ({ inbox, kind, unread }: { inbox: string; kind: string; unread: number }) => {
  const names = useKindNames();
  const { active, to } = useFilterLink(inbox, kindRule(kind));
  const prefetch = usePrefetchInbox();

  return (
    <Sidebar.SubItem>
      <Sidebar.SubButton isActive={active} render={<Link to={to} {...prefetch(to)} />}>
        <KindIcon kind={kind} />
        <span className="min-w-0 flex-1 truncate">{names[kind] ?? kind}</span>
        <Count count={unread} />
      </Sidebar.SubButton>
    </Sidebar.SubItem>
  );
};

/**
 * A channel the member works in, unfolding to its pages: its inbox with what waits unread, a row
 * per kind of integration in it, its tickets (a link per pipeline when it has several) and its forms. Its settings are in its menu, as a team's
 * are, and open in Frontline's settings. Inside it, every page shows only its work, so the member
 * always knows which channel they are in.
 */
const ChannelItem = ({ channel, icon }: { channel: Channel; icon: ReactNode }) => {
  const { t } = useTranslation('frontline');
  const { pathname, search } = useLocation();
  const [toggled, setToggled] = useAtom(channelOpen(channel.id));
  const inside = useOpenChannelId() === channel.id;
  const open = toggled ?? inside;
  const prefetch = usePrefetchInbox();
  const pipelines = useChoices().pipelines.filter((pipeline) => pipeline.channelId === channel.id);
  const picked = new URLSearchParams(search).get(PIPELINE_PARAM) ?? pipelines[0]?.id;
  const inbox = channelPath(channel.id, 'inbox');
  const tickets = channelPath(channel.id, 'tickets');
  const forms = channelPath(channel.id, 'forms');
  const can = useCan();
  const works = can('channelView');
  // A kind's row marks the page when it filters the inbox, so Inbox doesn't too.
  const filteredBy = useIsFilteredBy();
  const kindOn = channel.kinds.some(({ kind }) => filteredBy(kindRule(kind)));

  return (
    <Collapsible
      className="group/channel"
      open={open}
      onOpenChange={setToggled}
      render={<Sidebar.MenuItem />}
    >
      <Collapsible.Trigger render={<Sidebar.MenuButton isActive={inside && !open} />}>
        {channel.icon ? <IconComponent name={channel.icon} /> : icon}
        <span className="min-w-0 flex-1 truncate">{channel.name}</span>
        {!open && <Count count={channel.unread} beforeAction />}
        <IconCaretRightFilled className="size-3 shrink-0 text-accent-foreground transition-transform group-data-open/channel:rotate-90" />
      </Collapsible.Trigger>
      {works && <ChannelActions channel={channel} />}
      <Collapsible.Panel>
        <Sidebar.Sub>
          <Sidebar.SubItem>
            <Sidebar.SubButton
              isActive={pathname === inbox && !kindOn}
              render={<Link to={inbox} {...prefetch(inbox)} />}
            >
              <IconInbox />
              <span className="min-w-0 flex-1 truncate">{t('inbox', 'Inbox')}</span>
              <Count count={channel.unread} />
            </Sidebar.SubButton>
          </Sidebar.SubItem>
          {channel.kinds.map(({ kind, unread }) => (
            <KindLink key={kind} inbox={inbox} kind={kind} unread={unread} />
          ))}
          {!works ? null : pipelines.length > 1 ? (
            pipelines.map((pipeline) => (
              <Sidebar.SubItem key={pipeline.id}>
                <Sidebar.SubButton
                  isActive={pathname === tickets && picked === pipeline.id}
                  render={<Link to={channelTicketsPath(channel.id, pipeline.id)} />}
                >
                  <IconLayoutKanban />
                  <span className="min-w-0 truncate">{pipeline.name}</span>
                </Sidebar.SubButton>
              </Sidebar.SubItem>
            ))
          ) : (
            <Sidebar.SubItem>
              <Sidebar.SubButton isActive={pathname === tickets} render={<Link to={tickets} />}>
                <IconTicket />
                <span>{t('tickets', 'Tickets')}</span>
              </Sidebar.SubButton>
            </Sidebar.SubItem>
          )}
          {works && (
            <Sidebar.SubItem>
              <Sidebar.SubButton isActive={pathname === forms} render={<Link to={forms} />}>
                <IconForms />
                <span>{t('forms', 'Forms')}</span>
              </Sidebar.SubButton>
            </Sidebar.SubItem>
          )}
        </Sidebar.Sub>
      </Collapsible.Panel>
    </Collapsible>
  );
};

/**
 * The member's channels, their own inbox first: each unfolds to its inbox and tickets, its
 * settings in its menu. Of the team channels, those with something unread, and the open one, show first, up to
 * `SHOWN`; the rest fold behind one row. A member in many channels gets a filter box that
 * searches all of them.
 */
export const Channels = ({ channels, personal }: { channels: Channel[]; personal?: Channel }) => {
  const { t } = useTranslation('frontline');
  const [expanded, setExpanded] = useState(false);
  const [search, setSearch] = useState('');
  const openId = useOpenChannelId();
  const works = useCan()('channelView');

  const isOpen = (channel: Channel) => openId === channel.id;
  const query = search.trim().toLowerCase();
  const busy = channels.filter((channel) => channel.unread > 0 || isOpen(channel));

  const first =
    channels.length <= SHOWN ? channels : (busy.length > 0 ? busy : channels).slice(0, SHOWN);

  const opened = channels.find(isOpen);

  // The open channel always shows, even past the first `SHOWN`.
  const folded =
    opened && !first.includes(opened)
      ? channels.filter((channel) => first.includes(channel) || channel === opened)
      : first;

  const shown = query
    ? channels.filter((channel) => channel.name.toLowerCase().includes(query))
    : expanded
      ? channels
      : folded;

  const hidden = channels.length - folded.length;
  const hiddenQuiet = channels.every((channel) => folded.includes(channel) || !channel.unread);

  return (
    <NavGroup
      id="team"
      label={t('channels', 'Channels')}
      action={works && <ChannelsMenu hasPersonal={Boolean(personal)} />}
    >
      {personal && <ChannelItem channel={personal} icon={<IconUser />} />}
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
        <ChannelItem key={channel.id} channel={channel} icon={<IconCircles />} />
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
