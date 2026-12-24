import express from 'express';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { config } from '#/config.ts';

const PAGE = 'whatsapp-signup.html';

const matches = (pattern: string, origin: string) => {
  const [scheme = '', domain] = pattern.split('*.');

  if (domain === undefined) return origin === pattern;
  const label = origin.slice(scheme.length, -(domain.length + 1));

  return /^[a-z0-9-]+$/.test(label) && origin === `${scheme}${label}.${domain}`;
};

/**
 * The signup page at `/ui`, told which window it may answer: the `opener` it was opened with, when
 * that is one of ours. Whoever receives a signup code can connect that business's number to their
 * own workspace, so any other address gets the built page, which answers no one.
 */
export const signupPage = (dir: string) => {
  const router = express.Router();
  router.get(`/${PAGE}`, async (req, res, next) => {
    const { opener } = req.query;

    if (
      typeof opener !== 'string' ||
      !config.whatsapp.signupOpeners.some((pattern) => matches(pattern, opener))
    ) {
      next();

      return;
    }

    const page = await readFile(join(dir, PAGE), 'utf8');
    const meta = `<meta name="signup-opener" content="${encodeURIComponent(opener)}">`;

    res
      .set('cache-control', 'no-store')
      .type('html')
      .send(page.replace('</head>', `${meta}</head>`));
  });

  return router;
};
