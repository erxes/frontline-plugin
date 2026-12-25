import { describe, expect, it, vi } from 'vite-plus/test';
import { SEND_ACTIONS } from '#/core.ts';
import { answeredBy } from '#/test/agents.ts';
import { messagingWith, said } from './metaMessaging.ts';
import { asked } from './standIns.ts';
import {
  conversationWith,
  fakeProviders,
  fixture,
  graphApi,
  lastPost,
  runQueued,
  serve,
  signedByMeta,
} from './fakes.ts';

vi.mock('#/core.ts', async (importOriginal) =>
  (await import('./standIns.ts')).coreStandIn(await importOriginal()),
);

vi.mock('@erxes/plugin-sdk', async (importOriginal) =>
  (await import('./standIns.ts')).sdkStandIn(await importOriginal()),
);

const { connectMeta: connected, deliver, act } = serve();

const messaging = messagingWith(deliver);

/** psid-1's tap on the button `title` at `timestamp`. */
const tap = (title: string, payload: string, timestamp: number) => ({
  ...said('psid-1', 'page-1', 'm_tap', {}),
  message: undefined,
  timestamp,
  postback: { title, payload },
});

describe('automation replies', () => {
  it('answers the conversation the trigger names once per step', async () => {
    const calls = fakeProviders(graphApi);
    const { owner } = await connected('org-meta-auto-a', 'facebook');
    const raw = fixture('meta-delivery.json');

    await deliver('/meta', raw, signedByMeta(raw));
    await runQueued();

    const conversationId = await conversationWith('org-meta-auto-a', 'psid-1');

    const step = {
      input: { message: 'Thanks, we got it' },
      context: { event: { payload: { conversationId } } },
    };

    const run = { orgId: 'org-meta-auto-a', run: 'run-1' };
    const first = await act(SEND_ACTIONS.facebook.type, step, run);

    expect(first).toMatchObject({ status: 200, body: { conversationId } });
    expect(await act(SEND_ACTIONS.facebook.type, step, run)).toEqual(first);
    expect(asked.jobs.length).toBe(1);

    await runQueued();

    expect(lastPost(calls)?.body).toMatchObject({ message: { text: 'Thanks, we got it' } });

    const { messages } = await owner.conversations.messages.list({ conversationId });

    expect(messages[0]).toMatchObject({
      content: 'Thanks, we got it',
      userId: 'user-org-meta-auto-a',
      deliveryStatus: 'sent',
    });

    // The customer of the subject has no Instagram conversation.
    expect(
      await act(
        SEND_ACTIONS.instagram.type,
        { input: { message: 'Hi' }, context: { subject: { id: 'customer-1' } } },
        { orgId: 'org-meta-auto-a', run: 'run-2' },
      ),
    ).toMatchObject({
      status: 422,
      body: { message: 'The customer has no instagram conversation to reply in' },
    });
  });

  it('keep the taps on their own buttons, while the page’s agent answers any other', async () => {
    fakeProviders(graphApi);
    const orgId = 'org-meta-auto-taps';
    const { owner, integration } = await connected(orgId, 'facebook');

    await answeredBy(owner, integration.id);
    await messaging('page', 'page-1', [tap('Courses', '{"btnId":"0.75"}', 1763180000500)]);

    const conversationId = await conversationWith(orgId, 'psid-1');

    const done = await act(
      SEND_ACTIONS.facebook.type,
      {
        input: {
          message: 'Choose a language',
          buttons: { English: 'LANG_EN' },
          cards: JSON.stringify([{ title: 'Rooms', buttons: { Prices: 'ROOM_PRICES' } }]),
          quickReplies: { Tours: 'TOURS' },
        },
        context: { event: { payload: { conversationId } } },
      },
      { orgId, run: 'run-taps' },
    );

    expect(done).toMatchObject({ status: 200 });
    await runQueued();

    await messaging('page', 'page-1', [
      tap('English', 'LANG_EN', 1763180001000),
      tap('Prices', 'ROOM_PRICES', 1763180002000),
      said('psid-1', 'page-1', 'm_tours', { text: 'Tours', quick_reply: { payload: 'TOURS' } }),
      tap('Contact', '{"btnId":"0.76"}', 1763180003000),
    ]);

    expect(
      asked.submitted
        .filter((each) => each.conversation === conversationId)
        .map(({ text }) => text),
    ).toEqual(['Courses', 'Contact']);
  });

  it('a tap gets a draft from a shadow agent, and a person outside the agent’s hours', async () => {
    fakeProviders(graphApi);
    const orgId = 'org-meta-auto-rollout';
    const { owner, integration } = await connected(orgId, 'facebook');

    await answeredBy(owner, integration.id);
    await owner.integrations.setAgent({ id: integration.id, mode: 'shadow' });
    await messaging('page', 'page-1', [tap('Courses', '{"btnId":"0.75"}', 1763180000500)]);

    const id = await conversationWith(orgId, 'psid-1');

    const agentGot = () =>
      asked.submitted.filter((each) => each.conversation === id).map(({ text }) => text);

    expect(agentGot()).toEqual(['Courses']);

    // Business hours never end, so the agent never works.
    await owner.integrations.setAgent({
      id: integration.id,
      mode: 'autopilot',
      schedule: {
        timeZone: 'UTC',
        days: [0, 1, 2, 3, 4, 5, 6],
        startHour: 0,
        endHour: 24,
        mode: 'after_hours',
      },
    });
    await messaging('page', 'page-1', [tap('Contact', '{"btnId":"0.76"}', 1763180001000)]);

    expect(agentGot()).toEqual(['Courses']);
    expect((await owner.conversations.get({ id })).operator).toBe('person');
  });
});
