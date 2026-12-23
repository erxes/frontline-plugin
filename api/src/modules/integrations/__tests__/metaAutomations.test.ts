import { describe, expect, it, vi } from 'vite-plus/test';
import { SEND_ACTIONS } from '#/core.ts';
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
});
