import { expect, it, vi } from 'vite-plus/test';
import { answeredBy } from '#/test/agents.ts';
import { conversationWith, fakeProviders, runQueued, serve } from './fakes.ts';
import { batch, business, connectPhone, from, question, signature } from './whatsappGraph.ts';

vi.mock('#/core.ts', async (original) =>
  (await import('./standIns.ts')).coreStandIn(await original()),
);

vi.mock('@erxes/plugin-sdk', async (original) =>
  (await import('./standIns.ts')).sdkStandIn(await original()),
);

const { deliver, coreEvent } = serve();

const template = (name: string, more: Record<string, unknown> = {}) => ({
  name,
  language: 'en_US',
  status: 'APPROVED',
  category: 'UTILITY',
  components: [{ type: 'BODY', text: 'Hi {{1}}, order {{2}} is ready.' }],
  ...more,
});

it('lists sendable templates and sends one with its variables', async () => {
  const calls = fakeProviders((call) => {
    const path = call.url.pathname;

    if (path.endsWith('/message_templates'))
      return {
        data: [
          template('ready'),
          template('draft', { status: 'PENDING' }),
          template('picture', { components: [{ type: 'HEADER', format: 'IMAGE' }] }),
        ],
      };

    if (path.endsWith('/messages')) return { messages: [{ id: 'wamid.template' }] };

    return business('41', '4041')(call);
  });

  const { owner } = await connectPhone('templates', '41', '4041');
  const raw = batch('41', '4041', [question]);

  expect(await deliver('/whatsapp', raw, signature(raw))).toBe(200);

  const conversationId = await conversationWith('templates', from);
  const { integrationId } = await owner.conversations.get({ id: conversationId });
  const agentId = await answeredBy(owner, integrationId);

  await owner.integrations.setAgent({ id: integrationId, mode: 'shadow' });
  await coreEvent('templates', 'ev-templates', 'core.plugin_agent.finished', {
    plugin: 'frontline',
    key: 'customer',
    instance: agentId,
    conversation: conversationId,
    answer: 'Your order is ready.',
    blocks: [],
  });
  expect(await owner.conversations.agentDraft({ id: conversationId })).toMatchObject({
    content: 'Your order is ready.',
  });

  const api = owner.integrations.whatsapp;
  const { templates } = await api.templates({ conversationId });

  expect(templates).toMatchObject([{ name: 'ready', variables: ['1', '2'] }]);

  await expect(
    api.sendTemplate({ conversationId, name: 'ready', language: 'en_US', values: { '1': 'Bat' } }),
  ).rejects.toThrow('fill in all');

  const { id } = await api.sendTemplate({
    conversationId,
    name: 'ready',
    language: 'en_US',
    values: { '1': 'Bat', '2': 'A7' },
  });

  // The template answered the customer, so the agent's draft goes.
  expect(await owner.conversations.agentDraft({ id: conversationId })).toBeNull();

  await runQueued();

  expect(calls.findLast((call) => call.url.pathname.endsWith('/messages'))?.body).toMatchObject({
    to: from,
    type: 'template',
    template: {
      name: 'ready',
      language: { code: 'en_US' },
      components: [
        {
          type: 'body',
          parameters: [
            { type: 'text', text: 'Bat' },
            { type: 'text', text: 'A7' },
          ],
        },
      ],
    },
  });

  const { messages } = await owner.conversations.messages.list({ conversationId });

  expect(messages.find((message) => message.id === id)).toMatchObject({
    content: 'Hi Bat, order A7 is ready.',
    deliveryStatus: 'sent',
  });
  await expect(owner.conversations.messages.update({ id, content: 'changed' })).rejects.toThrow(
    'cannot be edited',
  );
});
