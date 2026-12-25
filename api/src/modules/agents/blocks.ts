import { AgentBlock } from '@erxes/core-contract';
import { z } from 'zod';

/**
 * An answer's blocks as this build reads them. One whose kind is newer than this build's contract
 * is left out, so the answer and the other blocks still show.
 */
export const Blocks = z.array(z.unknown()).transform((blocks) =>
  blocks.flatMap((block) => {
    const parsed = AgentBlock.safeParse(block);

    return parsed.success ? [parsed.data] : [];
  }),
);
