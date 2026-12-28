import { cn, Table } from 'erxes-ui';
import type { ReactNode } from 'react';

/**
 * A card's table, its columns equally wide. A `wide` one's are as wide as their text and its first
 * takes the rest, cut to it, down to a width that still reads: past that its card scrolls.
 */
export const CardTable = ({ wide = false, children }: { wide?: boolean; children: ReactNode }) => (
  <Table
    className={cn(
      wide &&
        'table-auto [&_td]:whitespace-nowrap [&_td:first-child]:max-w-0 [&_th:first-child]:w-full [&_th:first-child]:min-w-44',
    )}
  >
    {children}
  </Table>
);
