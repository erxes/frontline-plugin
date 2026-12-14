import type { APIRequestContext } from '@playwright/test';
import { z } from 'zod';
import {
  type coreClient,
  expect,
  filterBy,
  Id,
  pluginApi,
  recordPanel,
  recordPath,
  test,
  unique,
} from './fixtures.ts';

/** `Citizen-pass-1` as old erxes hashed it, so the spec's customer signs in without a code. */
const PASSWORD = 'Citizen-pass-1';
const PASSWORD_HASH = '$2b$04$1j5JL4JkptHhr61bXii5Y.hyZPSbLdr.e4JXdoRbBNc/vQ8kc5Vii';

const Token = z.object({ accessToken: z.string() });
const Receipt = z.object({ receipt: z.string() });

const Mine = z.object({
  tickets: z.array(
    z.object({
      name: z.string(),
      isPublic: z.boolean(),
      attachments: z.array(z.object({ url: z.string() })),
    }),
  ),
});

const Found = z.object({ tickets: z.array(z.object({ id: z.string(), number: z.string() })) });

const Comments = z.object({
  comments: z.array(
    z.object({ body: z.string(), byTeam: z.boolean(), name: z.string().nullable() }),
  ),
});

/** A portal with one customer, who signs in with a password as the portal's app has them do. */
const portalWithCustomer = async (
  api: ReturnType<typeof coreClient>,
  request: APIRequestContext,
) => {
  const name = `City app ${unique()}`;
  const email = `citizen-${unique()}@e2e.test`;
  const { id } = await api.portals.create({ name, passwordSignIn: true });
  const { secret } = await api.portals.createKey({ id, name: 'App', kind: 'publishable' });
  const customer = await api.customers.create({ firstName: 'Ann', lastName: unique() });

  await api.customerAccounts.import({
    customerId: customer.id,
    portalId: id,
    createdAt: new Date().toISOString(),
    passwordHash: PASSWORD_HASH,
    logins: [{ kind: 'email', value: email }],
  });

  /** Signs the customer in, and calls the plugin's portal API as the portal's app does. */
  const signIn = async (apiUrl: string) => {
    const traded = await request.post('/core/v1/portal-auth/token', { data: { key: secret } });

    expect(traded.status(), await traded.text()).toBe(200);

    const portalToken = { 'x-portal-token': Token.parse(await traded.json()).accessToken };

    const signed = await request.post('/core/v1/portal/auth/sign-in/password', {
      headers: portalToken,
      data: { kind: 'email', value: email, password: PASSWORD },
    });

    expect(signed.status(), await signed.text()).toBe(200);

    const headers = {
      ...portalToken,
      authorization: `Bearer ${Token.parse(await signed.json()).accessToken}`,
    };

    const base = apiUrl.replace(/\/api$/, '/portal/v1');

    return {
      upload: async (file: string, photo: Buffer) => {
        const response = await request.post(`${base}/me/files`, {
          headers: { ...headers, 'content-type': 'image/png', 'x-file-name': file },
          data: photo,
        });

        return Receipt.parse(await response.json()).receipt;
      },
      file: (ticket: Record<string, unknown>) =>
        request.post(`${base}/me/tickets`, { headers, data: ticket }),
      comment: (ticketId: string, body: string) =>
        request.post(`${base}/me/comments`, { headers, data: { ticketId, body } }),
      comments: async (ticketId: string) =>
        Comments.parse(
          await (await request.get(`${base}/tickets/${ticketId}/comments`, { headers })).json(),
        ).comments,
      find: async (number: string) =>
        Found.parse(
          await (await request.get(`${base}/tickets`, { headers, params: { number } })).json(),
        ).tickets,
      mine: async () =>
        Mine.parse(await (await request.get(`${base}/me/tickets`, { headers })).json()).tickets,
    };
  };

  return { name, signIn };
};

test("a portal's customer files a ticket, and it goes public once the team shows it", async ({
  page,
  api,
  request,
  plugin,
  newMember,
}) => {
  const teammate = await newMember(['frontline.channel.view']);
  const rpc = await pluginApi(api, request);
  const channel = { name: `City ${unique()}`, memberIds: [teammate.id] };
  const { id: channelId } = await rpc('channels/create', channel, Id);
  const { id } = await rpc('pipelines/create', { channelId, name: `Requests ${unique()}` }, Id);
  const portal = await portalWithCustomer(api, request);

  const pipeline = recordPath(
    `/frontline/settings/channels/${channelId}/pipelines/all`,
    'frontline:pipeline',
    id,
  );

  const files = { name: `Customers of ${portal.name} file tickets` };
  const panel = recordPanel(page);

  // The admin shows the pipeline's tickets to everyone, and has its portal's customers file here.
  await page.goto(pipeline);
  await panel.getByRole('tab', { name: 'Permissions' }).click();
  await panel.getByRole('switch', { name: /^Show tickets of/ }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Show publicly' }).click();
  await expect(panel.getByRole('switch', { name: /^Approve customers' tickets of/ })).toBeChecked();
  await panel.getByRole('switch', files).click();
  await expect(panel.getByRole('switch', files)).toBeChecked();

  const address = (await panel.getByText(/\/api\/public\//).textContent()) ?? '';

  // A member only reads how it is set.
  const theirs = recordPanel(teammate.page);

  await teammate.page.goto(pipeline);
  await theirs.getByRole('tab', { name: 'Permissions' }).click();
  await expect(theirs.getByRole('switch', files)).toBeDisabled();
  await expect(
    theirs.getByRole('switch', { name: /^Approve customers' tickets of/ }),
  ).toBeDisabled();

  // The customer files one with a photo, and sees it.
  const ann = await portal.signIn(plugin);
  const photo = await page.screenshot();
  const ticket = `Broken street light ${unique()}`;

  const filed = await ann.file({
    pipelineId: id,
    name: ticket,
    description: 'The lamp by the gate is out',
    files: [await ann.upload('lamp.png', photo)],
  });

  expect(filed.status(), await filed.text()).toBe(201);

  const [mine] = await ann.mine();

  expect(mine).toMatchObject({ name: ticket, isPublic: false });

  const opened = await fetch(mine?.attachments[0]?.url ?? '');

  expect(Buffer.from(await opened.arrayBuffer()).equals(photo)).toBe(true);
  expect(await (await fetch(address)).text()).not.toContain(ticket);

  // The team finds it waiting, and shows it.
  await page.goto(`/frontline/tickets?pipeline=${id}`);
  await filterBy(page, 'Show publicly', 'No');
  await page.getByRole('button', { name: ticket, exact: true }).click();
  await panel.getByRole('switch', { name: 'Show publicly' }).click();
  await expect(panel.getByRole('switch', { name: 'Show publicly' })).toBeChecked();
  await expect.poll(async () => (await fetch(address)).text()).toContain(ticket);
  expect(await ann.mine()).toMatchObject([{ name: ticket, isPublic: true }]);
});

test('a customer finds a public ticket by its number and comments; the team answers and removes', async ({
  page,
  api,
  request,
  plugin,
  newMember,
}) => {
  const teammate = await newMember(['frontline.channel.view']);
  const rpc = await pluginApi(api, request);
  const channel = { name: `City ${unique()}`, memberIds: [teammate.id] };
  const { id: channelId } = await rpc('channels/create', channel, Id);
  const { id } = await rpc('pipelines/create', { channelId, name: `Requests ${unique()}` }, Id);
  const prefix = `C${unique()}-`;
  const numbers = { id, publicTickets: true, numberConfig: prefix, numberSize: 4 };
  const portal = await portalWithCustomer(api, request);
  const panel = recordPanel(page);

  await rpc('pipelines/update', numbers, Id);

  const ticket = await rpc('tickets/create', { pipelineId: id, name: 'Broken bench' }, Id);

  const { url } = await rpc('pipelines/publicAddress', { id }, z.object({ url: z.string() }));

  const publicly = async () =>
    Comments.parse(await (await fetch(`${url}/${ticket.id}/comments`)).json()).comments;

  // The admin takes the portal's customers, then lets them comment; a member only reads it.
  const pipeline = recordPath(
    `/frontline/settings/channels/${channelId}/pipelines/all`,
    'frontline:pipeline',
    id,
  );

  const comments = { name: 'Customers can comment' };
  const theirs = recordPanel(teammate.page);

  await page.goto(pipeline);
  await panel.getByRole('tab', { name: 'Permissions' }).click();
  await panel.getByRole('switch', { name: `Customers of ${portal.name} file tickets` }).click();
  await panel.getByRole('switch', comments).click();
  await expect(panel.getByRole('switch', comments)).toBeChecked();
  await teammate.page.goto(pipeline);
  await theirs.getByRole('tab', { name: 'Permissions' }).click();
  await expect(theirs.getByRole('switch', comments)).toBeDisabled();

  // Someone else's ticket, found by its number.
  const ann = await portal.signIn(plugin);

  expect(await ann.find(`#${prefix.toLowerCase()}0000`)).toEqual([
    { id: ticket.id, number: `${prefix}0000` },
  ]);

  const said = await ann.comment(ticket.id, 'It broke last night');

  expect(said.status(), await said.text()).toBe(201);
  await expect
    .poll(publicly)
    .toEqual([{ body: 'It broke last night', byTeam: false, name: 'Ann' }]);

  // The team reads it, answers the customer alone, then everyone.
  await page.goto(recordPath('/frontline/tickets', 'frontline:ticket', ticket.id));
  await panel.getByRole('tab', { name: 'Comments' }).click();
  await expect(panel.getByText('It broke last night')).toBeVisible();

  const box = panel.getByRole('textbox', { name: 'Comment' });

  await box.fill('A private word');
  await panel.getByRole('button', { name: 'Send to customer' }).click();
  await expect(panel.getByText('A private word')).toBeVisible();
  await panel.getByRole('switch', { name: 'Show publicly' }).click();
  await box.fill('Fixed on Monday');
  await panel.getByRole('button', { name: 'Comment publicly' }).click();
  await expect(panel.getByText('Fixed on Monday')).toBeVisible();

  // And takes the customer's down.
  await panel
    .getByRole('listitem')
    .filter({ hasText: 'It broke last night' })
    .getByRole('button', { name: 'Remove comment' })
    .click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click();
  await expect(panel.getByText('It broke last night')).toBeHidden();

  const shown = await ann.comments(ticket.id);

  expect(shown).toEqual([{ body: 'Fixed on Monday', byTeam: true, name: null }]);
});
