import { sql } from 'drizzle-orm';
import { describe, expect, it, onTestFinished, vi } from 'vite-plus/test';
import { JOBS, SEND_ATTEMPTS } from '#/core.ts';
import { withOrg } from '#/db/client.ts';
import { clientAs } from '#/test/member.ts';
import { channelFor, fakeProviders, fixture, runJob, runQueued } from './fakes.ts';
import { asked, mailbox } from './standIns.ts';

vi.mock('#/core.ts', async (importOriginal) =>
  (await import('./standIns.ts')).coreStandIn(await importOriginal()),
);

vi.mock('@erxes/plugin-sdk', async (importOriginal) =>
  (await import('./standIns.ts')).sdkStandIn(await importOriginal()),
);

vi.mock('imapflow', async () => ({ ImapFlow: (await import('./standIns.ts')).ImapFlow }));

vi.mock('nodemailer', () => ({
  createTransport: () => ({
    verify: async () => {
      if (mailbox.smtpDown) throw new Error('SMTP refused login');

      return true;
    },
    sendMail: async (mail: (typeof mailbox.sent)[number]) => {
      mailbox.sent.push(mail);

      return { messageId: mail.messageId ?? `<reply-${mailbox.sent.length}@shop.mn>` };
    },
  }),
}));

// A public address, which the fakes above answer without DNS.
const server = { host: '93.184.215.14', port: 993, secure: true, user: 'support@shop.mn' };

const login = {
  address: 'support@shop.mn',
  name: 'Shop support',
  imap: { ...server, password: 'imap-secret' },
  smtp: { ...server, port: 465, password: 'smtp-secret' },
};

/** A channel of `orgId` reading the mailbox support@shop.mn: its mail integration. */
const mailChannel = async (orgId: string) => {
  const account = await clientAs(orgId).integrations.mail.connect(login);

  return channelFor(orgId, 'mail', account.id);
};

const sync = (orgId: string) => runJob({ orgId, name: JOBS.mailSync.name, payload: {} });

const replyTo = (root: string) =>
  `From: Saraa <saraa@example.mn>\r\nTo: support@shop.mn\r\nSubject: Re: Your refund\r\nMessage-ID: <saraa-2@example.mn>\r\nIn-Reply-To: ${root}\r\nReferences: ${root}\r\n\r\nThank you, it arrived.`;

describe('mail', () => {
  it('writes a new mail that opens a conversation the reply joins, and starts automations', async () => {
    mailbox.inbox.length = 0;

    const owner = clientAs('org-mail-a');
    const integration = await mailChannel('org-mail-a');

    const { conversationId } = await owner.integrations.mail.compose({
      integrationId: integration.id,
      to: 'Saraa@Example.mn',
      subject: 'Your refund',
      content: 'We sent the refund today.',
    });

    await runQueued();

    const [sent] = mailbox.sent.splice(0);

    expect(sent).toMatchObject({ to: 'saraa@example.mn', subject: 'Your refund' });
    expect(sent?.messageId).toMatch(/^<[\w-]+@shop\.mn>$/);

    mailbox.inbox.push(replyTo(sent?.messageId ?? ''));
    await sync('org-mail-a');

    expect((await owner.conversations.list({})).conversations).toMatchObject([
      { id: conversationId, messageCount: 2, customerId: 'customer-saraa@example.mn' },
    ]);

    const { messages } = await owner.conversations.messages.list({ conversationId });

    expect(messages).toMatchObject([
      {
        content: 'Thank you, it arrived.',
        deliveryStatus: null,
        mailSubject: 'Re: Your refund',
        mailFrom: 'saraa@example.mn',
        mailTo: ['support@shop.mn'],
      },
      {
        content: 'We sent the refund today.',
        deliveryStatus: 'sent',
        mailSubject: 'Your refund',
        mailFrom: 'support@shop.mn',
        mailTo: ['saraa@example.mn'],
      },
    ]);

    const firstId = messages[0]?.id ?? '';

    await owner.conversations.messages.create({
      conversationId,
      content: 'Glad to hear it.',
      replyToId: firstId,
      mailCc: ['team@shop.mn'],
      mailBcc: ['audit@shop.mn'],
      mailSubject: 'Re: Your refund (closed)',
    });
    await runQueued();

    const fwd = {
      to: ['finance@shop.mn'],
      cc: ['ops@shop.mn'],
      subject: 'Fwd: Your refund',
      content: 'FYI refund confirmed.',
    };

    await owner.integrations.mail.forward({ ...fwd, messageId: firstId });
    await runQueued();
    expect(mailbox.sent.splice(0)).toMatchObject([
      {
        to: 'saraa@example.mn',
        cc: ['team@shop.mn'],
        bcc: ['audit@shop.mn'],
        subject: 'Re: Your refund (closed)',
        inReplyTo: '<saraa-2@example.mn>',
      },
      { to: fwd.to[0], cc: fwd.cc, subject: fwd.subject, text: fwd.content },
    ]);

    const note = await owner.conversations.messages.create({
      conversationId,
      content: 'Note',
      internal: true,
    });

    await expect(
      owner.integrations.mail.forward({ ...fwd, messageId: note.id }),
    ).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });

    await owner.conversations.messages.react({ id: firstId, emoji: '👍' });
    expect(mailbox.sent.splice(0)).toMatchObject([
      {
        to: 'saraa@example.mn',
        subject: 'Re: Your refund',
        inReplyTo: '<saraa-2@example.mn>',
        text: '👍',
        headers: { 'content-disposition': 'reaction' },
      },
    ]);

    const events = await withOrg('org-mail-a', (tx) =>
      tx.execute(
        sql`select type, entity_id, summary from core_events where type = 'frontline.mail.received'`,
      ),
    );

    expect(events.rows).toEqual([
      { type: 'frontline.mail.received', entity_id: conversationId, summary: null },
    ]);
  });

  it('keeps an SMTP failure during an IMAP pull and repairs before the next retry', async () => {
    const orgId = 'org-mail-repair';
    const owner = clientAs(orgId);
    mailbox.inbox.length = 0;
    await mailChannel(orgId);

    const check = () => runJob({ orgId, name: JOBS.check.name, payload: {} });
    const account = async () => (await owner.integrations.accounts.list({})).accounts[0];
    const search = vi.spyOn(mailbox, 'duringSearch').mockImplementationOnce(check);
    onTestFinished(() => {
      mailbox.smtpDown = false;
      search.mockRestore();
    });

    mailbox.smtpDown = true;
    await sync(orgId);
    const broken = await account();
    expect(broken).toMatchObject({ status: 'broken', syncState: { failedRuns: 1, lastUid: 0 } });
    expect(broken?.syncState.retryAt).toBeGreaterThan(Date.now());
    mailbox.smtpDown = false;
    await check();
    expect(await account()).toEqual(broken);

    mailbox.inbox.push(replyTo('<repair@example.mn>'));
    const repaired = await owner.integrations.accounts.repair({ id: broken?.id ?? '' });
    expect(repaired.status).toBe('healthy');
    expect(repaired.syncState).toEqual({ uidValidity: '1', lastUid: 1 });
    expect((await owner.conversations.list({})).totalCount).toBe(1);
  });

  it('reads 50 mails a run and goes on from the last one it kept', async () => {
    mailbox.inbox.length = 0;

    const owner = clientAs('org-mail-c');

    await mailChannel('org-mail-c');

    for (let n = 1; n <= 51; n += 1)
      mailbox.inbox.push(
        `From: Bat <bat@example.mn>\r\nTo: support@shop.mn\r\nSubject: Order\r\nMessage-ID: <bat-${n}@example.mn>\r\nReferences: <bat-1@example.mn>\r\n\r\nMail ${n}`,
      );

    const counted = async () =>
      (await owner.conversations.list({})).conversations.map(({ messageCount }) => messageCount);

    for (const expected of [50, 51, 51]) {
      await sync('org-mail-c');
      expect(await counted()).toEqual([expected]);
    }
  });

  it('stops mailing an address that bounced until a member lets it through', async () => {
    mailbox.inbox.length = 0;

    const owner = clientAs('org-mail-b');
    const integration = await mailChannel('org-mail-b');
    const mail = { integrationId: integration.id, subject: 'Order', content: 'Shipped.' };

    const { conversationId } = await owner.integrations.mail.compose({
      ...mail,
      to: 'gone@example.mn',
    });

    await runQueued();

    const [delivered] = mailbox.sent.splice(0);

    const sentId = delivered?.messageId ?? '';

    expect(delivered?.to).toBe('gone@example.mn');
    expect(sentId).toMatch(/^<.+@shop\.mn>$/);
    // A relay such as SES rewrites the Message-ID, so a header keeps it.
    expect(delivered?.headers).toEqual({ 'X-Frontline-Message-ID': sentId });

    // A reply queued before the report arrives.
    const { id: messageId } = await owner.conversations.messages.create({
      conversationId,
      content: 'Did it arrive?',
    });

    const [queued] = asked.jobs;
    const bounce = fixture('mail-bounce.eml');

    mailbox.inbox.push(
      bounce,
      bounce
        .replace('<sent-5@shop.mn>', sentId)
        .replaceAll(/gone@example\.mn/gi, 'saraa@example.mn'),
    );
    await sync('org-mail-b');
    expect((await owner.integrations.mail.suppressions.list({})).suppressions).toEqual([]);
    mailbox.inbox.push(bounce.replace('<sent-5@shop.mn>', sentId));
    await sync('org-mail-b');

    await expect(runQueued(SEND_ATTEMPTS)).rejects.toThrow(/bounced/);
    expect(queued).toMatchObject({ payload: { messageId } });
    expect(mailbox.sent).toEqual([]);

    const { suppressions } = await owner.integrations.mail.suppressions.list({});

    expect(suppressions).toMatchObject([{ address: 'gone@example.mn', reason: 'bounce' }]);
    expect(
      (await clientAs('org-mail-a').integrations.mail.suppressions.list({})).suppressions,
    ).toEqual([]);
    await expect(
      owner.integrations.mail.compose({ ...mail, to: 'Gone@example.mn' }),
    ).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
    await expect(owner.integrations.mail.recipients({ search: 'saraa' })).resolves.toEqual([
      {
        customerId: 'customer-saraa',
        firstName: 'Saraa',
        lastName: null,
        email: 'saraa@example.mn',
      },
    ]);
    await owner.integrations.mail.suppressions.remove({ ids: suppressions.map(({ id }) => id) });

    // A failed mail is sent again on request.
    const { messages: thread } = await owner.conversations.messages.list({ conversationId });

    const { retry } = owner.conversations.messages;

    expect(thread.find((m) => m.id === messageId)?.deliveryStatus).toBe('failed');
    await expect(retry({ id: messageId })).resolves.toMatchObject({ deliveryStatus: 'queued' });
    await expect(retry({ id: messageId })).rejects.toMatchObject({ code: 'CONFLICT' });
    await runQueued();
    expect(mailbox.sent.splice(0)).toMatchObject([
      { to: 'gone@example.mn', subject: 'Re: Order', text: 'Did it arrive?' },
    ]);
  });

  it('skips a mail the inbox cannot store, keeps files, and shows a mailbox that keeps failing', async () => {
    mailbox.inbox.length = 0;
    // Core's storage takes the mail's file.
    fakeProviders(() => ({}));
    onTestFinished(() => void vi.restoreAllMocks());

    const owner = clientAs('org-mail-d');

    await mailChannel('org-mail-d');

    // Postgres refuses text with a NUL byte, every time.
    mailbox.inbox.push(
      'From: bat@example.mn\r\nMessage-ID: <bat-nul@example.mn>\r\n\r\nHalf\u0000a',
    );
    // HTML beside a file, with no plain text part.
    mailbox.inbox.push(
      `From: Saraa <saraa@example.mn>\r\nTo: support@shop.mn\r\nSubject: Receipt\r\nMessage-ID: <saraa-receipt@example.mn>\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary="b1"\r\n\r\n--b1\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<p>My <b>receipt</b> is attached.</p>\r\n--b1\r\nContent-Type: application/pdf; name="receipt.pdf"\r\nContent-Disposition: attachment; filename="receipt.pdf"\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from('%PDF').toString('base64')}\r\n--b1--`,
    );

    await sync('org-mail-d');

    const { conversations } = await owner.conversations.list({});

    const [received] = (
      await owner.conversations.messages.list({ conversationId: conversations[0]?.id ?? '' })
    ).messages;

    expect(received?.content).toBe('My receipt is attached.');
    expect(received?.attachments).toEqual([
      {
        url: '/core/v1/files/file-receipt-pdf/download',
        name: 'receipt.pdf',
        type: 'application/pdf',
        size: 4,
      },
    ]);

    // The sync moved past both: the next run finds nothing new.
    await sync('org-mail-d');
    expect((await owner.conversations.list({})).conversations).toMatchObject([{ messageCount: 1 }]);

    const health = async () =>
      (await owner.integrations.accounts.list({ provider: 'mail' })).accounts;

    mailbox.down = true;
    await sync('org-mail-d');
    expect(await health()).toMatchObject([
      {
        status: 'broken',
        error: 'Check IMAP and SMTP settings, then reconnect the mailbox and verify delivery.',
        syncState: { failedRuns: 1, lastUid: 2 },
      },
    ]);
    expect(asked.notifications.at(-1)).toMatchObject({ title: 'An integration stopped working' });

    mailbox.down = false;
    await sync('org-mail-d');
    expect(await health()).toMatchObject([{ status: 'broken', syncState: { failedRuns: 1 } }]);
    vi.setSystemTime(Date.now() + 121_000);
    onTestFinished(() => void vi.useRealTimers());
    await sync('org-mail-d');
    expect(await health()).toMatchObject([{ status: 'healthy', error: null }]);

    mailbox.inbox.push(
      'From: bat@example.mn\r\nMessage-ID: <after-repair@example.mn>\r\n\r\nReceived after repair',
    );

    const connected = await owner.integrations.mail.connect(login);

    expect(connected.syncState).toMatchObject({ lastUid: 2 });
    await sync('org-mail-d');
    await sync('org-mail-d');
    expect((await owner.conversations.list({})).totalCount).toBe(2);
    expect(await health()).toMatchObject([{ status: 'healthy', syncState: { lastUid: 3 } }]);
  });
});
