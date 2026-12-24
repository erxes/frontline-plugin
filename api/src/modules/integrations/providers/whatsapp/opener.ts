import express from 'express';
import { existsSync, readFileSync } from 'node:fs';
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
  const file = join(dir, PAGE);
  // Read once: the built page does not change while the process runs.
  const page = existsSync(file) ? readFileSync(file, 'utf8') : null;

  router.get(`/${PAGE}`, (req, res, next) => {
    // A repeated parameter arrives as an array, which names no opener.
    const opener = typeof req.query.opener === 'string' ? req.query.opener : '';

    if (!page || !config.whatsapp.signupOpeners.some((pattern) => matches(pattern, opener))) {
      next();

      return;
    }

    const meta = `<meta name="signup-opener" content="${encodeURIComponent(opener)}">`;

    res
      .set('cache-control', 'no-store')
      .type('html')
      .send(page.replace('</head>', `${meta}</head>`));
  });

  return router;
};
