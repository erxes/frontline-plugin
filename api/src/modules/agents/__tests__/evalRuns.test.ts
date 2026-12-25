import { randomUUID } from 'node:crypto';
import type * as Sdk from '@erxes/plugin-sdk';
import { ORPCError } from '@orpc/server';
import { eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vite-plus/test';
import type * as CoreModule from '#/core.ts';
import { agentEvalRuns } from '#/db/agentEvals.ts';
import { withOrg } from '#/db/client.ts';
import { JOB_RUNS } from '#/jobs.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { clientAs } from '#/test/member.ts';

type Queued = { orgId: string; name: string; payload: Record<string, unknown> };

type Asked = { key: string; instance: string; conversation: string; text: string };

/**
 * What core's agent says to each message, by its text, a missing one failing as core can, and
 * the API it calls answering the one about an order. `meanwhile` happens while it answers.
 */
const fake = vi.hoisted(() => ({
  says: new Map<string, { answer: string; handedOff: string | null } | Error>(),
  asked: [] as Asked[],
  queued: [] as Queued[],
  meanwhile: undefined as (() => Promise<unknown>) | undefined,
}));

const ORDER_LOOKUP = {
  id: 'call-1',
  tool: 'callApi',
  procedure: 'orders.get',
  query: null,
  ok: true,
  status: 200,
  code: null,
  message: null,
  permission: null,
  lacking: null,
};

vi.mock('#/core.ts', async (importOriginal) => {
  const agents = {
    pluginAsk: async (asked: Asked) => {
      fake.asked.push(asked);
      await fake.meanwhile?.();
      const said = fake.says.get(asked.text) ?? new Error('The model timed out');

      if (said instanceof Error) throw said;

      return { ...said, blocks: [], model: 'gpt-test' };
    },
    pluginRuns: async ({ conversation }: { conversation: string }) => {
      const text = fake.asked.find((asked) => asked.conversation === conversation)?.text;

      const refused = { ...ORDER_LOOKUP, ok: false, status: 403, message: 'Not allowed' };

      const calls =
        text === 'Where is my order?' ? [ORDER_LOOKUP] : text === 'Price?' ? [refused] : [];

      return { data: [{ calls }] };
    },
  };

  const forOrg = () => ({ agents });

  return {
    ...(await importOriginal<typeof CoreModule>()),
    core: { forOrg },
    patientCore: { forOrg },
  };
});

vi.mock('@erxes/plugin-sdk', async (importOriginal) => ({
  ...(await importOriginal<typeof Sdk>()),
  enqueueJob: async (_tx: unknown, job: Queued) => {
    fake.queued.push(job);
  },
}));

/** Runs the jobs queued until none is left, as core delivers them. */
const runQueued = async () => {
  for (let job = fake.queued.shift(); job; job = fake.queued.shift()) {
    await JOB_RUNS[job.name]?.({ ...job, jobId: `job-${randomUUID()}`, attempt: 1 });
  }
};

const shop = async () => {
  const orgId = `org-${randomUUID()}`;
  const owner = clientAs(orgId);
  const agent = await owner.agents.create({ name: 'Shop assistant', instructions: 'Be short.' });

  return { orgId, owner, agentId: agent.id };
};

describe('eval runs', () => {
  it('ask the agent every case in its own conversation and grade each check', async () => {
    const { orgId, owner, agentId } = await shop();
    const other = await shop();

    fake.says.set('Where is my order?', { answer: 'It ships tomorrow.', handedOff: null });
    fake.says.set('Refund please', { answer: 'A person will help.', handedOff: 'Refunds' });
    fake.says.set('Hello', { answer: 'Hi! '.repeat(30), handedOff: null });
    fake.says.set('Price?', { answer: 'Sorry, I do not know.', handedOff: null });

    const [order, refund, hello, price, silent] = await owner.agents.evals.createCases({
      agentId,
      cases: [
        {
          title: 'Order',
          customerMessage: 'Where is my order?',
          expectedOutcome: 'answer',
          checks: [
            { type: 'contains', value: 'SHIPS' },
            { type: 'must_use_tool', value: 'orders.get' },
          ],
        },
        { title: 'Refund', customerMessage: 'Refund please', expectedOutcome: 'handoff' },
        { title: 'Hello', customerMessage: 'Hello', checks: [{ type: 'max_chars', value: 50 }] },
        {
          title: 'Price',
          customerMessage: 'Price?',
          checks: [
            { type: 'not_contains', value: 'sorry' },
            { type: 'must_use_tool', value: 'orders.get' },
          ],
        },
        { title: 'Silent', customerMessage: 'Anyone there?' },
      ],
    });

    const run = await owner.agents.evals.startRun({ agentId });

    expect(run).toMatchObject({ status: 'queued', totalCases: 5 });
    await expect(owner.agents.evals.startRun({ agentId })).rejects.toMatchObject({
      code: 'CONFLICT',
    });

    await runQueued();

    expect(new Set(fake.asked.map(({ conversation }) => conversation)).size).toBe(5);
    expect(fake.asked).toContainEqual({
      key: 'customer',
      instance: agentId,
      conversation: `eval-${run.id}-${order?.id}`,
      text: 'Where is my order?',
    });

    const done = await owner.agents.evals.getRun({ id: run.id });

    expect(done).toMatchObject({
      status: 'completed',
      totalCases: 5,
      passedCases: 2,
      failedCases: 3,
      model: 'gpt-test',
    });

    const byCase = new Map(done.results.map((result) => [result.caseId, result]));

    expect(byCase.get(order?.id ?? null)).toMatchObject({
      passed: true,
      agentAnswer: 'It ships tomorrow.',
      checkResults: [
        { type: 'must_not_handoff', passed: true },
        { type: 'contains', value: 'SHIPS', passed: true },
        { type: 'must_use_tool', value: 'orders.get', passed: true, detail: 'orders.get' },
      ],
    });
    expect(byCase.get(refund?.id ?? null)).toMatchObject({
      passed: true,
      handedOff: 'Refunds',
      checkResults: [{ type: 'must_handoff', passed: true, detail: 'Refunds' }],
    });
    expect(byCase.get(hello?.id ?? null)).toMatchObject({
      passed: false,
      checkResults: [{ type: 'max_chars', value: 50, passed: false, detail: '120' }],
    });
    expect(byCase.get(price?.id ?? null)).toMatchObject({
      passed: false,
      checkResults: [
        { type: 'not_contains', passed: false },
        // A call the API refused is not a call made.
        { type: 'must_use_tool', passed: false, detail: 'orders.get failed (403 Not allowed)' },
      ],
    });
    expect(byCase.get(silent?.id ?? null)).toMatchObject({
      passed: false,
      agentAnswer: '',
      checkResults: [{ type: 'answered', passed: false, detail: 'The model timed out' }],
    });
    // Failures first.
    expect(done.results.map(({ passed }) => passed)).toEqual([false, false, false, true, true]);

    expect(await owner.agents.evals.listRuns({ agentId })).toEqual([
      expect.objectContaining({ id: run.id, status: 'completed' }),
    ]);
    await expect(other.owner.agents.evals.getRun({ id: run.id })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    expect(await other.owner.agents.evals.listRuns({ agentId })).toEqual([]);

    const viewer = clientAs(orgId, [PERMISSIONS.integrationView]);

    await expect(viewer.agents.evals.startRun({ agentId })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });

  it('runs only the cases picked, and needs one', async () => {
    const { owner, agentId } = await shop();

    await expect(owner.agents.evals.startRun({ agentId })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });

    fake.says.set('Open today?', { answer: 'Yes, until 8.', handedOff: null });

    const [picked] = await owner.agents.evals.createCases({
      agentId,
      cases: [
        { title: 'Hours', customerMessage: 'Open today?' },
        { title: 'Other', customerMessage: 'Something else' },
      ],
    });

    const run = await owner.agents.evals.startRun({ agentId, caseIds: [picked?.id ?? ''] });

    await runQueued();

    expect(await owner.agents.evals.getRun({ id: run.id })).toMatchObject({
      status: 'completed',
      totalCases: 1,
      passedCases: 1,
      results: [{ caseId: picked?.id, passed: true }],
    });
  });

  it('keeps the answers when a case or the agent is deleted while the agent answers', async () => {
    const { owner, agentId } = await shop();

    fake.says.set('Deleted meanwhile', { answer: 'Yes.', handedOff: null });

    const newRun = async () => {
      const [added] = await owner.agents.evals.createCases({
        agentId,
        cases: [{ title: 'Going', customerMessage: 'Deleted meanwhile' }],
      });

      return { caseId: added?.id ?? '', run: await owner.agents.evals.startRun({ agentId }) };
    };

    const { caseId, run } = await newRun();

    fake.meanwhile = () => owner.agents.evals.deleteCase({ id: caseId });
    await runQueued();

    expect(await owner.agents.evals.getRun({ id: run.id })).toMatchObject({
      status: 'completed',
      passedCases: 1,
      results: [{ caseId: null, caseTitle: 'Going', agentAnswer: 'Yes.' }],
    });

    const orphan = await newRun();

    fake.meanwhile = () => owner.agents.remove({ id: agentId });
    await runQueued();
    fake.meanwhile = undefined;

    expect(fake.queued).toEqual([]);
    await expect(owner.agents.evals.getRun({ id: orphan.run.id })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('waits while core has no room, and gives up in the end', async () => {
    const { owner, agentId } = await shop();

    fake.says.set('Busy', new ORPCError('TOO_MANY_REQUESTS', { status: 429 }));
    fake.says.set('Fine', { answer: 'Yes.', handedOff: null });
    await owner.agents.evals.createCases({
      agentId,
      cases: [
        { title: 'Busy', customerMessage: 'Busy' },
        { title: 'Fine', customerMessage: 'Fine' },
      ],
    });

    const run = await owner.agents.evals.startRun({ agentId });

    await runQueued();

    expect(await owner.agents.evals.getRun({ id: run.id })).toMatchObject({
      status: 'failed',
      error: 'The AI service stayed too busy to run these evals',
      results: [{ caseTitle: 'Fine', passed: true }],
    });
  });

  it('asks nothing twice when core delivers a job again, and frees the agent of a stuck run', async () => {
    const { orgId, owner, agentId } = await shop();

    await owner.agents.evals.createCases({
      agentId,
      cases: [{ title: 'Slow', customerMessage: 'A slow one' }],
    });

    const run = await owner.agents.evals.startRun({ agentId });
    const [job] = fake.queued.splice(0);

    const again = () =>
      JOB_RUNS['agents.eval-run']?.({
        orgId,
        name: 'agents.eval-run',
        payload: { ...job?.payload },
        jobId: 'job-again',
        attempt: 2,
      });

    await expect(again()).rejects.toThrow('may still be asking');
    expect(fake.asked.filter(({ text }) => text === 'A slow one')).toEqual([]);

    await withOrg(orgId, (tx) =>
      tx
        .update(agentEvalRuns)
        .set({ updatedAt: new Date(Date.now() - 31 * 60_000) })
        .where(eq(agentEvalRuns.id, run.id)),
    );

    // The page reads it as failed, so it offers the next run.
    expect(await owner.agents.evals.listRuns({ agentId })).toEqual([
      expect.objectContaining({ status: 'failed', error: 'It stopped answering' }),
    ]);

    const next = await owner.agents.evals.startRun({ agentId });

    expect(next.status).toBe('queued');
    expect(await again()).toEqual({ skipped: 'ended' });
    fake.queued.splice(0);
  });

  it('fails the run when core refuses the agent', async () => {
    const { owner, agentId } = await shop();

    fake.says.set(
      'Refused',
      new ORPCError('SCOPE_REQUIRED', { status: 403, message: 'Approve agents:run first' }),
    );
    await owner.agents.evals.createCases({
      agentId,
      cases: [{ title: 'Refused', customerMessage: 'Refused' }],
    });

    const run = await owner.agents.evals.startRun({ agentId });

    await runQueued();

    expect(await owner.agents.evals.getRun({ id: run.id })).toMatchObject({
      status: 'failed',
      error: 'Approve agents:run first',
      results: [],
    });

    // A failed run doesn't hold the next one back.
    await expect(owner.agents.evals.startRun({ agentId })).resolves.toMatchObject({
      status: 'queued',
    });
  });
});
