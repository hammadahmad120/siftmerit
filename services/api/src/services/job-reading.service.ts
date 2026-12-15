import {
  closeReadingRoundIfDone,
  CV_READING_EMPTY_ROUND_AFTER_MS,
  CV_READING_ROUND_SIZE,
  CV_READING_STALE_AFTER_MS,
  QueueUnavailableError,
  sameMailboxAddress,
  stopReadingRound,
  WorkRunAlreadyActiveError,
  type CvReadingQueue,
  type EmailReadingCounts,
  type EmailReadingStatus,
  type JobEmailCouldNotRead,
  type JobEmailResultRow,
  type JobEmailRepository,
  type JobRepository,
  type JobRow,
  type MailboxConnectionRepository,
  type WorkRunError,
  type WorkRunRepository,
  type WorkRunRow,
} from "@siftmerit/core";
import { z } from "zod";
import { toEmailDetails, type EmailDetailsView } from "../lib/email-details.js";
import { ConflictError, NotFoundError, ServiceUnavailableError } from "../lib/errors.js";

/**
 * What a caller sends with "Try again": `emailId` for one failed email, or
 * nothing for every failed email of the job. The company and the job are not
 * part of it: the company comes from the sign-in check and the job from the
 * address.
 */
export const tryAgainRequestSchema = z.object({
  emailId: z.uuid().nullable().optional(),
});

/** What a caller sends with "Read it anyway": the one email of the "Not a CV" list it is for. */
export const readAnywayRequestSchema = z.object({
  emailId: z.uuid(),
});

/**
 * Where a job's newest round stands, as the page shows it.
 *
 *   running  its emails are being read
 *   stopped  it is unfinished and has not moved for five minutes: the worker
 *            is away. It goes on by itself when the worker is back; nothing
 *            can be started meanwhile
 *   done     every email of it has its result, or has failed alone
 *   failed   it was stopped as a whole; `error` says why
 */
export type ReadingRoundView = {
  id: string;
  status: "running" | "stopped" | "done" | "failed";
  /** Why the round was stopped as a whole, as a short fixed word. Null unless it failed. */
  error: WorkRunError | null;
  createdAt: string;
  finishedAt: string | null;
};

/** What the CV reading step shows for one job. */
export type JobReadingView = {
  /**
   * The job's emails that are in, by how far their reading got. Left-out
   * emails are not counted: HR took them out of the reading.
   */
  counts: {
    /** All of them. */
    in: number;
    /** Not read yet: the next round takes the oldest of these. */
    waiting: number;
    /** Picked by the round that is running. */
    queued: number;
    /**
     * The text of their files is saved, and the AI step is still to come.
     * While a round runs these are in work; outside a round they are left
     * over, and the next round takes them too.
     */
    fetched: number;
    /** Failed on every try. HR tries them again. */
    failed: number;
    /** No longer in the mailbox. A result, not a failure. */
    notInMailbox: number;
    /** Fetched, and none of their files has text. A result, and final. */
    couldNotRead: number;
    /** Read by the AI as a CV: each is a candidate of the job. A result, and final. */
    candidates: number;
    /** Read by the AI, and no CV. A result, and final. */
    notACv: number;
    /** An older CV of an applicant whose newer CV was read. A result, and final. */
    duplicates: number;
  };
  /** The job's newest round, or null when none was ever started. */
  round: ReadingRoundView | null;
  /** The most emails one round takes. */
  roundSize: number;
};

/** How many emails of a list of the step one call gives. */
export const READING_LIST_PAGE_SIZE = 50;

/**
 * The lists of the CV reading step, by the word a caller asks for one with.
 * Each is the job's emails that stand at these reading statuses.
 *
 *   not_a_cv        the AI read its files and none is a CV
 *   duplicates      an older email of an applicant whose newer CV was read
 *   could_not_read  none of its files has text, or it is gone from the mailbox
 *   failed          it was tried three times and failed each time
 */
const READING_LISTS = {
  not_a_cv: ["not_a_cv"],
  duplicates: ["duplicate"],
  could_not_read: ["could_not_read", "not_in_mailbox"],
  failed: ["failed"],
} as const satisfies Record<string, readonly EmailReadingStatus[]>;

export type ReadingList = keyof typeof READING_LISTS;

/**
 * Which list a caller asks for, and which slice of it: `offset` is how many
 * emails the page shows already. Both come from the address, as text.
 */
export const readingListQuerySchema = z.object({
  list: z.enum(["not_a_cv", "duplicates", "could_not_read", "failed"]),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});

const COULD_NOT_READ_REASONS: readonly JobEmailCouldNotRead[] = [
  "no_text",
  "broken",
  "too_big",
  "no_file",
];

/** One email of a list, as the popup shows it. */
export type ReadingEmailView = {
  id: string;
  receivedAt: string;
  /**
   * Why, as a short fixed word; the page has the words for HR. Null on the
   * lists that need none, "Not a CV" and "Duplicates".
   *
   * Could not be read:
   *   no_text         no text in its file, such as a scanned page
   *   broken          its file could not be opened
   *   too_big         its file is over the mail reader's size limit
   *   no_file         it has no PDF and no Word file
   *   not_in_mailbox  it is no longer in the mailbox
   *
   * Had a problem: the email's own failure word, such as `ai_failed`.
   */
  reason: string | null;
} & EmailDetailsView;

export type ReadingEmailsView = {
  emails: ReadingEmailView[];
  /** Hand it back as `offset` to get the next emails. Null when these were the last. */
  nextOffset: number | null;
};

function reasonOf(row: JobEmailResultRow): string | null {
  if (row.reading_status === "not_in_mailbox") return "not_in_mailbox";
  if (row.reading_status === "could_not_read") {
    // A word this code does not know is shown as the most general reason.
    return COULD_NOT_READ_REASONS.find((word) => word === row.reading_error) ?? "broken";
  }
  if (row.reading_status === "failed") return row.reading_error ?? "work_failed";
  return null;
}

function toReadingEmailView(mailboxAddress: string | null, row: JobEmailResultRow): ReadingEmailView {
  return {
    id: row.id,
    receivedAt: row.received_at,
    reason: reasonOf(row),
    ...toEmailDetails(mailboxAddress, {
      sender: row.sender,
      messageId: row.message_id,
      fileNames: row.file_names ?? [],
    }),
  };
}

/**
 * Why a click started nothing.
 *
 *   round_running    a round of this job is being read
 *   round_stopped    a round of this job stopped moving and is not over
 *   nothing_to_read  no email of the kind asked for: none waits, none failed,
 *                    or the email named is not on its list any more
 */
export type NotStartedReason = "round_running" | "round_stopped" | "nothing_to_read";

export type StartReadingAnswer =
  | { started: true; emails: number; reading: JobReadingView }
  | { started: false; reason: NotStartedReason; reading: JobReadingView };

const UNFINISHED = new Set(["waiting", "running"]);

function toRoundView(row: WorkRunRow, now: number): ReadingRoundView {
  let status: ReadingRoundView["status"];
  if (row.status === "done") status = "done";
  else if (row.status === "failed") status = "failed";
  else status = now - Date.parse(row.updated_at) > CV_READING_STALE_AFTER_MS ? "stopped" : "running";

  return {
    id: row.id,
    status,
    error: row.status === "failed" ? row.error : null,
    createdAt: row.created_at,
    finishedAt: row.finished_at,
  };
}

function toView(counts: EmailReadingCounts, round: WorkRunRow | null): JobReadingView {
  return {
    counts: {
      in:
        counts.waiting +
        counts.queued +
        counts.fetched +
        counts.failed +
        counts.not_in_mailbox +
        counts.could_not_read +
        counts.candidate +
        counts.not_a_cv +
        counts.duplicate,
      waiting: counts.waiting,
      queued: counts.queued,
      fetched: counts.fetched,
      failed: counts.failed,
      notInMailbox: counts.not_in_mailbox,
      couldNotRead: counts.could_not_read,
      candidates: counts.candidate,
      notACv: counts.not_a_cv,
      duplicates: counts.duplicate,
    },
    round: round ? toRoundView(round, Date.now()) : null,
    roundSize: CV_READING_ROUND_SIZE,
  };
}

function jobNotFound(): NotFoundError {
  return new NotFoundError("This job does not exist.", "job_not_found");
}

/**
 * The rules for reading a job's emails: the rounds HR starts.
 *
 * A round is up to 50 emails, one work item each. The worker fetches each
 * email and saves the text of its files. A job reads one round at a time.
 *
 * Nothing here asks the mailbox: a round is picked from our own list of the
 * job's emails, and every item fetches its own email. So a click answers at
 * once.
 *
 * This is a workflow action. The button on the CV reading step calls it, and
 * the chat agent's tool will call the same function.
 */
export class JobReadingService {
  constructor(
    private readonly jobs: JobRepository,
    private readonly jobEmails: JobEmailRepository,
    private readonly workRuns: WorkRunRepository,
    private readonly connections: MailboxConnectionRepository,
    private readonly queue: CvReadingQueue,
  ) {}

  /**
   * How a job's reading stands: the counts and the newest round. A job that
   * is not the company's: not found.
   */
  async get(tenantId: string, jobId: string): Promise<JobReadingView> {
    if (!z.uuid().safeParse(jobId).success) throw jobNotFound();

    const job = await this.jobs.findById(tenantId, jobId);
    if (!job) throw jobNotFound();
    return this.view(tenantId, job);
  }

  /**
   * One list of the CV reading step: the job's emails that are in and ended
   * that way, oldest first, 50 a call. It only reads. A job that is not the
   * company's: not found.
   *
   * One email more than a page is asked for, to know whether more follow.
   */
  async listEmails(
    tenantId: string,
    jobId: string,
    list: ReadingList,
    offset: number,
  ): Promise<ReadingEmailsView> {
    if (!z.uuid().safeParse(jobId).success) throw jobNotFound();

    const job = await this.jobs.findById(tenantId, jobId);
    if (!job) throw jobNotFound();

    const rows = await this.jobEmails.listByReadingStatus(
      tenantId,
      job.id,
      READING_LISTS[list],
      offset,
      READING_LIST_PAGE_SIZE + 1,
    );
    const shown = rows.slice(0, READING_LIST_PAGE_SIZE);
    return {
      emails: shown.map((row) => toReadingEmailView(job.mailbox_address, row)),
      nextOffset: rows.length > READING_LIST_PAGE_SIZE ? offset + shown.length : null,
    };
  }

  /** Starts a round of the oldest emails that wait. */
  start(tenantId: string, requestId: string, jobId: string): Promise<StartReadingAnswer> {
    return this.startRound(tenantId, requestId, jobId, { from: "waiting" });
  }

  /**
   * Starts a round of failed emails: the one named, or the oldest of all
   * that failed. A try again is a round like any other, so it cannot run
   * beside another round of the job.
   */
  tryAgain(
    tenantId: string,
    requestId: string,
    jobId: string,
    emailId: string | null,
  ): Promise<StartReadingAnswer> {
    return this.startRound(tenantId, requestId, jobId, { from: "failed", emailId });
  }

  /**
   * "Read it anyway": starts a round of one email that the AI called "not a
   * CV", with HR's word that it is one. The word is saved on the email with
   * `userId`, the user who clicked, and the AI is told. It costs one AI
   * call, which is why it starts only from HR's own click. A round like any
   * other: it cannot run beside another round of the job.
   */
  readAnyway(
    tenantId: string,
    userId: string,
    requestId: string,
    jobId: string,
    emailId: string,
  ): Promise<StartReadingAnswer> {
    return this.startRound(tenantId, requestId, jobId, { from: "not_a_cv", emailId, userId });
  }

  /**
   * The newest round and the counts. Before they are read, a round that was
   * left behind with no queued email is closed; see `closeRoundLeftEmpty`.
   */
  private async view(tenantId: string, job: JobRow): Promise<JobReadingView> {
    let round = await this.workRuns.findNewestForJob(tenantId, job.id, "cv_reading");
    if (round && (await this.closeRoundLeftEmpty(tenantId, round))) {
      round = await this.workRuns.findNewestForJob(tenantId, job.id, "cv_reading");
    }
    const counts = await this.jobEmails.readingCounts(tenantId, job.id);
    return toView(counts, round);
  }

  /**
   * Closes an unfinished round that has no email in work (none queued, and
   * none fetched and waiting for its AI step), and answers whether it did.
   *
   * A round's steps are separate statements. A program that dies between
   * two of them can leave a round that says "running" with nothing left to
   * run: the API after saving the round's row and before marking its
   * emails, or an item after saving its email and before closing the round.
   * Such a round would keep the button off for ever, so it is closed here,
   * by the next look at the job's reading or the next start.
   *
   * A round younger than a minute is left alone: a round that is just being
   * started has no queued email yet.
   */
  private async closeRoundLeftEmpty(tenantId: string, round: WorkRunRow): Promise<boolean> {
    if (!UNFINISHED.has(round.status)) return false;
    if (Date.now() - Date.parse(round.created_at) < CV_READING_EMPTY_ROUND_AFTER_MS) return false;
    return closeReadingRoundIfDone(
      { jobEmails: this.jobEmails, workRuns: this.workRuns },
      tenantId,
      round.id,
    );
  }

  /**
   * Starts a round. In order:
   *
   * 1. The job must be the company's and open, and the mailbox the job's
   *    emails were listed from must be connected and readable. An item
   *    would find the same, so this only tells HR at once.
   * 2. A job reads one round at a time. While a round is unfinished nothing
   *    is started: neither beside a round that is moving, nor beside one
   *    that stopped moving. A stopped round is not closed here; it goes on
   *    when the worker is back.
   * 3. The emails are picked from our own list: the oldest that are in and
   *    still to be read (they wait, or stopped at "fetched" because their
   *    item was lost), or failed, or the one email HR named. The mailbox is
   *    not asked.
   * 4. The round's row is saved. The database allows a job one unfinished
   *    round: of two clicks at the same moment one row is refused, and that
   *    click starts nothing.
   * 5. The picked emails are marked queued, by one statement that looks
   *    again whether each is still in and still as it was picked. Only the
   *    emails it marked are read: one HR left out a moment ago is passed
   *    over.
   * 6. One work item per marked email is queued. An item carries IDs only.
   * 7. If queuing fails, the round is stopped: its emails wait again, and
   *    the round does not say "running" for work that will never come.
   *
   * A start that was turned down by 2, 3 or 4 is not an error: the answer
   * says `started: false` with the reason and the state as it is.
   */
  private async startRound(
    tenantId: string,
    requestId: string,
    jobId: string,
    pick:
      | { from: "waiting" }
      | { from: "failed"; emailId: string | null }
      | { from: "not_a_cv"; emailId: string; userId: string },
  ): Promise<StartReadingAnswer> {
    if (!z.uuid().safeParse(jobId).success) throw jobNotFound();

    const [job, connection, newest] = await Promise.all([
      this.jobs.findById(tenantId, jobId),
      this.connections.find(tenantId),
      this.workRuns.findNewestForJob(tenantId, jobId, "cv_reading"),
    ]);
    if (!job) throw jobNotFound();
    if (job.status !== "open") {
      throw new ConflictError(
        "This job is not open. Confirm its requirements first.",
        "job_not_open",
      );
    }
    if (!connection) {
      throw new ConflictError("No mailbox is connected.", "mailbox_not_connected");
    }
    if (connection.status === "reconnect_needed") {
      throw new ConflictError(
        "Access to the mailbox has ended. Reconnect it in Settings.",
        "mailbox_access_ended",
      );
    }
    if (
      job.mailbox_address !== null &&
      !sameMailboxAddress(job.mailbox_address, connection.email_address)
    ) {
      throw new ConflictError(
        "This job's emails were listed from another mailbox.",
        "mailbox_differs",
      );
    }

    const notStarted = async (reason: NotStartedReason): Promise<StartReadingAnswer> => ({
      started: false,
      reason,
      reading: await this.view(tenantId, job),
    });

    if (newest && UNFINISHED.has(newest.status)) {
      const closed = await this.closeRoundLeftEmpty(tenantId, newest);
      if (!closed) {
        const stopped = Date.now() - Date.parse(newest.updated_at) > CV_READING_STALE_AFTER_MS;
        return notStarted(stopped ? "round_stopped" : "round_running");
      }
    }

    // One email that HR named, or the oldest of the kind.
    let picked: string[];
    if (pick.from === "not_a_cv") picked = [pick.emailId];
    else if (pick.from === "failed" && pick.emailId) picked = [pick.emailId];
    else picked = await this.jobEmails.findOldest(tenantId, jobId, pick.from, CV_READING_ROUND_SIZE);
    if (picked.length === 0) return notStarted("nothing_to_read");

    let run: WorkRunRow;
    try {
      run = await this.workRuns.insert(tenantId, "cv_reading", jobId);
    } catch (error) {
      // Another click saved its round in the same moment.
      if (error instanceof WorkRunAlreadyActiveError) return notStarted("round_running");
      throw error;
    }

    const rounds = { jobEmails: this.jobEmails, workRuns: this.workRuns };

    let marked: string[];
    try {
      marked = await this.jobEmails.markQueued(
        tenantId,
        jobId,
        run.id,
        picked,
        pick.from,
        // HR's word "this is a CV" is saved in the same statement.
        pick.from === "not_a_cv" ? pick.userId : undefined,
      );
    } catch (error) {
      // The round has a row and no email. It is ended, so it does not keep the button off.
      await stopReadingRound(rounds, tenantId, run.id, "work_failed");
      throw error;
    }
    if (marked.length === 0) {
      // Every picked email changed in between: left out, or not failed any more.
      await this.workRuns.markDone(tenantId, run.id);
      return notStarted("nothing_to_read");
    }

    // In the order they were picked, the oldest first: the queue gives each
    // email its place in the round as its number. The database answers the
    // marked emails in no fixed order.
    const wasMarked = new Set(marked);
    const inOrder = picked.filter((emailId) => wasMarked.has(emailId));

    try {
      await this.queue.addRound(
        inOrder.map((emailId) => ({ workRunId: run.id, tenantId, jobId, emailId, requestId })),
      );
    } catch (error) {
      // Some items may have been taken before the queue failed. Each finds
      // its email no longer queued for the round, and does nothing.
      await stopReadingRound(
        rounds,
        tenantId,
        run.id,
        error instanceof QueueUnavailableError ? "queue_unavailable" : "work_failed",
      );
      if (error instanceof QueueUnavailableError) {
        throw new ServiceUnavailableError(
          "The work queue cannot be reached. Try again in a moment.",
          "queue_unavailable",
        );
      }
      throw error;
    }

    return { started: true, emails: marked.length, reading: await this.view(tenantId, job) };
  }
}
