import { afterAll, beforeAll, describe, expect, it, vi } from 'vite-plus/test';
import { z } from 'zod';
import { config } from '#/config.ts';
import type * as FilesModule from '#/modules/files.ts';
import { createApp } from '#/server.ts';
import { clientAs } from '#/test/member.ts';
import { flushViews } from '../../views.ts';

// Core's storage: each upload becomes the next file id.
const stored = vi.hoisted(() => ({ count: 0 }));

vi.mock('#/modules/files.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof FilesModule>()),
  storeFile: async (_orgId: string, file: { name: string }) => {
    stored.count += 1;

    return { url: `/core/v1/files/file-${stored.count}/download`, name: file.name };
  },
  readFile: async () => {
    const body = new Blob(['png']);

    return { name: 'hello.png', contentType: 'image/png', size: body.size, body: body.stream() };
  },
}));

let base = '';
let server: ReturnType<ReturnType<typeof createApp>['listen']>;

beforeAll(async () => {
  await new Promise<void>((resolve) => {
    server = createApp().listen(0, () => resolve());
  });

  const address = server.address();

  if (!address || typeof address === 'string') throw new Error('not listening on a port');

  base = `http://127.0.0.1:${address.port}`;
});

afterAll(() => {
  server.close();
});

/** The embed's API address on this test server, for the key and code of the page `forms.embed` gives. */
const embedOf = async (client: ReturnType<typeof clientAs>, id: string) => {
  const { url } = await client.forms.embed({ id });
  const [, , key, code] = new URL(url).pathname.split('/');

  return `${base}/api/public/${key}/forms/${code}`;
};

const send = (url: string, answers: Record<string, unknown>) =>
  fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ answers }),
  });

/** Uploads a file to the form at `url`, as the embed does, and gives its receipt. */
const upload = async (url: string) => {
  const uploaded = await fetch(`${url}/files`, {
    method: 'POST',
    headers: { 'content-type': 'image/png', 'x-file-name': 'zip.png' },
    body: 'png',
  });

  expect(uploaded.status).toBe(201);

  return z.object({ receipt: z.string() }).parse(await uploaded.json()).receipt;
};

const Created = z.object({ submissionId: z.string(), customerId: z.string().nullable() });

const Refused = z.object({
  errors: z.array(z.object({ fieldId: z.string(), message: z.string() })),
});

describe('form submissions', () => {
  it('serves an active form by its key and code, and counts the view', async () => {
    const owner = clientAs('org-fs-a');
    const channel = await owner.channels.create({ name: 'Sales' });

    const form = await owner.forms.create({
      channelId: channel.id,
      name: 'Contact',
      title: 'Hi',
      calloutImage: { url: '/core/v1/files/img-1/download', name: 'hello.png' },
    });

    const field = await owner.forms.fields.add({ formId: form.id, type: 'text', label: 'Name' });
    const url = await embedOf(owner, form.id);

    const shown = await fetch(url);

    expect(shown.status).toBe(200);

    const body = z
      .object({
        form: z.record(z.string(), z.unknown()),
        fields: z.array(z.object({ id: z.string() })),
      })
      .parse(await shown.json());

    // Core serves files to members only, so the form's image comes through the form's address.
    expect(body.form).toMatchObject({
      title: 'Hi',
      calloutImage: { url: `${config.publicUrl}${new URL(url).pathname}/images/callout` },
      thankImage: null,
    });
    expect(body.form).not.toHaveProperty('viewCount');

    const callout = await fetch(`${url}/images/callout`);

    expect(callout.headers.get('content-type')).toBe('image/png');
    expect(await callout.text()).toBe('png');
    expect((await fetch(`${url}/images/thank`)).status).toBe(404);
    expect(body.fields.map((each) => each.id)).toEqual([field.id]);

    // Views are written in batches.
    await expect(owner.forms.get({ id: form.id })).resolves.toMatchObject({ viewCount: 0 });
    await flushViews();
    await expect(owner.forms.get({ id: form.id })).resolves.toMatchObject({ viewCount: 1 });

    expect((await fetch(url.replace(form.code, 'deadbeef'))).status).toBe(404);
    expect((await fetch(`${base}/api/public/forged/forms/${form.code}`)).status).toBe(404);

    await owner.forms.setStatus({ ids: [form.id], status: 'archived' });

    expect((await fetch(url)).status).toBe(404);
  });

  it('orders dates in show rules, so a field shows before a cutoff day', async () => {
    const owner = clientAs('org-fs-b');
    const channel = await owner.channels.create({ name: 'Delivery' });
    const form = await owner.forms.create({ channelId: channel.id, name: 'Shipping' });
    const day = await owner.forms.fields.add({ formId: form.id, type: 'date', label: 'Day' });

    const rush = await owner.forms.fields.add({
      formId: form.id,
      type: 'text',
      label: 'Rush note',
      logicAction: 'show',
      logics: [{ fieldId: day.id, operator: 'lessThan', value: '2026-12-01' }],
    });

    const url = await embedOf(owner, form.id);

    const answersOf = async (answers: Record<string, string>) => {
      const sent = await send(url, answers);
      const { submissionId } = Created.parse(await sent.json());

      return (await owner.forms.submissions.get({ id: submissionId })).answers;
    };

    await expect(
      answersOf({ [day.id]: '2026-11-20', [rush.id]: 'Before the holidays' }),
    ).resolves.toEqual({ [day.id]: '2026-11-20', [rush.id]: 'Before the holidays' });
    await expect(answersOf({ [day.id]: '2026-12-20', [rush.id]: 'Hidden' })).resolves.toEqual({
      [day.id]: '2026-12-20',
    });
  });

  it('checks answers, keeps the shown ones and lets members correct them', async () => {
    const owner = clientAs('org-fs-b');
    const channel = await owner.channels.create({ name: 'Sales' });
    const form = await owner.forms.create({ channelId: channel.id, name: 'Order' });

    const size = await owner.forms.fields.add({
      formId: form.id,
      type: 'radio',
      label: 'Size',
      options: ['S', 'M', 'L'],
      isRequired: true,
    });

    const code = await owner.forms.fields.add({
      formId: form.id,
      type: 'text',
      label: 'Coupon',
      validator: { type: 'custom', pattern: '^[A-Z]{4}$', message: 'Four capitals' },
    });

    const note = await owner.forms.fields.add({
      formId: form.id,
      type: 'text',
      label: 'Why large',
      logicAction: 'show',
      logics: [{ fieldId: size.id, operator: 'is', value: 'L' }],
    });

    const url = await embedOf(owner, form.id);

    const refused = await send(url, { [code.id]: 'nope' });

    expect(refused.status).toBe(422);
    expect(Refused.parse(await refused.json()).errors).toEqual([
      { fieldId: size.id, message: 'This field is required' },
      { fieldId: code.id, message: 'Four capitals' },
    ]);

    expect((await send(url, { [size.id]: 42 })).status).toBe(422);
    expect((await fetch(url, { method: 'POST' })).status).toBe(400);
    // Nothing sent yet, so no newest submission.
    await expect(owner.forms.get({ id: form.id })).resolves.toMatchObject({
      lastSubmittedAt: null,
      lastSubmittedBy: null,
    });

    const sentAfter = new Date();
    const created = await send(url, { [size.id]: 'M', [code.id]: 'SAVE', [note.id]: 'hidden' });

    expect(created.status).toBe(201);

    const { submissionId, customerId } = Created.parse(await created.json());

    expect(customerId).toBeNull();

    await expect(owner.forms.submissions.get({ id: submissionId })).resolves.toMatchObject({
      formId: form.id,
      answers: { [size.id]: 'M', [code.id]: 'SAVE' },
    });
    // The list shows when the newest one came, and from whom: an anonymous visitor here.
    const listed = (await owner.forms.list({})).forms.find((row) => row.id === form.id);

    expect(listed).toMatchObject({ submissionCount: 1, lastSubmittedBy: null });
    expect(listed?.lastSubmittedAt?.getTime()).toBeGreaterThanOrEqual(sentAfter.getTime() - 1000);

    const seats = await owner.forms.fields.add({ formId: form.id, type: 'number', label: 'Seats' });

    const edit = (value: string | number) =>
      owner.forms.submissions.update({ id: submissionId, fieldId: seats.id, value });

    await expect(edit('2.5')).resolves.toMatchObject({ answers: { [seats.id]: 2.5 } });
    await expect(edit('0')).resolves.toMatchObject({ answers: { [seats.id]: 0 } });
    await expect(edit('9'.repeat(310))).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    expect((await edit('')).answers).not.toHaveProperty(seats.id);

    await expect(
      owner.forms.submissions.update({ id: submissionId, fieldId: size.id, value: 'XL' }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await expect(
      owner.forms.submissions.update({ id: submissionId, fieldId: size.id, value: 'L' }),
    ).resolves.toMatchObject({ answers: { [size.id]: 'L' } });
    await expect(
      owner.forms.submissions.update({ id: submissionId, fieldId: code.id, value: null }),
    ).resolves.toMatchObject({ answers: { [size.id]: 'L' } });

    await expect(
      owner.forms.submissions.list({
        formId: form.id,
        filter: JSON.stringify({
          match: 'all',
          rules: [{ path: `subject.answer.${size.id}`, op: 'eq', value: 'l' }],
        }),
      }),
    ).resolves.toMatchObject({ submissions: [{ id: submissionId }], totalCount: 1 });
    await expect(
      owner.forms.submissions.list({ formId: form.id, search: 'zzz' }),
    ).resolves.toMatchObject({
      submissions: [],
      totalCount: 0,
    });

    // Removing a field keeps what was answered to it.
    await owner.forms.fields.remove({ ids: [size.id] });

    await expect(owner.forms.submissions.get({ id: submissionId })).resolves.toMatchObject({
      answers: { [size.id]: 'L' },
    });

    await owner.forms.submissions.remove({ ids: [submissionId] });

    await expect(owner.forms.submissions.list({ formId: form.id })).resolves.toMatchObject({
      totalCount: 0,
    });
  });

  it('takes a file answer only by the receipt its upload to the form gave', async () => {
    const owner = clientAs('org-fs-e');
    const channel = await owner.channels.create({ name: 'Claims' });

    const [form, other] = await Promise.all(
      ['Claim', 'Other'].map((name) => owner.forms.create({ channelId: channel.id, name })),
    );

    if (!form || !other) throw new Error('no forms');

    const photo = await owner.forms.fields.add({ formId: form.id, type: 'file', label: 'Photo' });

    await owner.forms.fields.add({ formId: other.id, type: 'file', label: 'Photo' });

    const url = await embedOf(owner, form.id);
    const receipt = await upload(url);
    const foreign = await upload(await embedOf(owner, other.id));

    // A file's address is no answer, and another form's receipt doesn't attach here.
    expect((await send(url, { [photo.id]: [{ url: '/core/v1/files/x/download' }] })).status).toBe(
      400,
    );
    expect((await send(url, { [photo.id]: [foreign] })).status).toBe(422);

    const created = await send(url, { [photo.id]: [receipt] });

    expect(created.status).toBe(201);

    const { submissionId } = Created.parse(await created.json());

    await expect(owner.forms.submissions.get({ id: submissionId })).resolves.toMatchObject({
      answers: { [photo.id]: [{ url: '/core/v1/files/file-1/download', name: 'zip.png' }] },
    });
  });

  it("hides another organisation's submissions", async () => {
    const owner = clientAs('org-fs-c');
    const channel = await owner.channels.create({ name: 'Sales' });
    const form = await owner.forms.create({ channelId: channel.id, name: 'Lead' });
    const field = await owner.forms.fields.add({ formId: form.id, type: 'text', label: 'Name' });
    const created = await send(await embedOf(owner, form.id), { [field.id]: 'Bat-Erdene' });
    const { submissionId } = Created.parse(await created.json());

    const stranger = clientAs('org-fs-d');

    await expect(stranger.forms.submissions.get({ id: submissionId })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(stranger.forms.submissions.remove({ ids: [submissionId] })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });
});
