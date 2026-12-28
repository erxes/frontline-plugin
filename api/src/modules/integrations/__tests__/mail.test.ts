import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vite-plus/test';
import { JOBS } from '#/core.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { clientAs } from '#/test/member.ts';
import { readMail } from '../providers/mail.ts';
import { channelFor, runJob, runQueued, serve } from './fakes.ts';
import { mailbox } from './standIns.ts';

vi.mock('#/core.ts', async (importOriginal) =>
  (await import('./standIns.ts')).coreStandIn(await importOriginal()),
);

vi.mock('@erxes/plugin-sdk', async (importOriginal) =>
  (await import('./standIns.ts')).sdkStandIn(await importOriginal()),
);

vi.mock('imapflow', async () => ({ ImapFlow: (await import('./standIns.ts')).ImapFlow }));

vi.mock('nodemailer', () => ({
  createTransport: () => ({
    verify: async () => true,
    sendMail: async (mail: (typeof mailbox.sent)[number]) => {
      mailbox.sent.push(mail);

      return { messageId: mail.messageId };
    },
  }),
}));

const { act } = serve();

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url));

describe('mail', () => {
  it('reads a reply into the part of its thread that is its sender', async () => {
    const read = await readMail(fixture('mail-reply.eml'), 'support@shop.mn');

    expect(read).toMatchObject({
      message: {
        threadId: 'saraa@example.mn <first-1@example.mn>',
        messageId: '<reply-2@example.mn>',
        author: { externalId: 'saraa@example.mn', name: 'Saraa' },
        providerData: { subject: 'Re: Refund for order 1042', root: '<first-1@example.mn>' },
        attachments: [],
      },
    });
    expect(read && 'message' in read ? read.message.text : '').toMatch(
      /^Thanks, the refund arrived\./,
    );
    // A person wrote it, so an AI agent may answer it.
    expect(read).toMatchObject({ message: { forAgent: true } });
  });

  it('gives an AI agent no auto-reply, mailing list or bulk mail', async () => {
    const reply = fixture('mail-reply.eml').toString();

    for (const header of [
      'Auto-Submitted: auto-replied',
      'Precedence: bulk',
      'List-Id: <news.example.mn>',
      'X-Autoreply: yes',
    ])
      await expect(
        readMail(reply.replace('MIME-Version', `${header}\r\nMIME-Version`), 'support@shop.mn'),
      ).resolves.toMatchObject({ message: { forAgent: false } });

    await expect(
      readMail(
        reply.replace('MIME-Version', 'Auto-Submitted: no\r\nMIME-Version'),
        'support@shop.mn',
      ),
    ).resolves.toMatchObject({ message: { forAgent: true } });
  });

  it('skips what the mailbox sent itself', async () => {
    await expect(readMail(fixture('mail-sent.eml'), 'Support@Shop.mn')).resolves.toBeNull();
  });

  it('skips a message without a sender', async () => {
    await expect(
      readMail('Message-ID: <x@y>\r\nSubject: no sender\r\n\r\nbody', 'support@shop.mn'),
    ).resolves.toBeNull();
  });

  it('reads a delivery report as the recipients it gave up on for good', async () => {
    await expect(readMail(fixture('mail-bounce.eml'), 'support@shop.mn')).resolves.toEqual({
      suppressed: [
        {
          address: 'gone@example.mn',
          reason: 'bounce',
          detail: 'smtp; 550 5.1.1 <gone@example.mn>: Recipient address rejected: User unknown',
          // The copy it returns names the mail it is about.
          about: '<sent-5@shop.mn>',
        },
      ],
    });
  });

  it('reads the id frontline sent from an inline copy whose Message-ID a relay replaced', async () => {
    // A long domain folds the header onto a second line.
    const relayed = fixture('mail-bounce.eml')
      .toString()
      .replace(
        'Content-Type: message/rfc822\n',
        'Content-Type: message/rfc822\nContent-Disposition: inline\n',
      )
      .replace(
        'Message-ID: <sent-5@shop.mn>',
        'Message-ID: <0100abc@email.amazonses.com>\nX-Frontline-Message-ID:\n <sent-5@shop.mn>',
      );

    await expect(readMail(relayed, 'support@shop.mn')).resolves.toMatchObject({
      suppressed: [{ address: 'gone@example.mn', about: '<sent-5@shop.mn>' }],
    });
  });

  it("suggests a known service's servers for its own addresses", async () => {
    await expect(
      clientAs('org-mail-servers').integrations.mail.servers({ address: 'Saraa@Gmail.com' }),
    ).resolves.toEqual({
      service: 'google',
      imap: { host: 'imap.gmail.com', port: 993 },
      smtp: { host: 'smtp.gmail.com', port: 465 },
    });
  });

  it("suggests the domain's own servers when nothing tells where it is hosted", async () => {
    await expect(
      clientAs('org-mail-servers').integrations.mail.servers({ address: 'help@shop.invalid' }),
    ).resolves.toEqual({
      service: null,
      imap: { host: 'imap.shop.invalid', port: 993 },
      smtp: { host: 'smtp.shop.invalid', port: 465 },
    });
  });

  it("refuses a mailbox on the API's own network, loopback or the metadata service", async () => {
    const server = { host: 'mail.shop.mn', port: 993, secure: true, user: 'support@shop.mn' };

    for (const host of ['10.0.0.5', '::1', '169.254.169.254'])
      await expect(
        clientAs('org-mail-servers').integrations.mail.connect({
          address: 'support@shop.mn',
          name: 'Shop support',
          imap: { ...server, host, password: 'imap-secret' },
          smtp: { ...server, port: 465, password: 'smtp-secret' },
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('suggests servers only to members who connect accounts', async () => {
    await expect(
      clientAs('org-mail-servers', [PERMISSIONS.integrationView]).integrations.mail.servers({
        address: 'help@gmail.com',
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('reads a spam report as the recipient who sent it', async () => {
    await expect(readMail(fixture('mail-complaint.eml'), 'support@shop.mn')).resolves.toEqual({
      suppressed: [
        {
          address: 'annoyed@example.mn',
          reason: 'complaint',
          detail: 'abuse',
          about: '<offer-9@shop.mn>',
        },
      ],
    });
  });
});

/** A mailbox of `orgId` with Saraa's mail in it, and the step that drafts a reply to that mail. */
const mailToAnswer = async (orgId: string) => {
  const server = { host: '93.184.215.14', port: 993, secure: true, user: 'support@shop.mn' };
  const owner = clientAs(orgId);

  // Connecting skips the mails already there.
  mailbox.inbox.length = 0;

  const account = await owner.integrations.mail.connect({
    address: 'support@shop.mn',
    name: 'Shop support',
    imap: { ...server, password: 'imap-secret' },
    smtp: { ...server, port: 465, password: 'smtp-secret' },
  });

  await channelFor(orgId, 'mail', account.id);
  mailbox.sent.length = 0;
  mailbox.inbox.push(
    'From: Saraa <saraa@example.mn>\r\nTo: support@shop.mn\r\nCc: boss@example.mn\r\nSubject: Late order\r\nMessage-ID: <late-1@example.mn>\r\n\r\nWhere is it?',
  );
  await runJob({ orgId, name: JOBS.mailSync.name, payload: {} });

  const conversationId = (await owner.conversations.list({})).conversations[0]?.id ?? '';
  const mail = (await owner.conversations.messages.list({ conversationId })).messages[0];

  const draft = (input: Record<string, unknown>, run = 'run-1') =>
    act(
      'frontline.mail.draft',
      { input, context: { event: { payload: { conversationId, messageId: mail?.id } } } },
      { orgId, run },
    );

  return { owner, conversationId, mailId: mail?.id ?? '', draft };
};

describe('a reply an automation drafts', () => {
  it('waits for a member, who edits it and sends it once as their own', async () => {
    const { owner, conversationId, draft } = await mailToAnswer('org-draft-a');
    const drafts = () => owner.conversations.mailDrafts.list({ conversationId });
    const first = await draft({ content: 'It ships today.', shouldResolve: true });

    expect(first).toMatchObject({
      status: 200,
      body: { subject: 'Re: Late order', conversationId },
    });

    // The mail keeps its first draft, whether core retries the step or another run drafts one.
    expect(await draft({ content: 'It ships today.', shouldResolve: true })).toEqual(first);
    expect(await draft({ content: 'Something else.' }, 'run-2')).toEqual(first);

    const [waiting] = await drafts();

    expect(waiting).toMatchObject({ content: 'It ships today.', to: 'saraa@example.mn' });
    await runQueued();
    expect(mailbox.sent).toEqual([]);

    const id = waiting?.id ?? '';
    const edit = { id, subject: 'Re: Late order (sent)', content: 'It ships tomorrow.' };

    await expect(
      clientAs('org-draft-other').conversations.mailDrafts.update(edit),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await owner.conversations.mailDrafts.update(edit);
    await owner.conversations.mailDrafts.send({ id });
    await expect(owner.conversations.mailDrafts.send({ id })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await runQueued();

    expect(mailbox.sent).toMatchObject([
      {
        to: 'saraa@example.mn',
        cc: ['boss@example.mn'],
        subject: 'Re: Late order (sent)',
        text: 'It ships tomorrow.',
        inReplyTo: '<late-1@example.mn>',
      },
    ]);

    // Core retrying the step after it was sent drafts nothing.
    expect(await draft({ content: 'It ships today.' })).toMatchObject({ status: 200 });
    expect(await drafts()).toEqual([]);
    expect(await owner.conversations.get({ id: conversationId })).toMatchObject({
      status: 'resolved',
    });
    expect((await owner.conversations.messages.list({ conversationId })).messages[0]).toMatchObject(
      { content: 'It ships tomorrow.', userId: 'user-org-draft-a' },
    );
  });

  it('retires once a member answers the mail, and not for a note', async () => {
    const { owner, conversationId, mailId, draft } = await mailToAnswer('org-draft-c');
    const drafts = () => owner.conversations.mailDrafts.list({ conversationId });

    await draft({ content: 'It ships today.' });

    const id = (await drafts())[0]?.id ?? '';

    await owner.conversations.messages.create({ conversationId, content: 'Hm', internal: true });
    expect(await drafts()).toHaveLength(1);

    await owner.conversations.messages.create({
      conversationId,
      content: 'It came back to us.',
      replyToId: mailId,
    });
    expect(await drafts()).toEqual([]);
    await expect(owner.conversations.mailDrafts.send({ id })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    // Nor does a step that ran late draft one to a mail that is answered.
    await draft({ content: 'It ships today.' }, 'run-late');
    expect(await drafts()).toEqual([]);
    await runQueued();
    expect(mailbox.sent).toMatchObject([{ text: 'It came back to us.' }]);
  });

  it('goes unsent when a member deletes it, and needs a message', async () => {
    const { owner, conversationId, draft } = await mailToAnswer('org-draft-b');

    expect(await draft({ content: ' ' })).toMatchObject({ status: 400 });
    expect(await draft({ content: 'Hello', subject: 'Your order' })).toMatchObject({
      body: { subject: 'Your order' },
    });

    const [waiting] = await owner.conversations.mailDrafts.list({ conversationId });

    await owner.conversations.mailDrafts.remove({ id: waiting?.id ?? '' });
    expect(await owner.conversations.mailDrafts.list({ conversationId })).toEqual([]);
    await runQueued();
    expect(mailbox.sent).toEqual([]);
    expect(await owner.conversations.get({ id: conversationId })).toMatchObject({ status: 'new' });
  });
});
