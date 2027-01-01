import { orpc as core } from '@erxes/core-contract/client';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

const portalsQuery = core.portals.list.queryOptions({ retry: false, throwOnError: false });

/** The organisation's portals: the stores, hotels and tour sites its customers sign in to. */
export const usePortals = () => useQuery(portalsQuery).data?.data ?? [];

/**
 * Whether the agent can reach the apps on the portal `id`, and the portal's name. Core keeps a
 * plugin on its portals after it is uninstalled, so each is looked up among the installed ones:
 * `off` when one isn't, `missing` naming them; `empty` when the portal has none; `gone` when the
 * portal was deleted; `unknown` when core doesn't tell this member. Null without a portal, or
 * until core answers.
 */
export const usePortalHealth = (id: string | null) => {
  const { t } = useTranslation();
  const portals = useQuery({ ...portalsQuery, enabled: id !== null });

  const plugins = useQuery(
    core.plugins.list.queryOptions({ enabled: id !== null, retry: false, throwOnError: false }),
  );

  if (id === null) return null;

  const health = (state: 'on' | 'off' | 'empty' | 'gone' | 'unknown', name = id, missing = '') => ({
    state,
    name,
    missing,
  });

  if (portals.isError || plugins.isError) return health('unknown');

  if (!portals.data || !plugins.data) return null;

  const portal = portals.data.data.find((one) => one.id === id);

  if (!portal) return health('gone');

  if (portal.plugins.length === 0) return health('empty', portal.name);

  const known = new Map(plugins.data.data.map((plugin) => [plugin.name, plugin]));

  // Web keeps each plugin's own words in the namespace named for it.
  const missing = portal.plugins
    .filter((plugin) => known.get(plugin)?.installation?.status !== 'active')
    .map((plugin) => t(known.get(plugin)?.manifest?.title ?? plugin, { ns: plugin }));

  return health(missing.length > 0 ? 'off' : 'on', portal.name, missing.join(', '));
};
