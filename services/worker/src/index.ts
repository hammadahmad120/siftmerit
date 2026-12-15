import {
  CandidateRepository,
  closeReadingRoundIfDone,
  createAiCaller,
  createAiPause,
  createCompanyMailboxes,
  createCvReadingWorker,
  createLogger,
  createMailSearchWorker,
  createMailSpeedGuard,
  createQueueTroubleLogger,
  createRequirementsWorker,
  createSecretClient,
  CV_READING_QUEUE_NAME,
  CvReadingQueue,
  cvReadingWorkItemSchema,
  isFinalFailure,
  isWorkerLost,
  JobEmailRepository,
  JobRepository,
  JobRequirementRepository,
  MAIL_SEARCH_QUEUE_NAME,
  MailboxConnectionRepository,
  MailSearchQueue,
  mailSearchWorkItemSchema,
  REQUIREMENTS_QUEUE_NAME,
  requirementsWorkItemSchema,
  WorkRunRepository,
  type Logger,
} from "@siftmerit/core";
import { loadEnv } from "./config/env.js";
import { runCvReadingWorkItem } from "./handlers/cv-reading.handler.js";
import { runMailSearchWorkItem } from "./handlers/mail-search.handler.js";
import { runRequirementsWorkItem } from "./handlers/requirements.handler.js";

/** The IDs every work item carries, whatever its queue. */
type ItemIds = { workRunId: string; requestId: string; tenantId: string };

/** The part of a queue's listener (BullMQ's `Worker`) that `watch` and the clean stop use. */
type Listener = {
  on(event: "ready", listener: () => void): unknown;
  on(event: "error", listener: (error: Error) => void): unknown;
  on(
    event: "failed",
    listener: (
      item: { id?: string; data: unknown; attemptsMade: number; opts: { attempts?: number } } | undefined,
      error: Error,
    ) => void,
  ): unknown;
  close(): Promise<void>;
};

/**
 * Puts the same three listeners on a queue's listener: connected, connection
 * trouble, and a try that failed. `readIds` checks an item's shape and gives
 * back its IDs, or null for an item of the wrong shape.
 *
 * `onFailedForGood` is what an item that failed for good means in Postgres.
 * Without it the item's run is marked failed: right for a queue where one
 * item is the whole piece of work, or the link every later item hangs on (a
 * draft, a page of a search). A queue whose run is made of many items side
 * by side passes its own: there one failed item must not fail the run.
 */
function watch<Ids extends ItemIds>(
  listener: Listener,
  queue: string,
  readIds: (data: unknown) => Ids | null,
  deps: { logger: Logger; workRuns: WorkRunRepository },
  onFailedForGood?: (ids: Ids, workerLost: boolean) => Promise<unknown>,
): void {
  const { logger, workRuns } = deps;

  // Connected, or connected again after Redis was away.
  listener.on("ready", () => {
    logger.info("Worker connected to Redis. Waiting for work items.", { queue });
  });

  // Connection trouble. Without this listener an error would stop the worker.
  listener.on("error", createQueueTroubleLogger(logger));

  // A try that failed. This fires after every try, not only the last one.
  // `item` is missing only when the queue lost track of it, which should not
  // happen. The line holds IDs and the error, never the item's content. The
  // IDs inside the item are logged only when the item has the right shape: an
  // item with the wrong shape could hold anything in those fields.
  listener.on("failed", (item, error) => {
    const ids = item ? readIds(item.data) : null;
    const final = item ? isFinalFailure(item, error) : true;

    logger.error(final ? "work item failed for good" : "work item failed, it will be tried again", {
      queue,
      workItemId: item?.id,
      ...(ids ?? {}),
      attempt: item?.attemptsMade,
      allowed: item?.opts.attempts,
      errorName: error.name,
      errorMessage: error.message,
    });

    // Making sure Postgres says "failed" when the item is failed for good.
    // After an ordinary last try the handler has already done this and the
    // call below changes nothing. It matters when the queue gave up on an
    // item whose worker died twice: then no handler ran, and this is the only
    // place that learns of it.
    if (final && ids) {
      const workerLost = isWorkerLost(error);
      const marked = onFailedForGood
        ? onFailedForGood(ids, workerLost)
        : workRuns.markFailed(ids.tenantId, ids.workRunId, workerLost ? "worker_lost" : "work_failed");
      marked.catch((updateError: unknown) => {
        logger.error("a work item that failed for good could not be marked in Postgres", {
          queue,
          workItemId: item?.id,
          ...ids,
          errorName: updateError instanceof Error ? updateError.name : "unknown",
          errorMessage: updateError instanceof Error ? updateError.message : undefined,
        });
      });
    }
  });
}

function start() {
  const env = loadEnv();
  const logger = createLogger({
    service: "worker",
    level: env.LOG_LEVEL,
    style: env.NODE_ENV === "production" ? "json" : "readable",
  });

  // The worker saves the status of every run in Postgres, where the screens
  // read it. It uses the secret key, so each repository filters by the company.
  const db = createSecretClient(env);
  const workRuns = new WorkRunRepository(db);

  const jobs = new JobRepository(db);

  // The pause of the AI calls: a note in Redis that every worker program
  // reads before an AI call and writes when the AI service says "slow down".
  const aiPause = createAiPause({
    redisUrl: env.REDIS_URL,
    onTrouble: createQueueTroubleLogger(logger),
  });

  // The one AI caller of this program: every AI call the worker makes goes
  // through it, so each is checked and written to the cost log.
  const ai = createAiCaller({ db, env, logger, pause: aiPause });

  // What a requirements draft needs: the AI caller, the job it reads and the
  // list it saves.
  const draft = {
    ai,
    jobs,
    requirements: new JobRequirementRepository(db),
  };

  // What a mail search needs: the job it reads, the list it adds to, and the
  // companies' mailboxes. Nothing is asked of Google or mailsift at start, so
  // the worker starts when either is down. This worker keeps passes of its
  // own in memory; it looks at a company's mailbox row before every mail
  // call, so a mailbox that was disconnected is not read with a kept pass.
  const connections = new MailboxConnectionRepository(db);
  const jobEmails = new JobEmailRepository(db);
  // One set of mailboxes for every queue, so a company has one pass in this
  // program, not one per kind of work.
  const mailboxes = createCompanyMailboxes({ connections, env, logger });
  const search = { jobs, jobEmails, connections, mailboxes, logger };

  // What reading an email needs: the job and the email it reads, the round
  // it belongs to, and the same mailboxes.
  //
  // And the speed guard: a counter in Redis that keeps the reading of one
  // company's mailbox under Gmail's allowance for a minute. The search and
  // the reading both ask it before a mail call, so they share one count.
  const speed = createMailSpeedGuard({
    redisUrl: env.REDIS_URL,
    onTrouble: createQueueTroubleLogger(logger),
  });
  //
  // And for the AI step that follows the fetch: the AI caller, and the
  // candidates the answers are saved as.
  const candidates = new CandidateRepository(db);
  const reading = { jobs, jobEmails, connections, mailboxes, workRuns, logger, speed, ai, candidates };

  // The adding side of the mail search queue. The worker needs it too: the
  // item of one page queues the item of the next. When Redis is away, adding
  // fails at once, that try of the page fails, and the queue repeats it.
  const mailSearchQueue = new MailSearchQueue(env.REDIS_URL, createQueueTroubleLogger(logger));

  // The CV reading queue has a ceiling: the most emails in work at the same
  // moment over all worker programs. The queue object sets it in Redis when
  // it connects, so the worker builds one although it adds no item to it.
  const cvReadingQueue = new CvReadingQueue(env.REDIS_URL, createQueueTroubleLogger(logger));

  // The worker listens to its queues. This is what keeps the program running:
  // it waits for the next work item for as long as it lives. Each queue has
  // its own listener, so a slow queue never holds up another.
  const requirementsListener = createRequirementsWorker(env.REDIS_URL, (item, token) =>
    runRequirementsWorkItem(item, token, { logger, workRuns, draft }),
  );
  const mailSearchListener = createMailSearchWorker(env.REDIS_URL, (item, token) =>
    runMailSearchWorkItem(item, token, { logger, workRuns, queue: mailSearchQueue, search, speed }),
  );
  const cvReadingListener = createCvReadingWorker(env.REDIS_URL, (item, token) =>
    runCvReadingWorkItem(item, token, reading),
  );

  watch(
    requirementsListener,
    REQUIREMENTS_QUEUE_NAME,
    (data) => {
      const checked = requirementsWorkItemSchema.safeParse(data);
      if (!checked.success) return null;
      const { workRunId, requestId, tenantId } = checked.data;
      return { workRunId, requestId, tenantId };
    },
    { logger, workRuns },
  );
  watch(
    mailSearchListener,
    MAIL_SEARCH_QUEUE_NAME,
    (data) => {
      const checked = mailSearchWorkItemSchema.safeParse(data);
      if (!checked.success) return null;
      const { workRunId, requestId, tenantId } = checked.data;
      return { workRunId, requestId, tenantId };
    },
    { logger, workRuns },
  );

  watch(
    cvReadingListener,
    CV_READING_QUEUE_NAME,
    (data) => {
      const checked = cvReadingWorkItemSchema.safeParse(data);
      return checked.success ? checked.data : null;
    },
    { logger, workRuns },
    // A round is made of many emails side by side, so an item that failed
    // for good fails its own email and never the round. Then the round is
    // closed if that email was its last one.
    async (ids, workerLost) => {
      await jobEmails.markReadingFailed(
        ids.tenantId,
        ids.jobId,
        ids.workRunId,
        ids.emailId,
        workerLost ? "worker_lost" : "work_failed",
      );
      await closeReadingRoundIfDone(reading, ids.tenantId, ids.workRunId);
    },
  );

  const listeners: Listener[] = [requirementsListener, mailSearchListener, cvReadingListener];

  logger.info("Worker started", {
    queues: [REQUIREMENTS_QUEUE_NAME, MAIL_SEARCH_QUEUE_NAME, CV_READING_QUEUE_NAME],
  });

  // A clean stop. Ctrl+C sends SIGINT; a restart after a file change, or a
  // hosting service stopping the program, sends SIGTERM. The worker takes no
  // new item, lets the ones it is running finish, and only then ends. A
  // second signal ends it at once, for when Redis is away and the stop cannot
  // finish.
  let stopping = false;
  const stop = (signal: string) => {
    if (stopping) {
      logger.warn("Worker stopped at once. A running work item may be left unfinished.", { signal });
      process.exit(1);
    }
    stopping = true;
    logger.info("Worker stopping. Running work items are finished first.", { signal });
    Promise.all(listeners.map((listener) => listener.close()))
      // Only when no item is running any more: a page that is finishing may
      // still queue its next page.
      .then(() => mailSearchQueue.close())
      .then(() => cvReadingQueue.close())
      .then(() => speed.close())
      .then(() => aiPause.close())
      .then(() => {
        logger.info("Worker stopped");
        process.exit(0);
      })
      .catch((error: unknown) => {
        logger.error("Worker did not stop cleanly", {
          errorName: error instanceof Error ? error.name : "unknown",
        });
        process.exit(1);
      });
  };
  process.on("SIGINT", () => stop("SIGINT"));
  process.on("SIGTERM", () => stop("SIGTERM"));
}

try {
  start();
} catch (error) {
  // The logger may not exist yet (a bad setting stops us before it is built),
  // so this one message is printed directly.
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
