import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vite-plus/test';
import type * as CoreModule from '#/core.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { clientAs } from '#/test/member.ts';

/** What core's engine got, and whether it fails to list runs. */
const engine = vi.hoisted(() => ({
  asked: [] as { conversation: string; text: string }[],
  restarted: [] as string[],
  runsDown: false,
}));

/** A product card, and a block of a kind newer than this build's contract. */
const product = {
  kind: 'product',
  title: 'Felt boots',
  price: '450,000₮',
  text: 'Handmade in Arkhangai.',
  imageUrl: 'https://shop.example.com/boots.jpg',
  url: 'https://shop.example.com/boots',
};

const call = {
  id: 'call-1',
  tool: 'callApi',
  procedure: 'products.list',
  query: null,
  ok: true,
  status: null,
  code: null,
  message: null,
  permission: null,
  lacking: null,
};

// Tests never reach core: the agent answers with the product and a newer block, after one call.
vi.mock('#/core.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof CoreModule>();

  const agents = {
    pluginRestart: async ({ conversation }: { conversation: string }) => {
      engine.restarted.push(conversation);

      return { ok: true };
    },
    pluginAsk: async ({ conversation, text }: { conversation: string; text: string }) => {
      engine.asked.push({ conversation, text });

      return {
        answer: 'We have felt boots.',
        blocks: [product, { kind: 'carousel', items: [] }],
        model: 'claude-sonnet-5-5',
        handedOff: null,
      };
    },
    pluginRuns: async () => {
      if (engine.runsDown) throw new Error('core is down');

      return {
        data: [
          {
            at: '2026-12-21T10:00:00.000Z',
            text: 'Boots?',
            answer: 'We have felt boots.',
            model: 'claude-sonnet-5-5',
            status: 'done',
            failure: null,
            handedOff: null,
            calls: [call],
          },
        ],
      };
    },
  };

  const forOrg = () => ({ agents });

  return {
    ...actual,
    core: { ...actual.core, forOrg },
    patientCore: { ...actual.patientCore, forOrg },
  };
});

/** A new organisation with one agent. */
const setUp = async () => {
  const orgId = `org-${randomUUID()}`;
  const client = clientAs(orgId);
  const agent = await client.agents.create({ name: 'Shop', instructions: 'Sell boots.' });

  return { orgId, client, agent };
};

describe('agents.try', () => {
  it('answers with its blocks, model and the API calls it made', async () => {
    const { orgId, client, agent } = await setUp();

    const said = await client.agents.try({ id: agent.id, text: 'Boots?', restart: true });

    expect(said).toEqual({
      answer: 'We have felt boots.',
      blocks: [product],
      model: 'claude-sonnet-5-5',
      handedOff: null,
      calls: [call],
    });
    expect(engine.restarted).toContain(`try-user-${orgId}`);
    expect(engine.asked.at(-1)).toEqual({ conversation: `try-user-${orgId}`, text: 'Boots?' });
  });

  it('sends an ad before the message, as a customer who opened it', async () => {
    const { client, agent } = await setUp();

    await client.agents.try({ id: agent.id, text: 'How much?', ad: 'Felt boots, 20% off' });

    const sent = engine.asked.at(-1)?.text ?? '';

    expect(sent).toMatch(/^Meta ad the customer opened\./);
    expect(sent).toContain('"post":"Felt boots, 20% off"');
    expect(sent).toMatch(/Customer message:\nHow much\?$/);
  });

  it('still answers when core cannot list its runs', async () => {
    const { client, agent } = await setUp();

    engine.runsDown = true;

    try {
      const said = await client.agents.try({ id: agent.id, text: 'Boots?' });

      expect(said).toMatchObject({ answer: 'We have felt boots.', blocks: [product], calls: [] });
    } finally {
      engine.runsDown = false;
    }
  });

  it("refuses another organisation's agent and a member who can't manage integrations", async () => {
    const { orgId, agent } = await setUp();

    await expect(
      clientAs(`org-${randomUUID()}`).agents.try({ id: agent.id, text: 'Boots?' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });

    await expect(
      clientAs(orgId, [PERMISSIONS.integrationView]).agents.try({ id: agent.id, text: 'Boots?' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});
