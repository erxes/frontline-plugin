import type { InferClientOutputs } from '@orpc/client';
import { useQuery } from '@tanstack/react-query';
import type { Client } from '@frontline/api';
import { orpc } from '~/orpc.ts';
import { PLUGIN } from '~/plugin.ts';

export type MessengerSettings = InferClientOutputs<Client>['integrations']['messenger']['settings'];

/** What the settings page's one form edits: the messenger's settings as the API reads them. */
export type MessengerForm = MessengerSettings['config'];

export const useMessengerSettings = (id: string) =>
  useQuery(orpc.integrations.messenger.settings.queryOptions({ input: { id } }));

/** A messenger page's sections, one address each; all but Install edit its settings. */
export const MESSENGER_SECTIONS = [
  'install',
  'greeting',
  'appearance',
  'availability',
  'behaviour',
  'bot',
  'faq',
  'tickets',
] as const;

export type MessengerSection = (typeof MESSENGER_SECTIONS)[number];

/** The sections that edit the settings, beside the preview. */
export type SettingsSection = Exclude<MessengerSection, 'install'>;

/** The page of messenger `id`, open at `section`; it opens on Install. */
export const messengerPath = (id: string, section: MessengerSection = 'install') =>
  `/${PLUGIN}/inbox/messengers/${encodeURIComponent(id)}${section === 'install' ? '' : `/${section}`}`;

/**
 * Ready-made colour pairs for the launcher and header, as the old messenger offered them. Each
 * reads at 4.5:1 or more, the contrast small text needs.
 */
export const COLOR_THEMES = [
  { name: 'Indigo', color: '#4F46E5', textColor: '#FFFFFF' },
  { name: 'Blue', color: '#2563EB', textColor: '#FFFFFF' },
  { name: 'Teal', color: '#0F766E', textColor: '#FFFFFF' },
  { name: 'Rose', color: '#E11D48', textColor: '#FFFFFF' },
  { name: 'Amber', color: '#F59E0B', textColor: '#111827' },
  { name: 'Slate', color: '#1E293B', textColor: '#FFFFFF' },
] as const;
