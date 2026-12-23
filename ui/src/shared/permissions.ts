import { PERMISSIONS } from '@frontline/api/permissions';
import { usePermissionCheck } from 'erxes-ui';

/** One of Frontline's permissions, by its name in `PERMISSIONS`. */
export type Permission = keyof typeof PERMISSIONS;

/**
 * Whether the signed-in member holds any of the permissions named, so a page shows only what the
 * API lets them do. The API checks again.
 */
export const useCan = () => {
  const { hasActionPermission } = usePermissionCheck();

  return (...names: Permission[]) => names.some((name) => hasActionPermission(PERMISSIONS[name]));
};
