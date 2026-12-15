import { sql } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vite-plus/test';
import { withOrg } from '#/db/client.ts';
import { logger } from '#/logger.ts';
import { channelFor, serve } from './fakes.ts';
import { commentsThrough, metaRefusal, NOT_SENT, privateReplies } from './metaComments.ts';

vi.mock('#/core.ts', async (importOriginal) =>
  (await import('./standIns.ts')).coreStandIn(await importOriginal()),
);

vi.mock('@erxes/plugin-sdk', async (importOriginal) =>
  (await import('./standIns.ts')).sdkStandIn(await importOriginal()),
);

const commented = commentsThrough(serve());

const heldFor = async (orgId: string) => {
  const { rows } = await withOrg(orgId, (tx) =>
    tx.execute(
      sql`select status, meta_code, meta_subcode, error from frontline_meta_private_replies`,
    ),
  );

  return rows;
};

const agedComments = (orgId: string, age: string) =>
  withOrg(orgId, (tx) =>
    tx.execute(sql`update frontline_messages set created_at = now() - ${age}::interval`),
  );

describe('a private reply that is not sent', () => {
  it('refuses a comment older than 7 days without asking Meta', async () => {
    const { calls, reply } = await commented('org-pr-old');

    await agedComments('org-pr-old', '7 days 1 minute');
    expect(await reply()).toEqual({
      ...NOT_SENT,
      code: 'window_expired',
      metaCode: null,
      error: null,
    });
    expect(privateReplies(calls)).toHaveLength(0);

    await agedComments('org-pr-old', '6 days 23 hours');
    expect(await reply()).toMatchObject({ sent: true });
  });

  it('refuses a comment left on another account without asking Meta', async () => {
    const { calls, owner, commentId } = await commented('org-pr-wrong');
    const { accounts } = await owner.integrations.accounts.list({ provider: 'instagram' });
    const other = accounts[0]?.id ?? '';

    await channelFor('org-pr-wrong', 'instagram', other);

    expect(
      await owner.integrations.meta.privateReply({
        accountId: other,
        commentId,
        message: 'Here is your code',
      }),
    ).toEqual({ ...NOT_SENT, code: 'wrong_account', metaCode: null, error: null });
    expect(privateReplies(calls)).toHaveLength(0);
  });

  it('leaves the comment answerable after a text longer than Meta takes', async () => {
    const { calls, reply } = await commented('org-pr-long', 'instagram');

    expect(await reply('Ө'.repeat(501))).toMatchObject({ sent: false, code: 'message_too_long' });
    expect(privateReplies(calls)).toHaveLength(0);
    expect(await reply('Ө'.repeat(500))).toMatchObject({ sent: true });
  });

  it.each([
    [10900, 'already_sent'],
    [10903, 'reply_not_allowed'],
    [551, 'unsupported_recipient'],
    [2018001, 'unsupported_recipient'],
    [100, 'meta_refused'],
  ])('says why when Meta refuses with %i: %s, and never asks again', async (metaCode, code) => {
    const orgId = `org-pr-code-${metaCode}`;

    const { calls, reply, owner, conversationId, commentId } = await commented(
      orgId,
      'facebook',
      () => metaRefusal(metaCode, 33),
    );

    const refusal = {
      ...NOT_SENT,
      code,
      metaCode,
      error: `Meta refused: Meta says ${metaCode}`,
    };

    expect(await reply('Here', 'key-1')).toEqual(refusal);
    expect(await reply('Here', 'key-2')).toEqual(refusal);
    const source = await owner.conversations.messages.list({ conversationId });
    expect(source.messages.find((item) => item.externalId === commentId)).toMatchObject({
      privateStatus: 'refused',
      privateRefusal: code,
      privateConversationId: null,
    });
    expect(privateReplies(calls)).toHaveLength(1);
    expect(await heldFor(orgId)).toEqual([
      {
        status: 'refused',
        meta_code: metaCode,
        meta_subcode: 33,
        error: `Meta refused: Meta says ${metaCode}`,
      },
    ]);
  });

  it('marks the account broken when Meta no longer takes its token', async () => {
    const { owner, account, reply } = await commented('org-pr-token', 'facebook', () =>
      metaRefusal(190, 463, 'Session has expired'),
    );

    expect(await reply()).toEqual({
      ...NOT_SENT,
      code: 'token_expired',
      metaCode: 190,
      error: 'Session has expired',
    });

    const { accounts } = await owner.integrations.accounts.list({ provider: 'facebook' });

    expect(accounts).toMatchObject([
      { id: account.id, status: 'broken', error: 'Session has expired' },
    ]);
  });

  it.each([
    [4, 'rate_limited'],
    [17, 'rate_limited'],
    [32, 'rate_limited'],
    [613, 'rate_limited'],
    [10, 'missing_permission'],
    [200, 'missing_permission'],
    [230, 'missing_permission'],
    [190, 'token_expired'],
  ])('is sent on a retry once Meta stops refusing with %i: %s', async (metaCode, code) => {
    const orgId = `org-pr-retry-${metaCode}`;
    let refusing = true;

    const { calls, owner, account, reply } = await commented(orgId, 'facebook', () =>
      refusing ? metaRefusal(metaCode) : { recipient_id: 'psid-7', message_id: 'm_late' },
    );

    const refusal = { sent: false, code, metaCode };

    expect(await reply('Here', 'key-1')).toMatchObject(refusal);
    expect(await reply('Here', 'key-1')).toMatchObject(refusal);

    refusing = false;

    const { accounts } = await owner.integrations.meta.connect({
      connectionId: 'fb-conn',
      pageIds: ['page-1'],
    });

    expect(accounts).toContainEqual(expect.objectContaining({ id: account.id, status: 'healthy' }));
    expect(await reply('Here', 'key-2')).toMatchObject({ sent: true, metaMessageId: 'm_late' });
    expect(await reply('Here', 'key-3')).toMatchObject({ sent: false, code: 'already_sent' });
    expect(privateReplies(calls)).toHaveLength(3);
    expect(await heldFor(orgId)).toEqual([
      { status: 'sent', meta_code: null, meta_subcode: null, error: null },
    ]);
  });

  it.each([
    [
      'times out',
      () => {
        throw new DOMException('timed out', 'TimeoutError');
      },
    ],
    ['answers 503', () => Response.json({ error: { message: 'Try later' } }, { status: 503 })],
    ['gives the message no id', () => ({ recipient_id: 'psid-7' })],
    ['gives the message a blank id', () => ({ message_id: ' ', recipient_id: 'psid-7' })],
  ])('is uncertain, and never sent again, when Meta %s', async (how, answer) => {
    const orgId = `org-pr-unknown-${how.replaceAll(' ', '-')}`;
    let asks = 0;

    const { reply } = await commented(orgId, 'facebook', () => {
      asks += 1;

      return answer();
    });

    const uncertain = { ...NOT_SENT, code: 'uncertain', metaCode: null };

    expect(await reply('Here', 'key-1')).toMatchObject(uncertain);
    expect(await reply('Here', 'key-1')).toMatchObject(uncertain);
    expect(asks).toBe(1);
    expect(await heldFor(orgId)).toMatchObject([{ status: 'unknown' }]);
  });

  it('logs what happened without the token or what was said', async () => {
    const info = vi.spyOn(logger, 'info');
    const { reply, account, commentId } = await commented('org-pr-log');

    await reply('My secret code 1234', 'key-log');

    const logged = info.mock.calls.find(([, message]) => message === 'private reply');

    expect(logged?.[0]).toMatchObject({
      orgId: 'org-pr-log',
      accountId: account.id,
      provider: 'facebook',
      commentId,
      outcome: 'sent',
      metaMessageId: 'm_private',
      idempotencyKey: 'key-log',
    });
    expect(JSON.stringify(logged)).not.toMatch(/page-token|secret code|Here is your/);
  });
});
