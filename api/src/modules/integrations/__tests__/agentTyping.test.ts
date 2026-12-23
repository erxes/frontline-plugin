import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { answeredBy } from '#/test/agents.ts';
import { asked } from './standIns.ts';
import { conversationWith, fakeProviders, graphApi, type ProviderCall, serve } from './fakes.ts';
import { messagingWith, said } from './metaMessaging.ts';

vi.mock('#/core.ts', async (importOriginal) =>
  (await import('./standIns.ts')).coreStandIn(await importOriginal()),
);

vi.mock('@erxes/plugin-sdk', async (importOriginal) =>
  (await import('./standIns.ts')).sdkStandIn(await importOriginal()),
);

const clock = vi.hoisted(() => ({ waits: new Map<() => void, number>() }));

vi.mock('node:timers/promises', () => ({
  setTimeout: (ms: number) =>
    new Promise<void>((resolve) => {
      clock.waits.set(resolve, ms);
    }),
}));

const { connectMeta, deliver, coreEvent } = serve();

const messaging = messagingWith(deliver);

const ACCOUNTS = { facebook: 'page-1', instagram: 'ig-1' };

/** The page or account, answered by an agent, and what its customer sees. */
const withAgent = async (orgId: string, provider: 'facebook' | 'instagram') => {
  const calls = fakeProviders(graphApi);
  const { owner, integration } = await connectMeta(orgId, provider);
  const instance = await answeredBy(owner, integration.id);
  const object = provider === 'facebook' ? 'page' : provider;
  const account = ACCOUNTS[provider];

  return {
    owner,
    dots: () =>
      calls
        .filter((call: ProviderCall) => call.url.pathname.endsWith('/me/messages'))
        .map((call) => call.body),
    asks: (customer: string, mid: string, rest: Record<string, unknown> = {}) =>
      messaging(object, account, [said(customer, account, mid, { text: 'Hello', ...rest })]),
    answers: (conversation: string) =>
      coreEvent(orgId, `${conversation}-answered`, 'core.plugin_agent.finished', {
        plugin: 'frontline',
        key: 'customer',
        instance,
        conversation,
        answer: 'Hi there',
        blocks: [],
      }),
  };
};

/** The dots' wait passes, once they are up. */
const waited = async () => {
  await vi.waitFor(() => expect(clock.waits.size).toBe(1));

  const [[resolve, ms] = []] = clock.waits;

  clock.waits.clear();
  resolve?.();
  await new Promise((done) => {
    globalThis.setTimeout(done, 200);
  });

  return ms;
};

const dotsFor = (id: string) => ({ recipient: { id }, sender_action: 'typing_on' });

beforeEach(() => {
  clock.waits.clear();
  asked.jobs.length = 0;
});

describe('a customer waiting for the agent', () => {
  it.each(['facebook', 'instagram'] as const)(
    'sees the dots on %s until the answer is written',
    async (provider) => {
      const orgId = `org-typing-${provider}`;
      const { dots, asks, answers } = await withAgent(orgId, provider);

      await asks('psid-1', 'm_dots');
      await vi.waitFor(() => expect(dots()).toEqual([dotsFor('psid-1')]));

      expect(await waited()).toBeLessThan(20_000);
      expect(dots()).toEqual([dotsFor('psid-1'), dotsFor('psid-1')]);

      await answers(await conversationWith(orgId, 'psid-1'));
      await waited();
      expect(dots()).toHaveLength(2);
      expect(clock.waits.size).toBe(0);
    },
  );

  it('sees none once a person has the conversation, or for what the agent does not answer', async () => {
    const { owner, dots, asks } = await withAgent('org-typing-person', 'facebook');

    await asks('psid-1', 'm_tap', { quick_reply: { payload: 'SIZE_40' } });
    await asks('psid-1', 'm_first');
    await vi.waitFor(() => expect(dots()).toHaveLength(1));

    const id = await conversationWith('org-typing-person', 'psid-1');

    await owner.conversations.setOperator({ ids: [id], operator: 'person' });
    await waited();
    await asks('psid-1', 'm_second');
    expect(clock.waits.size).toBe(0);
    expect(dots()).toEqual([dotsFor('psid-1')]);
  });

  it('still gets the answer when Meta refuses the dots', async () => {
    const { owner, asks, answers } = await withAgent('org-typing-refused', 'facebook');

    fakeProviders((call) =>
      JSON.stringify(call.body).includes('typing_on')
        ? Response.json({ error: { message: 'Invalid parameter' } }, { status: 400 })
        : graphApi(call),
    );
    expect(await asks('psid-1', 'm_refused')).toBe(200);

    const id = await conversationWith('org-typing-refused', 'psid-1');

    expect(asked.submitted.filter((each) => each.conversation === id)).toHaveLength(1);
    expect(await answers(id)).toBe(204);
    expect(await owner.conversations.get({ id })).toMatchObject({
      operator: 'bot',
      content: 'Hi there',
    });
  });
});
