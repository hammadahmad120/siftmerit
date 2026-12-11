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
// between two statements leaves a round with no email in work, which the
// next start closes.
//
// An email of a round is "in work" while it is queued, or fetched with the
// AI step still to come. A round is done when none of its emails is.

import type { JobEmailRepository } from "../job-emails.repository.js";
import type { WorkRunError, WorkRunRepository } from "../work-runs.repository.js";

/** The most emails one round reads. HR starts the next round with a click. A starting value. */
export const CV_READING_ROUND_SIZE = 50;

/**
 * A round whose row has not changed for this long counts as stopped. A round
 * that is working changes its row whenever an item starts a try, and the
 * longest quiet stretch of a working round is one mail call of a minute. A
 * starting value, the same as for a mail search.
 *
 * Nothing closes a stopped round: when the worker is back it finds the
 * round's items in the queue and goes on. HR is told, and cannot start
 * another round meanwhile.
 */
export const CV_READING_STALE_AFTER_MS = 5 * 60 * 1000;

/**
 * How old a round with no queued email must be before it is taken for a
 * round that was left behind, and closed. A new round has no queued email
 * for the moment between its row being saved and its emails being marked,
 * and must not be closed in that moment.
 */
export const CV_READING_EMPTY_ROUND_AFTER_MS = 60 * 1000;

type RoundDeps = {
  jobEmails: Pick<JobEmailRepository, "countUnfinishedInRound" | "returnQueuedToWaiting">;
  workRuns: Pick<WorkRunRepository, "markDone" | "markFailed">;
};

/**
 * Marks a round done when none of its emails is in work any more: none is
 * queued, and none is fetched and waits for its AI step. Answers whether it
 * closed the round.
 *
 * Every work item calls this after it has saved how its email ended. Each
 * item counts after its own save, so the item that saves last finds nothing
 * in work and closes the round, also when several finish in the same
 * moment. An item whose email is fetched and whose AI call is still on its
 * way keeps the round open.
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
  const inWork = await deps.jobEmails.countUnfinishedInRound(tenantId, runId);
  if (inWork > 0) return false;
  return deps.workRuns.markDone(tenantId, runId);
}

/**
 * Stops a round as a whole, for a reason that is not the fault of any one
 * email: the mailbox cannot be read, the job is not open any more, the
 * queue could not take the items. The emails still queued go back to
 * waiting, so the next round picks them again, and the round is marked
 * failed with the reason. An email that is fetched already stays as it is:
 * its item finishes it, or the next round picks it too.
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
