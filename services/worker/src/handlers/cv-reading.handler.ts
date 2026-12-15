import {
  AI_PAUSE_DEFAULT_MS,
  AI_WAITS_MAX,
  AiCallError,
  closeReadingRoundIfDone,
  CV_READING_QUEUE_NAME,
  cvReadingWorkItemSchema,
  fetchJobEmail,
  MAIL_UNITS_FETCH_EMAIL,
  MailboxError,
  mailUnitsForEmail,
  NoMoreTriesError,
  putAside,
  putAsideForAi,
  PutAsideError,
  readJobEmailCv,
  stopReadingRound,
  type CvReadingDeps,
  type EmailReadingError,
  type JobEmailRepository,
  type MailSpeedGuard,
  type QueuedCvReadingWorkItem,
  type ReadCvDeps,
  type WorkRunRepository,
} from "@siftmerit/core";

/**
 * What to do with a try that threw: whether another try can help, and the
 * word the email gets when no try is left.
 *
 * Tried again: mailsift or Google did not answer, Gmail said "slow down", a
 * file of the email could not be read (which can be a download that failed),
 * the AI model did not answer or gave an answer that did not pass the check,
 * and anything else that went wrong on the way, such as the database. A
 * later try can find them well again: the model, too, often answers well
 * the second time.
 *
 * Not tried again: mailsift refused our question for this email, or answered
 * in a form we do not know. The next try would get the same answer.
 *
 * A mailbox that cannot be read at all never arrives here: `fetchJobEmail`
 * stops the whole round for it and returns normally. Nor does trouble with
 * the AI service as a whole (the pause, our key, our credit): the handler
 * deals with it before it asks for a plan.
 */
function planFor(error: unknown): { tryAgain: boolean; word: EmailReadingError } {
  if (error instanceof AiCallError) {
    // An answer came back and was refused, or no answer came at all.
    return { tryAgain: true, word: error.result === "wrong_answer" ? "ai_answer_refused" : "ai_failed" };
  }
  if (error instanceof MailboxError) {
    if (error.canRetry) return { tryAgain: true, word: "mailbox_unreachable" };
    return { tryAgain: false, word: "fetch_refused" };
  }
  return { tryAgain: true, word: "work_failed" };
}

/**
 * What the handler works with: everything `fetchJobEmail` and
 * `readJobEmailCv` need, the statement that marks an email as failed, one
 * more function of the rounds' table, to mark a round as moving, and the
 * speed guard of the companies' mailboxes.
 */
export type CvReadingHandlerDeps = CvReadingDeps &
  ReadCvDeps & {
    jobEmails: Pick<JobEmailRepository, "markReadingFailed">;
    workRuns: Pick<WorkRunRepository, "markItemRunning" | "markDone" | "markFailed">;
    speed: Pick<MailSpeedGuard, "take" | "correct">;
  };

/**
 * Runs one try of one email of a reading round.
 *
 * One round is one run, made of one work item per email. This item takes
 * its email the whole way, in two steps that each save before the next
 * begins:
 *
 * 1. It fetches the email from the company's mailbox and saves the text of
 *    its PDF and Word files; the email is then `fetched`, or
 *    `could_not_read` when none of its files has text.
 * 2. An AI model reads the saved text: the email becomes a `candidate` with
 *    a fact sheet, or `not_a_cv`, or a `duplicate` of a newer CV of the same
 *    applicant.
 *
 * A second try of the item goes on from the saved step: an email that is
 * fetched already is not fetched again. Later tasks add their steps here.
 *
 * How it can end:
 *
 * - The email has its result: a candidate, not a CV, a duplicate, could not
 *   be read, or no longer in the mailbox.
 * - The email is not this item's to read any more (HR left it out, the round
 *   was stopped): nothing is done.
 * - The mailbox itself cannot be read: the round is stopped as a whole, and
 *   its other emails wait for the next round.
 * - The try failed and another one follows after a wait.
 * - The last try failed: the email is marked `failed` with a short word,
 *   whichever step it failed in. The other emails of the round are not
 *   touched.
 * - The mailbox's allowance for this minute is used up: the item is put
 *   aside for some seconds and comes back. That is not a try, and nothing
 *   of the email changes.
 * - The AI calls are paused, because the AI service said "slow down" to
 *   this call or to another one: the item is put aside until the pause is
 *   over. That is not a try either. An item that meets the pause after it
 *   was put aside `AI_WAITS_MAX` times stops the round as a whole.
 * - The AI service refuses our key, or our account has no credit: the round
 *   is stopped as a whole at once, because waiting repairs neither.
 *
 * A round that stops for the AI service fails no email. Its queued emails
 * wait again. An email whose text is saved stays fetched; the next round
 * picks it with the waiting ones and fetches it anew, which costs no money.
 *
 * The speed guard is asked at the last moment before the mailbox is, so an
 * email that needs no call (HR left it out) takes nothing from the
 * allowance. A fetch is counted for two files before the call, and the
 * count is put right after it, when the real number is known.
 *
 * After every end that leaves this email no longer queued, the item looks
 * whether any email of the round is still queued, and closes the round when
 * none is.
 *
 * The item holds IDs only. It is safe to run twice: each step saves only
 * while the email is still at that step for this round.
 *
 * When this function throws, the queue counts the try as failed and plans
 * the next one, unless the error is a `NoMoreTriesError` (no more tries) or
 * a `PutAsideError` (not a try at all).
 *
 * `token` is the queue's proof that this worker holds the item; putting the
 * item aside needs it.
 */
export async function runCvReadingWorkItem(
  queued: QueuedCvReadingWorkItem,
  token: string | undefined,
  reading: CvReadingHandlerDeps,
): Promise<void> {
  // An item comes from Redis, not from our own memory, so its shape is
  // checked before it is used. A wrong shape never becomes right, so it is
  // not tried again. The message names no field values.
  const parsed = cvReadingWorkItemSchema.safeParse(queued.data);
  if (!parsed.success) {
    throw new NoMoreTriesError("The CV reading work item does not have the expected shape");
  }
  const { workRunId, tenantId, jobId, emailId, requestId, aiWaits = 0 } = parsed.data;

  // Every line about this item carries the item's own ID, its round's ID,
  // the ID of the API request that started the round, the company, the job
  // and the email's row. Never a subject, a sender or a file's name.
  const log = reading.logger.child({
    workItemId: queued.id,
    workRunId,
    requestId,
    tenantId,
    jobId,
    emailId,
  });
  const queue = CV_READING_QUEUE_NAME;

  // `attemptsMade` counts the tries that already failed, so this try is one more.
  const attempt = queued.attemptsMade + 1;
  const allowed = queued.opts.attempts ?? 1;

  // This also moves the round's `updated_at` on, which is how a round that
  // is still working is told from one that stopped moving.
  const started = await reading.workRuns.markItemRunning(tenantId, workRunId, attempt);
  if (!started) {
    // The round is over or gone. An email still queued for it would never
    // be picked again, so it goes back to waiting. In the usual case none
    // is: a round that stops puts its emails back itself.
    const returned = await reading.jobEmails.returnQueuedToWaiting(tenantId, workRunId);
    log.warn("work item skipped: its round is already finished or gone", { queue, returned });
    return;
  }

  const startedAt = Date.now();
  log.info("work item started", { queue, attempt, allowed });

  // The line of the speed guard this item's mail call was counted on.
  let countedAt: number | null = null;

  try {
    // The round's ID is the trace ID, so the lines of the mail client are
    // found by the same ID as the lines here.
    const result = await fetchJobEmail(reading, {
      tenantId,
      jobId,
      emailId,
      workRunId,
      traceId: workRunId,
      lastTry: attempt >= allowed,
      beforeMailCall: async () => {
        const room = await reading.speed.take(tenantId, MAIL_UNITS_FETCH_EMAIL);
        if (room.ok) {
          countedAt = room.at;
          return;
        }
        log.info("work item put aside: the mailbox's allowance for this minute is used", {
          queue,
          attempt,
          waitMs: room.waitMs,
        });
        await putAside(queued, token, room.waitMs);
      },
    });
    const durationMs = Date.now() - startedAt;

    if (
      (result.outcome === "fetched" || result.outcome === "could_not_read") &&
      countedAt !== null
    ) {
      // The call was counted for two files. Now the real number is known.
      // A count that cannot be put right is not worth failing a saved email for.
      await reading.speed
        .correct(tenantId, countedAt, mailUnitsForEmail(result.downloaded) - MAIL_UNITS_FETCH_EMAIL)
        .catch(() => undefined);
    }

    if (result.outcome === "round_stopped") {
      log.warn("work item ended and stopped its round", {
        queue,
        attempt,
        durationMs,
        runError: result.reason,
      });
      return;
    }

    // The second step: the AI model reads the saved text. Only an email that
    // passed the fetch and its check gets here.
    if (result.outcome === "fetched" || result.outcome === "already_fetched") {
      const read = await readJobEmailCv(reading, {
        tenantId,
        jobId,
        emailId,
        workRunId,
        traceId: workRunId,
      });
      const roundDone = await closeReadingRoundIfDone(reading, tenantId, workRunId);

      // A fixed word and numbers, never a name or a line of the CV.
      log.info(
        read.outcome === "not_mine"
          ? "work item skipped: its email is not fetched for this round any more"
          : "work item done",
        {
          queue,
          attempt,
          durationMs: Date.now() - startedAt,
          outcome: read.outcome,
          ...(result.outcome === "fetched" ? { files: result.files, withText: result.withText } : {}),
          roundDone,
        },
      );
      return;
    }

    const roundDone = await closeReadingRoundIfDone(reading, tenantId, workRunId);

    if (result.outcome === "not_mine") {
      log.info("work item skipped: its email is not queued for this round any more", {
        queue,
        attempt,
        durationMs,
        roundDone,
      });
      return;
    }

    // Counts and a fixed word, never a file's name or its text.
    log.info("work item done", {
      queue,
      attempt,
      durationMs,
      outcome: result.outcome,
      ...(result.outcome === "could_not_read" ? { files: result.files, reason: result.reason } : {}),
      roundDone,
    });
  } catch (error) {
    // Put aside: not a failure and not a try. The queue brings the item back.
    if (error instanceof PutAsideError) throw error;

    // Trouble with the AI service as a whole is not this email's fault, so
    // the email is not failed and no try is used.
    if (error instanceof AiCallError) {
      if (error.code === "paused" || error.code === "rate_limited") {
        if (aiWaits < AI_WAITS_MAX) {
          const waitMs = error.waitMs ?? AI_PAUSE_DEFAULT_MS;
          log.info("work item put aside: the AI calls are paused", {
            queue,
            attempt,
            waitMs,
            aiWaits: aiWaits + 1,
          });
          await putAsideForAi(queued, token, waitMs);
        }
        const returned = await stopReadingRound(reading, tenantId, workRunId, "ai_busy");
        log.warn("work item ended and stopped its round: the AI service stayed busy", {
          queue,
          attempt,
          aiWaits,
          returned,
        });
        return;
      }
      if (error.code === "bad_key" || error.code === "no_credit") {
        const reason = error.code === "bad_key" ? "ai_setup" : "ai_no_credit";
        const returned = await stopReadingRound(reading, tenantId, workRunId, reason);
        // An error line: this is ours to repair, and nothing else tells us.
        log.error("work item ended and stopped its round: the AI service cannot be used", {
          queue,
          attempt,
          runError: reason,
          returned,
        });
        return;
      }
    }

    const plan = planFor(error);
    const final = !plan.tryAgain || attempt >= allowed;

    if (final) {
      // The email's row is updated here, before the error is handed to the
      // queue: one statement, for an email that failed at the fetch (still
      // queued) or at the AI step (fetched). When HR left the email out in
      // the meantime, there is nothing to mark.
      await reading.jobEmails.markReadingFailed(tenantId, jobId, workRunId, emailId, plan.word);
      await closeReadingRoundIfDone(reading, tenantId, workRunId);
    }

    if (!plan.tryAgain) {
      throw new NoMoreTriesError(error instanceof Error ? error.message : "The email could not be read");
    }
    throw error;
  }
}
