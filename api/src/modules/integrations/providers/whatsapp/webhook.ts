import express from 'express';
import { z } from 'zod';
import { config } from '#/config.ts';
import { logger } from '#/logger.ts';
import { inOrder } from '../../provider.ts';
import { sameText, signedWith } from '../../secrets.ts';
import { accountOf } from '../../store.ts';
import { MetaId } from './graph.ts';
import { receiveMessage } from './inbound.ts';
import { phoneKey } from './ownership.ts';
import { receiveStatus } from './receipts.ts';

const items = z.array(z.unknown()).default([]);
const Envelope = z.object({ object: z.literal('whatsapp_business_account'), entry: items });
const Entry = z.object({ id: MetaId, changes: items });

const Change = z.object({
  field: z.literal('messages'),
  value: z.object({
    metadata: z.object({ phone_number_id: MetaId }),
    messages: items,
    statuses: items,
    contacts: items,
  }),
});

/** Keep processing independent items, then request redelivery of the batch if any write failed. */
const processBatch = async (body: unknown) => {
  const envelope = Envelope.safeParse(body).data;

  if (!envelope) return true;
  let ok = true;

  const failed = (error: unknown) => {
    ok = false;
    logger.error({ err: error }, 'WhatsApp webhook item needs redelivery');
  };

  await inOrder(envelope.entry, async (raw) => {
    const entry = Entry.safeParse(raw).data;

    if (!entry) return;
    await inOrder(entry.changes, async (item) => {
      const value = Change.safeParse(item).data?.value;

      if (!value) return;

      const row = await accountOf({
        provider: 'whatsapp',
        key: phoneKey(value.metadata.phone_number_id),
      }).catch(failed);

      if (
        !row ||
        row.config.wabaId !== entry.id ||
        row.externalId !== value.metadata.phone_number_id
      )
        return;
      await inOrder(value.messages, async (message) =>
        receiveMessage(row, entry.id, message, value.contacts).catch(failed),
      );
      await inOrder(value.statuses, async (status) => receiveStatus(row, status).catch(failed));
    });
  });

  return ok;
};

export const whatsappWebhooks = () => {
  const router = express.Router();
  router.get('/whatsapp', (req, res) => {
    const { verifyToken } = config.whatsapp;
    const challenge = req.query['hub.challenge'];

    if (
      verifyToken &&
      req.query['hub.mode'] === 'subscribe' &&
      typeof challenge === 'string' &&
      sameText(verifyToken, req.query['hub.verify_token'])
    )
      res.type('text/plain').send(encodeURIComponent(challenge));
    else res.sendStatus(403);
  });
  router.post(
    '/whatsapp',
    express.raw({ type: '*/*', limit: '3mb', inflate: false }),
    async (req, res) => {
      const { appSecret } = config.whatsapp;
      const raw: unknown = req.body;

      if (
        !appSecret ||
        !Buffer.isBuffer(raw) ||
        !signedWith(appSecret, raw, req.get('x-hub-signature-256'))
      ) {
        res.sendStatus(401);

        return;
      }

      let body: unknown;

      try {
        body = JSON.parse(raw.toString('utf8'));
      } catch (error) {
        logger.warn({ err: error }, 'Invalid WhatsApp JSON');
        res.sendStatus(400);

        return;
      }

      res.sendStatus((await processBatch(body)) ? 200 : 503);
    },
  );

  return router;
};
