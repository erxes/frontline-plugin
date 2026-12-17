import type { PluginJobDelivery } from '@erxes/core-contract';
import { JOBS } from '#/core.ts';
import { moveCoreAgents } from '#/modules/agents/copy.ts';
import { sendMissedTexts } from '#/modules/calls/missedTexts.ts';
import { watchOperators } from '#/modules/calls/operatorWatch.ts';
import { checkDomains } from '#/modules/helpcenter/domains.ts';
import { takeBackWaiting } from '#/modules/inbox/agentTakeBack.ts';
import { checkReplies, sendAwayReply } from '#/modules/inbox/replyCheck.ts';
import { sendReply } from '#/modules/inbox/send.ts';
import { publishScheduled } from '#/modules/knowledgebase/publish.ts';
import { checkAccounts, loadHistory, syncMail } from '#/modules/integrations/jobs.ts';
import { retryForward } from '#/modules/integrations/providers/call/recordCdr.ts';
import { closeStale } from '#/modules/integrations/providers/call/stale.ts';
import { copyRecording } from '#/modules/integrations/providers/call/recording.ts';
import { keepDiscordGateways } from '#/modules/integrations/providers/discordGateway.ts';
import { copyProfile } from '#/modules/integrations/pictures.ts';
import { copyMetaFiles } from '#/modules/integrations/providers/metaFiles.ts';
import { syncUnits } from '#/modules/teams/sync.ts';
import { checkSla } from '#/modules/tickets/sla.ts';

/** What each job in the manifest's `jobs` does when core runs it at `/api/jobs/<name>`. */
export const JOB_RUNS: Record<string, (job: PluginJobDelivery) => Promise<unknown>> = {
  [JOBS.sla.name]: (job) =>
    checkSla(
      job.orgId,
      typeof job.payload.ticketId === 'string' ? job.payload.ticketId : undefined,
    ),
  [JOBS.replies.name]: (job) =>
    checkReplies(
      job.orgId,
      typeof job.payload.conversationId === 'string' ? job.payload.conversationId : undefined,
    ),
  [JOBS.awayReply.name]: sendAwayReply,
  [JOBS.agentTakeBack.name]: (job) => takeBackWaiting(job.orgId),
  [JOBS.agentMove.name]: (job) => moveCoreAgents(job.orgId),
  [JOBS.domains.name]: (job) => checkDomains(job.orgId),
  [JOBS.kbPublish.name]: (job) => publishScheduled(job.orgId),
  [JOBS.send.name]: sendReply,
  [JOBS.mailSync.name]: syncMail,
  [JOBS.check.name]: checkAccounts,
  [JOBS.history.name]: loadHistory,
  [JOBS.discordGateway.name]: keepDiscordGateways,
  [JOBS.forward.name]: retryForward,
  [JOBS.staleCalls.name]: (job) => closeStale(job.orgId),
  [JOBS.recording.name]: copyRecording,
  [JOBS.operatorWatch.name]: (job) => watchOperators(job.orgId),
  [JOBS.missedTexts.name]: (job) => sendMissedTexts(job.orgId),
  [JOBS.metaFiles.name]: copyMetaFiles,
  [JOBS.customerPicture.name]: copyProfile,
  [JOBS.units.name]: (job) => syncUnits(job.orgId),
};
