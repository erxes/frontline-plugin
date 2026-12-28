import { createRouterClient } from '@orpc/server';
import { sql } from 'drizzle-orm';
import { describe, expect, it, onTestFinished, vi } from 'vite-plus/test';
import { JOBS } from '#/core.ts';
import { withOrg } from '#/db/client.ts';
import { router } from '#/router.ts';
import { clientAs, memberOf } from '#/test/member.ts';
import {
  channelFor,
  fakeProviders,
  fixture,
  runJob,
  runQueued,
  serve,
  telegramApi,
  webhookOf,
} from './fakes.ts';
import { mailbox, mailLogin } from './standIns.ts';

vi.mock('#/core.ts', async (importOriginal) =>
  (await import('./standIns.ts')).coreStandIn(await importOriginal()),
);

vi.mock('@erxes/plugin-sdk', async (importOriginal) =>
  (await import('./standIns.ts')).sdkStandIn(await importOriginal()),
);

vi.mock('imapflow', async () => ({ ImapFlow: (await import('./standIns.ts')).ImapFlow }));

vi.mock('nodemailer', async () => ({
  createTransport: (await import('./standIns.ts')).createTransport,
}));

const { deliver } = serve();

/** A mail to support@shop.mn from `from`, `headers` first. */
const mailOf = (id: string, from: string, subject: string, text: string, headers = '') =>
  `${headers}From: ${from}\r\nTo: support@shop.mn\r\nSubject: ${subject}\r\nMessage-ID: <${id}@example.mn>\r\n\r\n${text}`;

const answering = (id: string) => `In-Reply-To: ${id}\r\nReferences: ${id}\r\n`;

/** A channel that reads the mailbox support@shop.mn, whose mail opens tickets in its pipeline. */
const mailPipeline = async (orgId: string) => {
  mailbox.inbox.length = 0;
  mailbox.sent.length = 0;

  const owner = clientAs(orgId);
  const account = await owner.integrations.mail.connect(mailLogin);
  const integration = await channelFor(orgId, 'mail', account.id);
  const { channelId, id: mailIntegrationId } = integration;
  const { id } = await owner.pipelines.create({ channelId, name: 'Support' });
  const statuses = await owner.pipelines.statuses.list({ pipelineId: id });
  const mailStatusId = statuses.find((status) => status.name === 'Open')?.id ?? '';
  const settings = { id, mailIntegrationId, mailStatusId };

  await owner.pipelines.update(settings);

  /** Delivers the mails, and lists the pipeline's tickets, oldest first. */
  const arrive = async (...mails: string[]) => {
    mailbox.inbox.push(...mails);
    await runJob({ orgId, name: JOBS.mailSync.name, payload: {} });

    return ticketsNow();
  };

  const ticketsNow = async () =>
    (await owner.tickets.list({ pipelineId: id, sort: 'createdAt', ascending: true })).tickets;

  return { owner, integration, settings, arrive };
};

describe("a pipeline's mailbox", () => {
  it("opens a ticket for a new mail, and mails the team's answers in its thread", async () => {
    const orgId = 'org-mail-tickets';
    const user = `user-${orgId}`;
    const { owner, settings, arrive } = await mailPipeline(orgId);
    const first = mailOf('lamp-1', 'Saraa <saraa@example.mn>', 'Broken lamp', 'It arrived broken.');

    // The same mail again, as a server that loses track sends it, opens no second ticket.
    const [ticket, ...others] = await arrive(first, first);
    const ticketId = ticket?.id ?? '';

    expect(others).toEqual([]);
    expect(await owner.tickets.get({ id: ticketId })).toMatchObject({
      name: 'Broken lamp',
      description: 'It arrived broken.',
      statusId: settings.mailStatusId,
      customerId: 'customer-saraa@example.mn',
      createdBy: null,
      subscribedUserIds: [user],
    });

    await owner.tickets.update({ id: ticketId, assigneeId: user });
    expect(await owner.tickets.mailAddress({ ticketId })).toEqual({
      from: 'support@shop.mn',
      to: 'saraa@example.mn',
    });

    // erxes support on a visit mails the customer nothing.
    const support = { ...memberOf(orgId, undefined, 'visitor', 'owner'), support: true };

    await expect(
      createRouterClient(router, { context: { member: support } }).tickets.addComment({
        ticketId,
        body: 'Hello',
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    // A member's answer goes out in the thread, and is the only mail.
    const answer = await owner.tickets.addComment({ ticketId, body: 'A new one is on its way.' });

    expect(answer.deliveryStatus).toBe('queued');
    await runQueued();

    const [sent, ...more] = mailbox.sent.splice(0);

    expect(more).toEqual([]);
    expect(sent).toMatchObject({
      to: 'saraa@example.mn',
      subject: 'Re: Broken lamp',
      text: 'A new one is on its way.',
      inReplyTo: '<lamp-1@example.mn>',
    });

    // An answer from the inbox shows on the ticket once it left.
    const { conversationId } = await owner.tickets.get({ id: ticketId });

    await owner.conversations.messages.create({
      conversationId: conversationId ?? '',
      content: 'On Friday.',
    });
    await runQueued();
    expect(await owner.tickets.comments({ ticketId })).toMatchObject([
      { body: 'A new one is on its way.', createdBy: user, deliveryStatus: 'sent' },
      { body: 'On Friday.', createdBy: user, deliveryStatus: 'sent' },
    ]);
    expect((await owner.tickets.get({ id: ticketId })).firstRespondedAt).not.toBeNull();
  });

  it('puts the answers to a mail on its ticket, and tells who holds it', async () => {
    const orgId = 'org-mail-answers';
    const user = `user-${orgId}`;
    const { owner, settings, arrive } = await mailPipeline(orgId);
    const first = mailOf('lamp-1', 'Saraa <saraa@example.mn>', 'Broken lamp', 'It broke.');
    const [ticket] = await arrive(first);
    const ticketId = ticket?.id ?? '';

    await owner.tickets.update({ id: ticketId, assigneeId: user });

    const quote = '\r\n\r\nOn Mon, 28 Dec 2026, Shop <support@shop.mn>\r\nwrote:\r\n> A new one';

    expect(
      await arrive(
        mailOf(
          'lamp-2',
          'Saraa <saraa@example.mn>',
          'Re: Broken lamp',
          `Thank you!${quote}`,
          answering('<lamp-1@example.mn>'),
        ),
        // Someone copied in answers too.
        mailOf(
          'lamp-3',
          'Bat <bat@example.mn>',
          'Re: Broken lamp',
          'I will pick it up.',
          answering('<lamp-1@example.mn>'),
        ),
        // A client that sends no thread headers.
        mailOf('lamp-4', 'saraa@example.mn', 'RE: Broken lamp', 'Which day?'),
        // An out-of-office reply.
        mailOf(
          'lamp-5',
          'saraa@example.mn',
          'Away',
          'Back soon',
          'Auto-Submitted: auto-replied\r\n',
        ),
      ),
    ).toMatchObject([{ id: ticketId, statusId: settings.mailStatusId }]);

    expect(await owner.tickets.comments({ ticketId })).toMatchObject([
      { body: 'Thank you!', customerId: 'customer-saraa@example.mn', customerName: 'Saraa' },
      { body: 'I will pick it up.', customerId: 'customer-bat@example.mn' },
      { body: 'Which day?', customerId: 'customer-saraa@example.mn' },
    ]);

    const told = await withOrg(orgId, (tx) =>
      tx.execute(
        sql`select notify from core_events where org_id = ${orgId} and type = 'frontline.ticket.customer_replied'`,
      ),
    );

    expect(told.rows).toHaveLength(3);
    expect(told.rows[0]).toMatchObject({
      notify: { userIds: [user], title: 'The customer replied on Broken lamp' },
    });
  });

  it('opens another ticket once the first is archived, and for a group address', async () => {
    const { owner, settings, arrive } = await mailPipeline('org-mail-archived');
    const lamp = 'Saraa <saraa@example.mn>';
    const [first] = await arrive(mailOf('a-1', lamp, 'Lamp', 'Broken.'));

    await owner.tickets.update({ id: first?.id ?? '', state: 'archived' });

    const [second, listed, untitled] = await arrive(
      mailOf('a-2', lamp, 'Re: Lamp', 'Broken again.', answering('<a-1@example.mn>')),
      mailOf('a-3', 'bat@example.mn', 'Invoice', 'Paid?', 'List-Id: <help.shop.mn>\r\n'),
      'From: tuya@example.mn\r\nMessage-ID: <a-4@example.mn>\r\n\r\nHello',
    );

    expect([second?.name, listed?.name, untitled?.name]).toEqual([
      'Re: Lamp',
      'Invoice',
      'Mail without a subject',
    ]);

    // Turned off, mail stays in the inbox alone, and an answer stays on the ticket.
    await owner.pipelines.update({ id: settings.id, mailIntegrationId: null });
    expect(await arrive(mailOf('a-5', 'dorj@example.mn', 'Hi', 'Hi'))).toHaveLength(3);
    expect(await owner.tickets.mailAddress({ ticketId: second?.id ?? '' })).toBeNull();
    expect(
      await owner.tickets.addComment({ ticketId: second?.id ?? '', body: 'Hello' }),
    ).toMatchObject({ messageId: null, deliveryStatus: null });
  });

  it('mails the first word on a ticket no mail opened, with its files', async () => {
    fakeProviders(() => ({}));
    onTestFinished(() => void vi.restoreAllMocks());

    const { owner, settings, arrive } = await mailPipeline('org-mail-first');
    const file = { url: '/core/v1/files/file-guide/download', name: 'guide.txt' };

    const ticket = await owner.tickets.create({
      pipelineId: settings.id,
      name: 'Warranty',
      customerId: 'customer-saraa',
    });

    const unknown = await owner.tickets.create({ pipelineId: settings.id, name: 'Nobody' });
    const words = { body: 'Here is the guide.', attachments: [file] };

    await owner.tickets.addComment({ ...words, ticketId: ticket.id });
    await runQueued();

    const [sent] = mailbox.sent.splice(0);

    expect(sent).toMatchObject({
      to: 'saraa@example.mn',
      subject: 'Re: Warranty',
      attachments: [{ filename: 'guide.txt' }],
    });

    await arrive(
      mailOf(
        'w-1',
        'saraa@example.mn',
        'Re: Warranty',
        'Got it.',
        answering(sent?.messageId ?? ''),
      ),
    );
    expect(await owner.tickets.comments({ ticketId: ticket.id })).toMatchObject([
      { body: 'Here is the guide.', attachments: [file] },
      { body: 'Got it.' },
    ]);

    // Without an address, a comment is for the ticket alone, and takes no files.
    expect(await owner.tickets.mailAddress({ ticketId: unknown.id })).toMatchObject({ to: null });
    await expect(
      owner.tickets.addComment({ ...words, ticketId: unknown.id }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('is an active one of its channel, and feeds one pipeline', async () => {
    const orgId = 'org-mail-settings';
    const { owner, integration, settings } = await mailPipeline(orgId);
    const { channelId } = integration;
    const second = await owner.pipelines.create({ channelId, name: 'Sales' });
    const elsewhere = await owner.channels.create({ name: 'Elsewhere' });
    const other = await owner.pipelines.create({ channelId: elsewhere.id, name: 'Other' });
    const { mailIntegrationId, mailStatusId } = settings;

    await expect(
      owner.pipelines.update({ id: second.id, mailIntegrationId }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(owner.pipelines.update({ id: other.id, mailIntegrationId })).rejects.toMatchObject(
      { code: 'BAD_REQUEST' },
    );
    await expect(owner.pipelines.update({ id: second.id, mailStatusId })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });

    // The mailbox stays with its channel when the pipeline moves.
    expect(
      await owner.pipelines.update({ id: settings.id, channelId: elsewhere.id }),
    ).toMatchObject({ mailIntegrationId: null });
    await owner.pipelines.update({ id: second.id, mailIntegrationId });
  });
});

describe('messages arriving at once', () => {
  it('keeps two messages of a new chat in one conversation', async () => {
    const calls = fakeProviders(telegramApi);
    const owner = clientAs('org-arrive-a');
    const account = await owner.integrations.telegram.connect({ token: '777:good-token-abc' });
    const { path, signed } = webhookOf(calls);

    await channelFor('org-arrive-a', 'telegram', account.id);

    const first = fixture('telegram-update.json');

    const second = first
      .replace('918273001', '918273002')
      .replace('"message_id": 41', '"message_id": 44');

    expect(
      await Promise.all([deliver(path, first, signed), deliver(path, second, signed)]),
    ).toEqual([200, 200]);

    const { conversations } = await owner.conversations.list({});

    expect(conversations).toHaveLength(1);

    const { messages } = await owner.conversations.messages.list({
      conversationId: conversations[0]?.id ?? '',
    });

    expect(messages).toHaveLength(2);
  });
});
