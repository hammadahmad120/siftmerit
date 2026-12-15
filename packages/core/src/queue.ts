// The work queue, shared by the API and the worker.
//
// A queue lets the API say "do this later" and answer at once. The API adds a
// small note, a work item, to a list kept in Redis. The worker, a separate
// program, takes items from that list one by one and does the work.
//
// The library is BullMQ. Its own word for a work item is "job". Ours is not:
// in this product "job" always means a hiring job.
//
// There are three queues. `requirements` drafts a job's requirements: an
// item is one draft for one job. `mail-search` lists a job's emails: an item
// is one page of one search. `cv-reading` reads a job's emails: an item is
// one email of one round. Each kind of work gets its own queue, because a
// queue hands out its items in the order they arrived and has its own
// setting for how many run at the same time: a draft that HR is watching
// must not wait behind hundreds of CVs. The CV reading queue alone hands
// its items out by a number, so that rounds take turns; see `addRound`.
//
// A work item carries IDs only, never names or text: an item is saved in
// Redis and its fields are written to the logs. The text stays in Postgres,
// and the handler reads it by ID. Beside the IDs an item may carry a plain
// number of its own, such as the page of a search or `aiWaits`.

import { DelayedError, Queue, UnrecoverableError, Worker, type Job } from "bullmq";
import { z } from "zod";
import type { Logger } from "./logger.js";

/** The queue could not take the item, because Redis cannot be reached. */
export class QueueUnavailableError extends Error {
  constructor(options?: { cause?: unknown }) {
    super("The work queue cannot be reached", options);
    this.name = "QueueUnavailableError";
  }
}

/**
 * The adding side of a queue. `RequirementsQueue`, `MailSearchQueue` and
 * `CvReadingQueue` below are this class with a name and a retry setting.
 *
 * It is built for a web request, which must not wait: when Redis cannot be
 * reached, `add` fails at once with a `QueueUnavailableError` and never hangs.
 * Two things make that true.
 *
 * - `enableOfflineQueue: false` tells the Redis library not to hold a command
 *   back until the connection returns. Once the queue has connected, a
 *   stopped Redis makes `add` fail straight away.
 * - That setting does not cover the time before the first connection: a queue
 *   created while Redis is down would keep `add` waiting until Redis comes up
 *   (tried on 2026-11-19). So `ready` is kept here, and `add` refuses until
 *   the first connection is made.
 *
 * The API therefore starts with Redis stopped, and the queue starts working
 * by itself when Redis comes up.
 */
export class WorkQueue<Item> {
  private readonly queue: Queue;
  private ready = false;

  /**
   * `tries` is how many times an item is tried in all. `firstWaitMs` is the
   * wait before the second try; it doubles each time (BullMQ's "exponential"
   * wait). `onTrouble` is called for every connection error: pass
   * `createQueueTroubleLogger`.
   *
   * `ceiling` is the most items of this queue that are in work at the same
   * moment, over all worker programs together (BullMQ's "global
   * concurrency"). The queue keeps the number in Redis, and it is set anew
   * each time a program connects, so a changed number takes hold at the
   * next start. Without it only each worker's own number limits the queue.
   */
  constructor(
    private readonly name: string,
    redisUrl: string,
    onTrouble: (error: Error) => void,
    options: { tries: number; firstWaitMs: number; ceiling?: number },
  ) {
    this.queue = new Queue(name, {
      connection: { url: redisUrl, enableOfflineQueue: false },
      defaultJobOptions: {
        // Every work item has a retry limit. An item whose handler throws is
        // tried again after a wait, then it is failed.
        attempts: options.tries,
        backoff: { type: "exponential", delay: options.firstWaitMs },
        // BullMQ keeps every finished item forever unless told otherwise.
        // The last 1,000 done and 5,000 failed are kept, for looking at.
        removeOnComplete: 1000,
        removeOnFail: 5000,
      },
    });

    // Without a listener, an error event would stop the whole program.
    this.queue.on("error", onTrouble);

    const report = (error: unknown) =>
      onTrouble(error instanceof Error ? error : new Error(String(error)));

    this.queue.waitUntilReady().then(() => {
      this.ready = true;
      if (options.ceiling !== undefined) {
        this.queue.setGlobalConcurrency(options.ceiling).catch(report);
      }
    }, report);
  }

  /**
   * Adds one item and returns the ID the queue gave it. With `delayMs` the
   * item is kept aside for that long before any worker may take it.
   *
   * With `id` the item gets that ID and not one the queue makes. The queue
   * holds an ID once: adding a second item under an ID it still knows (the
   * item is waiting, running, or among the finished ones it keeps) adds
   * nothing, and the first item's ID is answered. That is how the same piece
   * of work is never queued twice. An ID must not hold a colon.
   */
  async add(item: Item, options?: { delayMs?: number; id?: string }): Promise<string> {
    if (!this.ready) throw new QueueUnavailableError();

    try {
      const queued = await this.queue.add(this.name, item, {
        delay: options?.delayMs,
        jobId: options?.id,
      });
      if (!queued.id) throw new Error("The queue gave the item no ID");
      return queued.id;
    } catch (error) {
      throw new QueueUnavailableError({ cause: error });
    }
  }

  /**
   * Adds many items in one call to Redis, each under its own ID. As with
   * `add`, an ID the queue still knows adds nothing, so the same list added
   * twice queues every item once.
   *
   * `turn` is an item's number in the queue (BullMQ's `priority`): the
   * queue hands out the lowest number first, and equal numbers in the order
   * they arrived. An item keeps its number when it is put aside or tried
   * again.
   *
   * When it fails, some of the items may have been taken. The caller must
   * be safe against that: its items do nothing when their work was called
   * off.
   */
  async addMany(entries: { item: Item; id: string; turn?: number }[]): Promise<void> {
    if (!this.ready) throw new QueueUnavailableError();
    if (entries.length === 0) return;

    try {
      await this.queue.addBulk(
        entries.map((entry) => ({
          name: this.name,
          data: entry.item,
          opts: { jobId: entry.id, priority: entry.turn },
        })),
      );
    } catch (error) {
      throw new QueueUnavailableError({ cause: error });
    }
  }

  close(): Promise<void> {
    return this.queue.close();
  }
}

// ---------------------------------------------------------------------------
// The requirements queue
// ---------------------------------------------------------------------------

/** The name of the requirements queue. In Redis its keys start with `bull:requirements:`. */
export const REQUIREMENTS_QUEUE_NAME = "requirements";

/**
 * What a requirements work item carries: one draft for one job. IDs only. The
 * job's title and description stay in Postgres, and the handler reads them by
 * the job's ID.
 *
 * - `workRunId`: the row in `work_runs` that HR sees as "Drafting...".
 * - `tenantId`: the company, taken by the API from the signed-in user.
 * - `jobId`: the job whose requirements are drafted.
 * - `requestId`: the ID of the API request that queued the item.
 * - `aiWaits`: how often the item was put aside for the pause of the AI
 *   calls. Missing until the first time; see `putAsideForAi`.
 */
export const requirementsWorkItemSchema = z.object({
  workRunId: z.uuid(),
  tenantId: z.uuid(),
  jobId: z.uuid(),
  requestId: z.uuid(),
  aiWaits: z.number().int().min(0).optional(),
});

export type RequirementsWorkItem = z.infer<typeof requirementsWorkItemSchema>;

/** A requirements work item as the worker receives it. */
export type QueuedRequirementsWorkItem = Job<RequirementsWorkItem, void, string>;

/**
 * How many times a draft is tried in all. Only trouble that a second try can
 * cure is tried again (the AI service was slow or away); see the handler.
 */
export const REQUIREMENTS_TRIES = 3;

/** The wait before the second try. It doubles: 2 seconds, then 4. */
const REQUIREMENTS_FIRST_WAIT_MS = 2000;

/**
 * How many drafts one worker works on at the same moment. A draft spends
 * nearly all its time waiting for the AI service's answer, so several side by
 * side cost the worker almost nothing. The worker fetches a sixth item only
 * when one of the five is finished. A starting number.
 */
export const REQUIREMENTS_AT_A_TIME = 5;

/** The adding side of the requirements queue, used by the API. */
export class RequirementsQueue extends WorkQueue<RequirementsWorkItem> {
  constructor(redisUrl: string, onTrouble: (error: Error) => void) {
    super(REQUIREMENTS_QUEUE_NAME, redisUrl, onTrouble, {
      tries: REQUIREMENTS_TRIES,
      firstWaitMs: REQUIREMENTS_FIRST_WAIT_MS,
    });
  }
}

/**
 * The running side of the requirements queue, used by the worker. It hands
 * each item to `run`, up to `REQUIREMENTS_AT_A_TIME` of them side by side.
 * When `run` throws, that try of the item is counted as failed.
 *
 * Unlike the adding side, a running side waits patiently: when Redis cannot
 * be reached it keeps trying to connect and carries on when Redis is back.
 */
export function createRequirementsWorker(
  redisUrl: string,
  run: (item: QueuedRequirementsWorkItem, token: string | undefined) => Promise<void>,
): Worker<RequirementsWorkItem, void, string> {
  return new Worker<RequirementsWorkItem, void, string>(REQUIREMENTS_QUEUE_NAME, run, {
    connection: { url: redisUrl },
    concurrency: REQUIREMENTS_AT_A_TIME,
  });
}

// ---------------------------------------------------------------------------
// The mail search queue
// ---------------------------------------------------------------------------

/** The name of the mail search queue. In Redis its keys start with `bull:mail-search:`. */
export const MAIL_SEARCH_QUEUE_NAME = "mail-search";

/**
 * What a mail search work item carries: one page of one search. mailsift
 * gives a list in pages, we ask for 50 emails a page, and one search is one run
 * made of one item per page. The item of a page saves its emails and then
 * queues the item of the next page, so companies take turns after every page
 * and a retry repeats one page, not the whole search.
 *
 * - `workRunId`: the row in `work_runs` that HR sees as "Searching...".
 * - `tenantId`: the company, taken by the API from the signed-in user.
 * - `jobId`: the job whose emails are listed.
 * - `requestId`: the ID of the API request that started the search.
 * - `page`: which page this is, starting at 1.
 * - `pageToken`: Gmail's mark for where this page starts, or null for the
 *   first page. It is a random code made by Gmail. It holds no email text,
 *   name or contact detail, which is why it may travel in an item beside
 *   the IDs.
 */
export const mailSearchWorkItemSchema = z.object({
  workRunId: z.uuid(),
  tenantId: z.uuid(),
  jobId: z.uuid(),
  requestId: z.uuid(),
  page: z.number().int().min(1).max(1000),
  pageToken: z.string().min(1).max(4000).nullable(),
});

export type MailSearchWorkItem = z.infer<typeof mailSearchWorkItemSchema>;

/** A mail search work item as the worker receives it. */
export type QueuedMailSearchWorkItem = Job<MailSearchWorkItem, void, string>;

/**
 * How many times one page is tried in all. Only trouble that a second try
 * can cure is tried again (mailsift or Google was away, Gmail said "slow
 * down"); see the handler.
 */
export const MAIL_SEARCH_TRIES = 3;

/**
 * The wait before the second try of a page. It doubles: 5 seconds, then 10.
 * Longer than a draft's waits, because Gmail's limit counts per minute.
 */
const MAIL_SEARCH_FIRST_WAIT_MS = 5000;

/**
 * How many pages one worker works on at the same moment. They are pages of
 * different searches: a search never has two pages running, because a page
 * is queued only when the one before it is saved. A page spends nearly all
 * its time waiting for mailsift's answer. A starting number.
 */
export const MAIL_SEARCH_AT_A_TIME = 5;

/**
 * The ID a page's item gets in the queue: its run and its page number. The
 * queue holds an ID once, so the same page of the same search is never
 * queued twice, also when the item before it runs a second time.
 */
export function mailSearchItemId(workRunId: string, page: number): string {
  return `${workRunId}-page-${page}`;
}

/**
 * The adding side of the mail search queue. The API uses it to queue the
 * first page of a search, and the worker to queue each next page.
 */
export class MailSearchQueue extends WorkQueue<MailSearchWorkItem> {
  constructor(redisUrl: string, onTrouble: (error: Error) => void) {
    super(MAIL_SEARCH_QUEUE_NAME, redisUrl, onTrouble, {
      tries: MAIL_SEARCH_TRIES,
      firstWaitMs: MAIL_SEARCH_FIRST_WAIT_MS,
    });
  }

  /** Queues one page of a search, under the ID of its run and page. */
  addPage(item: MailSearchWorkItem): Promise<string> {
    return this.add(item, { id: mailSearchItemId(item.workRunId, item.page) });
  }
}

/**
 * The running side of the mail search queue, used by the worker. It hands
 * each item to `run`, up to `MAIL_SEARCH_AT_A_TIME` of them side by side.
 */
export function createMailSearchWorker(
  redisUrl: string,
  run: (item: QueuedMailSearchWorkItem, token: string | undefined) => Promise<void>,
): Worker<MailSearchWorkItem, void, string> {
  return new Worker<MailSearchWorkItem, void, string>(MAIL_SEARCH_QUEUE_NAME, run, {
    connection: { url: redisUrl },
    concurrency: MAIL_SEARCH_AT_A_TIME,
  });
}

// ---------------------------------------------------------------------------
// The CV reading queue
// ---------------------------------------------------------------------------

/** The name of the CV reading queue. In Redis its keys start with `bull:cv-reading:`. */
export const CV_READING_QUEUE_NAME = "cv-reading";

/**
 * What a CV reading work item carries: one email of one round. HR's click
 * starts a round of up to 50 emails, and each email is an item of its own,
 * so one bad email fails alone and a retry repeats one email, not the round.
 *
 * The item takes its email the whole way by itself. Today that is one step:
 * fetch the email and save the text of its files. Later tasks add their
 * steps to the same item (the free checks, masking, the AI call). Every step
 * saves before the next one starts, so a second try goes on from the saved
 * step.
 *
 * IDs only. The email's text never travels through the queue: the handler
 * fetches it from the mailbox and saves it in Postgres.
 *
 * - `workRunId`: the round, a row in `work_runs`.
 * - `tenantId`: the company, taken by the API from the signed-in user.
 * - `jobId`: the job whose emails are read.
 * - `emailId`: the email, a row in `job_emails`.
 * - `requestId`: the ID of the API request that started the round.
 * - `aiWaits`: how often the item was put aside for the pause of the AI
 *   calls. Missing until the first time; see `putAsideForAi`.
 */
export const cvReadingWorkItemSchema = z.object({
  workRunId: z.uuid(),
  tenantId: z.uuid(),
  jobId: z.uuid(),
  emailId: z.uuid(),
  requestId: z.uuid(),
  aiWaits: z.number().int().min(0).optional(),
});

export type CvReadingWorkItem = z.infer<typeof cvReadingWorkItemSchema>;

/** A CV reading work item as the worker receives it. */
export type QueuedCvReadingWorkItem = Job<CvReadingWorkItem, void, string>;

/**
 * How many times one email is tried in all. Only trouble that a second try
 * can cure is tried again (mailsift or Google was away, Gmail said "slow
 * down", a file could not be downloaded); see the handler.
 */
export const CV_READING_TRIES = 3;

/**
 * The wait before the second try of an email. It doubles: 5 seconds, then
 * 10. As long as a search page's waits, because Gmail's limit counts per
 * minute.
 */
const CV_READING_FIRST_WAIT_MS = 5000;

/**
 * How many emails one worker works on at the same moment. An item spends
 * nearly all its time waiting for mailsift and the database, so ten side by
 * side cost the worker almost nothing. A starting number: it is looked at
 * again when a whole round, with the AI step, has been measured.
 */
export const CV_READING_AT_A_TIME = 10;

/**
 * The most emails in work at the same moment over all worker programs
 * together. Each worker program adds `CV_READING_AT_A_TIME` until this is
 * reached: one gives 10, three give 30, and a fourth adds safety and no
 * speed.
 *
 * It keeps the AI calls under the AI service's limit for our account, which
 * counts every company together. Read on 2026-12-15: 2,000,000 tokens a
 * minute; ten emails side by side use about 225,000, and about twice that
 * once a CV gets its second AI call. A starting value: it is looked at
 * again when that call is measured, when the account gets more room, and
 * when the model changes.
 */
export const CV_READING_CEILING = 30;

/**
 * The ID an email's item gets in the queue: its round and its email. The
 * queue holds an ID once, so an email is never queued twice for one round.
 *
 * The round is part of the ID for a reason. The queue goes on knowing the
 * ID of an item that failed, so under the email's ID alone a "Try again",
 * which is a new round, would add nothing (tried on 2026-12-10).
 */
export function cvReadingItemId(workRunId: string, emailId: string): string {
  return `${workRunId}-${emailId}`;
}

/**
 * The adding side of the CV reading queue. The API uses it to queue a
 * round. The worker builds one too, only so that the queue's ceiling is set
 * whichever program starts.
 */
export class CvReadingQueue extends WorkQueue<CvReadingWorkItem> {
  constructor(redisUrl: string, onTrouble: (error: Error) => void) {
    super(CV_READING_QUEUE_NAME, redisUrl, onTrouble, {
      tries: CV_READING_TRIES,
      firstWaitMs: CV_READING_FIRST_WAIT_MS,
      ceiling: CV_READING_CEILING,
    });
  }

  /**
   * Queues the emails of one round, one item each, in one call to Redis.
   *
   * Each email gets its place in the round as its number in the queue: the
   * first email 1, the second 2. The queue hands out the lowest number
   * first, so it reads every round's first email, then every round's
   * second, and so on: rounds take turns, and a round of 5 does not wait
   * behind another company's round of 50. `items` must be in the order the
   * emails are to be read, the oldest first.
   */
  addRound(items: CvReadingWorkItem[]): Promise<void> {
    return this.addMany(
      items.map((item, index) => ({
        item,
        id: cvReadingItemId(item.workRunId, item.emailId),
        turn: index + 1,
      })),
    );
  }
}

/**
 * The running side of the CV reading queue, used by the worker. It hands
 * each item to `run`, up to `CV_READING_AT_A_TIME` of them side by side.
 */
export function createCvReadingWorker(
  redisUrl: string,
  run: (item: QueuedCvReadingWorkItem, token: string | undefined) => Promise<void>,
): Worker<CvReadingWorkItem, void, string> {
  return new Worker<CvReadingWorkItem, void, string>(CV_READING_QUEUE_NAME, run, {
    connection: { url: redisUrl },
    concurrency: CV_READING_AT_A_TIME,
  });
}

// ---------------------------------------------------------------------------
// For every queue
// ---------------------------------------------------------------------------

/**
 * Thrown by a handler to say "do not try this item again". The queue fails
 * the item at once, whatever number of tries is left. It is BullMQ's own
 * error, passed on under a name that says what it is for.
 */
export { UnrecoverableError as NoMoreTriesError };

/**
 * Thrown by `putAside`, and by nothing else. It tells the queue that the
 * item was not failed and not finished: it was put aside, and comes back
 * after its wait. It is BullMQ's own error under a name that says what it
 * is for. A handler that catches errors must let this one through.
 */
export { DelayedError as PutAsideError };

/**
 * Puts a running item aside for `waitMs` and ends this run of it. The item
 * comes back by itself after the wait and is run again from the start.
 *
 * It is for an item that cannot do its work at this moment through no fault
 * of its own, such as a mailbox whose allowance for the minute is used up.
 * Being put aside is not a try: the item keeps all the tries it has left,
 * however often it is put aside (tried on 2026-12-10), and it holds no place
 * among the items a worker runs side by side while it waits.
 *
 * `token` is the second thing the queue hands a handler: the proof that
 * this worker holds the item. It never returns: it throws a `PutAsideError`,
 * which the handler must pass on to the queue.
 */
export async function putAside(
  item: Pick<Job, "moveToDelayed">,
  token: string | undefined,
  waitMs: number,
): Promise<never> {
  await item.moveToDelayed(Date.now() + waitMs, token);
  throw new DelayedError();
}

/**
 * How often one work item is put aside for the pause of the AI calls. An
 * item that meets the pause once more has waited long enough: its handler
 * stops the work, and HR starts it again later. A starting value.
 */
export const AI_WAITS_MAX = 3;

/** The most that is added at random to an item's wait for the pause. */
const AI_WAIT_SPREAD_MS = 5000;

/**
 * Puts a running item aside until the pause of the AI calls is over, and
 * counts it in the item's `aiWaits`. `waitMs` is the rest of the pause; a
 * few random seconds are added, so the items that were turned away together
 * do not all come back in the same moment.
 *
 * As with `putAside` it is not a try, and it never returns: it throws a
 * `PutAsideError`, which the handler must pass on to the queue. The handler
 * calls it only while the item's `aiWaits` is below `AI_WAITS_MAX`.
 */
export async function putAsideForAi<Item extends { aiWaits?: number }>(
  item: Pick<Job<Item, void, string>, "data" | "updateData" | "moveToDelayed">,
  token: string | undefined,
  waitMs: number,
): Promise<never> {
  await item.updateData({ ...item.data, aiWaits: (item.data.aiWaits ?? 0) + 1 });
  return putAside(item, token, waitMs + Math.floor(Math.random() * AI_WAIT_SPREAD_MS));
}

/**
 * Whether a failed item will not be tried again. The worker's "failed" event
 * fires after every try, so this tells the last one from the others.
 *
 * Two ways to be final (both tried on 2026-11-24):
 * - the tries are used up: `attemptsMade` has reached the allowed number;
 * - the queue gave up on the item, which it reports with an
 *   `UnrecoverableError` whatever the number of tries. See `isWorkerLost`.
 */
export function isFinalFailure(item: Pick<Job, "attemptsMade" | "opts">, error: Error): boolean {
  if (error instanceof UnrecoverableError || error.name === "UnrecoverableError") return true;
  return item.attemptsMade >= (item.opts.attempts ?? 1);
}

/**
 * Whether the queue gave up on an item because its worker died twice.
 *
 * A worker holds a 30-second lock on the item it runs and renews it while it
 * lives. When a worker is killed, the lock runs out and the item is taken
 * back, once. That does not count as a try. If the item's worker dies a
 * second time, the next worker to pick the item up is told it failed with
 * this message, and the handler is not run.
 */
export function isWorkerLost(error: Error): boolean {
  return error.message.includes("stalled more than allowable limit");
}

/** How long the trouble logger stays quiet after one line. */
const QUIET_MS = 30_000;

/**
 * A listener for a queue's or a worker's connection errors. While Redis is
 * down the same error arrives every second or so, so it logs one line and
 * then stays quiet for 30 seconds.
 *
 * These errors are about the connection (for example ECONNREFUSED), not about
 * an item, so they hold no company data.
 */
export function createQueueTroubleLogger(logger: Logger): (error: Error) => void {
  let quietUntil = 0;

  return (error) => {
    const now = Date.now();
    if (now < quietUntil) return;
    quietUntil = now + QUIET_MS;

    const code = (error as { code?: unknown }).code;
    logger.warn("The work queue cannot reach Redis. It keeps trying.", {
      errorName: error.name,
      errorCode: typeof code === "string" ? code : undefined,
      errorMessage: error.message,
    });
  };
}
