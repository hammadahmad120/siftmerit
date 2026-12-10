// A round of CV reading, as far as its row goes.
//
// HR's click starts a round: up to 50 emails, one work item each. The round
// is a row in `work_runs` (kind `cv_reading`), and the database allows a job
// one unfinished round, so a job reads one round at a time. How far each
// email got is on the email's own row; the round's row only says whether the
// round is still going.
//
// The two functions here end a round. They are plain statements, not a
// database function: each is safe to run twice, and a program that dies
// between two statements leaves a round with no queued email, which the
// next start closes.

import type { JobEmailRepository } from "../job-emails.repository.js";
import type { WorkRunError, WorkRunRepository } from "../work-runs.repository.js";

type RoundDeps = {
  jobEmails: Pick<JobEmailRepository, "countQueuedInRound" | "returnQueuedToWaiting">;
  workRuns: Pick<WorkRunRepository, "markDone" | "markFailed">;
};

/**
 * Marks a round done when none of its emails is queued any more. Answers
 * whether it closed the round.
 *
 * Every work item calls this after it has saved how its email ended. Each
 * item counts after its own save, so the item that saves last finds nothing
 * queued and closes the round, also when several finish in the same moment.
 *
 * It must not be called for a round whose emails are not marked yet: a
 * round has no queued email in the moment between its row being saved and
 * its emails being marked.
 */
export async function closeReadingRoundIfDone(
  deps: RoundDeps,
  tenantId: string,
  runId: string,
): Promise<boolean> {
  const queued = await deps.jobEmails.countQueuedInRound(tenantId, runId);
  if (queued > 0) return false;
  return deps.workRuns.markDone(tenantId, runId);
}

/**
 * Stops a round as a whole, for a reason that is not the fault of any one
 * email: the mailbox cannot be read, the job is not open any more, the
 * queue could not take the items. The emails still queued go back to
 * waiting, so the next round picks them again, and the round is marked
 * failed with the reason.
 *
 * The emails first, the round second. If the program dies in between, the
 * emails already wait and the round is left with nothing queued. The other
 * order could leave emails queued for a round that is over, which no round
 * would ever pick again.
 *
 * Answers how many emails went back to waiting.
 */
export async function stopReadingRound(
  deps: RoundDeps,
  tenantId: string,
  runId: string,
  reason: WorkRunError,
): Promise<number> {
  const returned = await deps.jobEmails.returnQueuedToWaiting(tenantId, runId);
  await deps.workRuns.markFailed(tenantId, runId, reason);
  return returned;
}
