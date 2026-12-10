import {
  MAIL_SEARCH_MAX_PAGES,
  MAIL_SEARCH_QUEUE_NAME,
  MAIL_SEARCH_PAGE_SIZE,
  MailboxError,
  mailSearchWorkItemSchema,
  mailUnitsForSearchPage,
  NoMoreTriesError,
  putAside,
  PutAsideError,
  QueueUnavailableError,
  searchMailPage,
  type Logger,
  type MailSearchDeps,
  type MailSearchPageResult,
  type MailSearchQueue,
  type MailSpeedGuard,
  type QueuedMailSearchWorkItem,
  type WorkRunError,
  type WorkRunRepository,
} from "@siftmerit/core";

/**
 * What to do with a try that threw: whether another try can help, and the
 * word the run gets when no try is left.
 *
 * Tried again: mailsift or Google did not answer, Gmail said "slow down",
 * the next page could not be queued because Redis was away, and anything
 * else that went wrong on the way, such as the database. A later try can
 * find them well again.
 *
 * Not tried again: Google no longer accepts the mailbox secret, which only a
 * new Allow click cures, and a fault of our own (wrong settings, a question
 * mailsift refuses, an answer in a form we do not know), which somebody must
 * look at.
 */
function planFor(error: unknown): { tryAgain: boolean; word: WorkRunError } {
  if (error instanceof MailboxError) {
    if (error.code === "reconnect_needed") return { tryAgain: false, word: "mailbox_access_ended" };
    if (error.canRetry) return { tryAgain: true, word: "mailbox_unreachable" };
    return { tryAgain: false, word: "mailbox_setup" };
  }
  if (error instanceof QueueUnavailableError) return { tryAgain: true, word: "queue_unavailable" };
  return { tryAgain: true, word: "work_failed" };
}

/** The word a run gets when a page ended in a way that stops the search. */
function wordFor(outcome: Exclude<MailSearchPageResult["outcome"], "listed">): WorkRunError {
  if (outcome === "mailbox_not_connected") return "mailbox_not_connected";
  if (outcome === "mailbox_differs") return "mailbox_differs";
  if (outcome === "job_not_open") return "job_not_open";
  // The job is gone, and its runs go with it. If the row is still there, it gets this word.
  return "work_failed";
}

/**
 * Runs one try of one page of a mail search, and keeps the search's run in
 * Postgres in step.
 *
 * One search is one run, made of one work item per page. This item asks the
 * mailbox for its page and saves the emails. Then it does one of two things:
 *
 * - there is a next page, and the search has not reached its limit of pages:
 *   it queues the item of the next page, and the run waits for it;
 * - otherwise it marks the run `done`, with the note `list_capped` when the
 *   limit was what stopped it.
 *
 * The item holds IDs, its page number and Gmail's mark for the page. The
 * job's subject words and date are read from Postgres by the job's ID.
 *
 * It is safe to run twice. An email that is already listed is skipped, so a
 * page saved again adds nothing. The next page is queued under the ID "run
 * and page number", and the queue holds an ID once, so a try that is
 * repeated after the next page was queued does not start a second chain. A
 * run that is already done or failed is left alone and nothing is read.
 *
 * When this function throws, the queue counts the try as failed and plans
 * the next one, unless the error is a `NoMoreTriesError` (no more tries) or
 * a `PutAsideError` (not a try at all). It returns normally when the page
 * reached its end, also when that end stops the search (no mailbox, another
 * mailbox, a job that is not open).
 *
 * Before the mailbox is asked, the speed guard is asked for the units of a
 * full page. When the mailbox's allowance for this minute is used up, for
 * example by a round of CV reading, the item is put aside for some seconds
 * and comes back; that is not a try. After the page, the count is put right
 * for a page that held fewer emails. `token` is the queue's proof that this
 * worker holds the item; putting it aside needs it.
 */
export async function runMailSearchWorkItem(
  queued: QueuedMailSearchWorkItem,
  token: string | undefined,
  deps: {
    logger: Logger;
    workRuns: WorkRunRepository;
    queue: Pick<MailSearchQueue, "addPage">;
    search: MailSearchDeps;
    speed: Pick<MailSpeedGuard, "take" | "correct">;
  },
): Promise<void> {
  // An item comes from Redis, not from our own memory, so its shape is
  // checked before it is used. A wrong shape never becomes right, so it is
  // not tried again. The message names no field values.
  const parsed = mailSearchWorkItemSchema.safeParse(queued.data);
  if (!parsed.success) {
    throw new NoMoreTriesError("The mail search work item does not have the expected shape");
  }
  const { workRunId, tenantId, jobId, requestId, page, pageToken } = parsed.data;

  // Every line about this item carries the item's own ID, its run's ID, the
  // ID of the API request that started the search, the company and the job.
  const log = deps.logger.child({ workItemId: queued.id, workRunId, requestId, tenantId, jobId });

  // `attemptsMade` counts the tries that already failed, so this try is one more.
  const attempt = queued.attemptsMade + 1;
  const allowed = queued.opts.attempts ?? 1;

  const started = await deps.workRuns.markItemRunning(tenantId, workRunId, attempt);
  if (!started) {
    // The run is done or failed, for example closed as stuck when HR
    // clicked "Try again", or it is gone with its job. This chain of pages
    // ends here: nothing is read and no next page is queued.
    log.warn("work item skipped: its run is already finished or gone", {
      queue: MAIL_SEARCH_QUEUE_NAME,
      page,
    });
    return;
  }

  const startedAt = Date.now();
  log.info("work item started", { queue: MAIL_SEARCH_QUEUE_NAME, page, attempt, allowed });

  try {
    const fullPage = mailUnitsForSearchPage(MAIL_SEARCH_PAGE_SIZE);
    const room = await deps.speed.take(tenantId, fullPage);
    if (!room.ok) {
      log.info("work item put aside: the mailbox's allowance for this minute is used", {
        queue: MAIL_SEARCH_QUEUE_NAME,
        page,
        attempt,
        waitMs: room.waitMs,
      });
      return await putAside(queued, token, room.waitMs);
    }

    // The run's ID is the trace ID, so the lines of the mail client are
    // found by the same ID as the lines here.
    const result = await searchMailPage(deps.search, {
      tenantId,
      jobId,
      traceId: workRunId,
      pageToken,
    });

    // The page was counted as full. A page that asked the mailbox nothing,
    // or held fewer emails, gives the rest back. A count that cannot be put
    // right is not worth failing a saved page for.
    const used = result.outcome === "listed" ? mailUnitsForSearchPage(result.found) : 0;
    await deps.speed.correct(tenantId, room.at, used - fullPage).catch(() => undefined);

    if (result.outcome !== "listed") {
      const word = wordFor(result.outcome);
      await deps.workRuns.markFailed(tenantId, workRunId, word);
      log.warn("work item ended and stopped its search", {
        queue: MAIL_SEARCH_QUEUE_NAME,
        page,
        attempt,
        durationMs: Date.now() - startedAt,
        outcome: result.outcome,
        runError: word,
      });
      return;
    }

    // Counts, never a subject or a sender.
    const counts = { found: result.found, added: result.added };

    if (result.nextPageToken !== null && page < MAIL_SEARCH_MAX_PAGES) {
      // The run is put back to `waiting` first and the next page queued
      // second. If the queue cannot take it, this try throws and is repeated:
      // the emails are skipped as already listed, and the page is queued then.
      await deps.workRuns.markWaitingForNextItem(tenantId, workRunId);
      await deps.queue.addPage({
        workRunId,
        tenantId,
        jobId,
        requestId,
        page: page + 1,
        pageToken: result.nextPageToken,
      });
      log.info("work item done, next page queued", {
        queue: MAIL_SEARCH_QUEUE_NAME,
        page,
        attempt,
        durationMs: Date.now() - startedAt,
        ...counts,
      });
      return;
    }

    // The last page, or the limit of pages. With more pages left at the
    // limit, HR is told that not every matching email is listed.
    const capped = result.nextPageToken !== null;
    await deps.workRuns.markDone(tenantId, workRunId, capped ? "list_capped" : undefined);
    log.info("work item done, search finished", {
      queue: MAIL_SEARCH_QUEUE_NAME,
      page,
      attempt,
      durationMs: Date.now() - startedAt,
      capped,
      ...counts,
    });
  } catch (error) {
    // Put aside: not a failure and not a try. The queue brings the item back.
    if (error instanceof PutAsideError) throw error;

    // The row is updated here, before the error is handed to the queue, so
    // the row is right before the queue plans the next try.
    const plan = planFor(error);
    if (!plan.tryAgain) {
      await deps.workRuns.markFailed(tenantId, workRunId, plan.word);
      throw new NoMoreTriesError(error instanceof Error ? error.message : "The mail search failed");
    }
    if (attempt >= allowed) {
      await deps.workRuns.markFailed(tenantId, workRunId, plan.word);
    } else {
      await deps.workRuns.markWaitingForRetry(tenantId, workRunId);
    }
    throw error;
  }
}
