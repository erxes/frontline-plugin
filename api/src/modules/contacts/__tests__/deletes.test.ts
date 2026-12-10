import type * as Sdk from '@erxes/plugin-sdk';
import { describe, expect, it, vi } from 'vite-plus/test';
import { z } from 'zod';
import { serve } from '#/test/http.ts';
import { clientAs } from '#/test/member.ts';
import {
  channelFor,
  fakeProviders,
  fixture,
  serve as serveWebhooks,
  telegramApi,
  webhookOf,
} from '../../integrations/__tests__/fakes.ts';
import { asked } from '../../integrations/__tests__/standIns.ts';

vi.mock('#/core.ts', async (importOriginal) =>
  (await import('../../integrations/__tests__/standIns.ts')).coreStandIn(await importOriginal()),
);

// Core signs each event delivery; here the token `core-event` stands for its signature.
vi.mock('@erxes/plugin-sdk', async (importOriginal) => {
  const actual = await importOriginal<typeof Sdk>();
  const { sdkStandIn } = await import('../../integrations/__tests__/standIns.ts');

  return {
    ...sdkStandIn(actual),
    verifyCoreEvent: async (authorization: string | undefined, raw: string) => {
      if (authorization !== 'Bearer core-event') throw new Error('not signed by core');

      return actual.DeliveredEvent.parse(JSON.parse(raw));
    },
  };
});

const webhooks = serveWebhooks();
const api = serve('/api');

/** Core's `core.customer.deleted` for `customerId`, delivered to `/api/events`. */
const deleted = async (orgId: string, customerId: string) => {
  const at = new Date().toISOString();
  const id = `event-deleted-${customerId}`;
  const type = 'core.customer.deleted';

  return (
    await api.post(
      '/events',
      {
        id,
        type,
        organizationId: orgId,
        createdAt: at,
        data: {
          id,
          source: 'core',
          type,
          version: 1,
          subjectType: 'customer',
          subjectId: customerId,
          entityType: 'customer',
          entityId: customerId,
          actorType: 'user',
          actorId: 'admin',
          agentKeyId: null,
          payload: {},
          summary: null,
          link: null,
          occurredAt: at,
          createdAt: at,
        },
      },
      'core-event',
    )
  ).status;
};

/** Telegram's update with message `id` from the private chat 4242, as the fixture's sender. */
const fromSender = (id: number) =>
  JSON.stringify({
    update_id: 918279000 + id,
    message: {
      message_id: id,
      from: { id: 4242, is_bot: false, first_name: 'Bat' },
      chat: { id: 4242, type: 'private' },
      date: 1763180300 + id,
      text: `Message ${id}`,
    },
  });

const Conversations = z.array(z.looseObject({ customerId: z.string() }));

describe('deleted customers', () => {
  it('a sender whose customer core deleted becomes a customer again on their next message', async () => {
    const calls = fakeProviders(telegramApi);
    const owner = clientAs('org-del-a');
    const account = await owner.integrations.telegram.connect({ token: '777:good-token-abc' });
    const { path, signed } = webhookOf(calls);

    await channelFor('org-del-a', 'telegram', account.id);
    expect(await webhooks.deliver(path, fixture('telegram-update.json'), signed)).toBe(200);

    const [first] = Conversations.parse((await owner.conversations.list({})).conversations);
    const lead = first?.customerId ?? '';
    const made = asked.customers;

    // Another organisation's delete, and one of a customer nobody wrote as, change nothing.
    expect(await deleted('org-del-other', lead)).toBe(204);
    expect(await deleted('org-del-a', 'customer-nobody')).toBe(204);
    expect(await webhooks.deliver(path, fromSender(81), signed)).toBe(200);
    expect(asked.customers).toBe(made);

    // A member deletes the lead in core: the sender's next message makes them a customer again.
    expect(await deleted('org-del-a', lead)).toBe(204);
    // Core delivers again until it hears 2xx; a repeat changes nothing.
    expect(await deleted('org-del-a', lead)).toBe(204);
    expect(await webhooks.deliver(path, fromSender(82), signed)).toBe(200);
    expect(asked.customers).toBe(made + 1);

    // The link to the new customer stays: a later message makes none.
    expect(await webhooks.deliver(path, fromSender(83), signed)).toBe(200);
    expect(asked.customers).toBe(made + 1);
  });
});
