import { IconInfoCircle } from '@tabler/icons-react';
import { IconTip } from 'erxes-ui';

/** Help kept off the screen: an info icon that says it on hover or focus. */
export const InfoTip = ({ label }: { label: string }) => (
  <IconTip label={label}>
    <button
      type="button"
      aria-label={label}
      className="rounded-sm text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <IconInfoCircle aria-hidden className="size-4" />
    </button>
  </IconTip>
);
