import { ORPCError, ValidationError } from '@orpc/server';
import { z } from 'zod';
import { logger } from '#/logger.ts';

/** Logs a procedure that failed, but not one that refused its caller. */
export const logFailure = (error: unknown) => {
  if (!(error instanceof ORPCError) || error.status >= 500) logger.error(error);
};

type Issues = ValidationError['issues'];

/**
 * Refused input says what is wrong, by `explain`, where oRPC says "Input validation failed".
 */
const explainInput = (explain: (issues: Issues) => string) => (error: unknown) => {
  if (
    error instanceof ORPCError &&
    error.code === 'BAD_REQUEST' &&
    error.cause instanceof ValidationError
  ) {
    throw new ORPCError('BAD_REQUEST', {
      message: explain(error.cause.issues),
      data: error.data,
      cause: error.cause,
    });
  }
};

/** The first issue's own words, for a person. */
export const firstIssue = explainInput((issues) => issues[0]?.message ?? 'Input validation failed');

/** Every issue and where, as zod's pretty error ("✖ A question needs at least 2 options → at steps[0].options"). */
export const everyIssue = explainInput((issues) => z.prettifyError({ issues }));
