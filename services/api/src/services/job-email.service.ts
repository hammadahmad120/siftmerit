import {
  JOB_EMAIL_SUBJECT_MAX,
  MAIL_SEARCH_MAX_PAGES,
  MAIL_SEARCH_PAGE_SIZE,
  MAIL_SEARCH_STALE_AFTER_MS,
  mailSearchStart,
  QueueUnavailableError,
  sameMailboxAddress,
  senderAddress,
  senderName,
  WorkRunAlreadyActiveError,
  type JobEmailGroupRow,
  type JobEmailInGroupRow,
  type JobEmailRepository,
  type JobRepository,
  type JobRow,
  type MailboxConnectionRepository,
  type MailboxConnectionRow,
  type MailSearchQueue,
  type WorkRunRepository,
  type WorkRunRow,
} from "@siftmerit/core";
import { z } from "zod";
import {
  ConflictError,
  NotFoundError,
  ServiceUnavailableError,
  ValidationError,
} from "../lib/errors.js";

/**
 * What a caller sends to start a search: the search the page was looking at
 * when the button was clicked, by its run's ID. Null, or nothing, when the
 * page showed a job that was never searched. The company and the job are not
 * part of it: the company comes from the sign-in check and the job from the
 * address.
 */
export const startSearchRequestSchema = z.object({
  seenRunId: z.uuid().nullable().optional(),
});

/** How many lines, and how many emails of an opened line, one call gives. */
export const JOB_EMAIL_LIST_PAGE = 50;

/** The longest word HR may search the list for. */
export const JOB_EMAIL_SEARCH_MAX = 100;

/**
 * The longest cursor a caller may send. A cursor holds a cleaned subject, and
 * a long one in a script of several bytes per letter grows when it is packed.
 */
const CURSOR_MAX = 8000;

const searchField = z.string().max(JOB_EMAIL_SEARCH_MAX).nullable().optional();
const cursorField = z.string().max(CURSOR_MAX).nullable().optional();

/**
 * What a caller sends to get the lines of a job's email list: a word to
 * search for, and the cursor of the last answer to get the lines after it.
 * Both may be left out.
 */
export const listLinesRequestSchema = z.object({
  search: searchField,
  cursor: cursorField,
});

/**
 * What a caller sends to get the emails of one line: the line's key as the
 * list of lines gave it, and the same two as above.
 */
export const listGroupEmailsRequestSchema = z.object({
  key: z.string().max(JOB_EMAIL_SUBJECT_MAX),
  search: searchField,
  cursor: cursorField,
});

/**
 * What a caller sends to leave emails out or to put them back. One of two
 * forms: one email by its ID, or a line by its key. With a line, `search` is
 * the word in the search box: the click acts on the line's emails that match
 * it, which are the ones the page shows. The company, the user and the job
 * are not part of it.
 */
export const leaveOutRequestSchema = z.union([
  z.strictObject({ emailId: z.uuid() }),
  z.strictObject({ key: z.string().max(JOB_EMAIL_SUBJECT_MAX), search: searchField }),
]);
export type LeaveOutRequest = z.infer<typeof leaveOutRequestSchema>;

/** How a "Leave out" or a "Put back" ended. */
export type LeaveOutView = {
  /** How many emails changed. 0 when they already were as asked. */
  changed: number;
  /** The subject is a left-out subject now: later mail with it is left out too. */
  subjectLeftOut: boolean;
  /** The job's emails, and how many of them are left out, after the click. */
  total: number;
  leftOut: number;
};

/** One line of a job's email list: several emails with the same subject, or one email. */
export type EmailLineView = {
  /** Names the line. Handed back to get the line's emails. */
  key: string;
  /** The subject as most of the line's emails spell it. Empty for no subject. */
  subject: string;
  /** How many emails the line holds. Under a search: how many of them match. */
  count: number;
  /** How many of them were added by the job's newest search. */
  newCount: number;
  /** When the newest of them was received. */
  newestReceivedAt: string;
  /** How many of them are left out. Equal to `count`: the whole line is left out. */
  leftOutCount: number;
  /** The line's subject is a left-out subject: later mail with it is left out too. */
  subjectLeftOut: boolean;
  /** For a line of one email: that email's ID and details. Null for a line of several. */
  email: ({ id: string } & EmailDetailsView) | null;
};

/** What a row shows of one email, beside its subject and its time. */
export type EmailDetailsView = {
  /** The sender's name, or the address when there is no name. */
  senderName: string;
  /** The sender's address, or null when the name is all there is, or the address is the name. */
  senderAddress: string | null;
  /** The names of the email's PDF and Word files. */
  fileNames: string[];
  /** Opens the email in Gmail, in the mailbox the job's list came from. Null when it cannot be made. */
  link: string | null;
};

export type EmailLinesView = {
  lines: EmailLineView[];
  /** Hand it back to get the next lines. Null when these were the last. */
  nextCursor: string | null;
};

/** One email of an opened line. */
export type GroupEmailView = {
  id: string;
  subject: string;
  receivedAt: string;
  /** Added by the job's newest search. */
  isNew: boolean;
  /** HR left it out, or it was saved left out because of its subject. */
  leftOut: boolean;
} & EmailDetailsView;

export type GroupEmailsView = {
  emails: GroupEmailView[];
  nextCursor: string | null;
};

/**
 * Where the company's mailbox stands, as it is saved. No live test is made
 * for this answer; the Settings screen does that.
 *
 *   connected      a mailbox is connected, and nothing says its access ended
 *   access_ended   Google no longer accepts the mailbox secret: reconnect it
 *   not_connected  the company has no mailbox
 */
export type MailboxStateView = "connected" | "access_ended" | "not_connected";

/** What the web app may know about a search run. The company ID is left out. */
export type MailSearchRunView = {
  id: string;
  /** `waiting`, `running`, `done` or `failed`. */
  status: string;
  /** Which try the page that runs now is on. 0 until a worker has started. */
  attempt: number;
  /** A short fixed word for why it failed, or null. */
  error: string | null;
  /** `list_capped` when the search stopped at its limit of emails, or null. */
  note: string | null;
  /**
   * The run is unfinished and has not changed for too long: nobody is working
   * on it. Decided here, with the server's clock. The next start closes it.
   */
  stuck: boolean;
  createdAt: string;
  finishedAt: string | null;
};

/** A job's email list as the Applications page shows it. */
export type JobEmailsView = {
  mailbox: {
    state: MailboxStateView;
    /** The connected mailbox's address, or null when none is connected. */
    emailAddress: string | null;
  };
  search: {
    /**
     * The mailbox this job's list came from, or null while the job has no
     * list. A job's list belongs to one mailbox.
     */
    listedFrom: string | null;
    /** The job has a list, and the mailbox connected now is another one. */
    mailboxDiffers: boolean;
    /**
     * The job's posting date is so far back that a search has to start
     * later: mail older than about a year is not searched.
     */
    olderLeftOut: boolean;
    /** The most emails one search lists. */
    maxEmails: number;
  };
  /** The job's newest search, or null when it was never searched. */
  run: MailSearchRunView | null;
  /** How many emails the job has listed, from every search so far. */
  total: number;
  /** How many of them are left out. The rest will be read. */
  leftOut: number;
  /**
   * How many emails the newest search saved already left out, because their
   * subject is one HR left out. The page says so in one sentence.
   */
  leftOutBySubject: number;
};

const UNFINISHED = new Set(["waiting", "running"]);

function toRunView(row: WorkRunRow, now: number): MailSearchRunView {
  return {
    id: row.id,
    status: row.status,
    attempt: row.attempt,
    error: row.error,
    note: row.note,
    stuck:
      UNFINISHED.has(row.status) && now - Date.parse(row.updated_at) > MAIL_SEARCH_STALE_AFTER_MS,
    createdAt: row.created_at,
    finishedAt: row.finished_at,
  };
}

function toView(
  job: JobRow,
  connection: MailboxConnectionRow | null,
  run: WorkRunRow | null,
  counts: { total: number; leftOut: number; leftOutBySubject: number },
): JobEmailsView {
  const now = new Date();
  let state: MailboxStateView = "not_connected";
  if (connection) state = connection.status === "reconnect_needed" ? "access_ended" : "connected";

  return {
    mailbox: { state, emailAddress: connection?.email_address ?? null },
    search: {
      listedFrom: job.mailbox_address,
      mailboxDiffers:
        job.mailbox_address !== null &&
        connection !== null &&
        !sameMailboxAddress(job.mailbox_address, connection.email_address),
      olderLeftOut: mailSearchStart(job.posting_date, now).olderLeftOut,
      maxEmails: MAIL_SEARCH_MAX_PAGES * MAIL_SEARCH_PAGE_SIZE,
    },
    run: run ? toRunView(run, now.getTime()) : null,
    total: counts.total,
    leftOut: counts.leftOut,
    leftOutBySubject: counts.leftOutBySubject,
  };
}

function jobNotFound(): NotFoundError {
  return new NotFoundError("This job does not exist.", "job_not_found");
}

/**
 * The address that opens one email in Gmail, or null when it cannot be made.
 *
 * `authuser` names the mailbox, so the email opens in the right account also
 * when HR's browser is signed in to several Google accounts. `#all` looks in
 * every folder. HR must be signed in to that mailbox in the browser; our own
 * access to the mailbox plays no part in it.
 *
 * Nothing is stored for it: it is put together from the mailbox the job's
 * list came from and the email's ID.
 */
function gmailLink(mailboxAddress: string | null, messageId: string): string | null {
  // Gmail's IDs are letters and digits. Anything else is not put into an address.
  if (mailboxAddress === null || !/^[A-Za-z0-9_-]+$/.test(messageId)) return null;
  return `https://mail.google.com/mail/?authuser=${encodeURIComponent(mailboxAddress)}#all/${messageId}`;
}

/** What a row shows of one email, from the sender, the files and the ID as they are saved. */
function toDetails(
  mailboxAddress: string | null,
  email: { sender: string; messageId: string; fileNames: string[] },
): EmailDetailsView {
  const name = senderName(email.sender);
  const address = senderAddress(email.sender);
  return {
    // No name: the address stands in its place, and is not shown a second time.
    senderName: name ?? address ?? email.sender.replace(/[<>]/g, "").trim(),
    senderAddress: name === null ? null : address,
    fileNames: email.fileNames,
    link: gmailLink(mailboxAddress, email.messageId),
  };
}

function toLineView(mailboxAddress: string | null, row: JobEmailGroupRow): EmailLineView {
  return {
    key: row.group_key,
    subject: row.shown_subject,
    count: row.email_count,
    newCount: row.new_count,
    newestReceivedAt: row.newest_received_at,
    leftOutCount: row.left_out_count,
    subjectLeftOut: row.subject_left_out,
    email:
      row.only_sender === null || row.only_message_id === null || row.only_email_id === null
        ? null
        : {
            id: row.only_email_id,
            ...toDetails(mailboxAddress, {
              sender: row.only_sender,
              messageId: row.only_message_id,
              fileNames: row.only_file_names ?? [],
            }),
          },
  };
}

function toGroupEmailView(mailboxAddress: string | null, row: JobEmailInGroupRow): GroupEmailView {
  return {
    id: row.email_id,
    subject: row.email_subject,
    receivedAt: row.email_received_at,
    isNew: row.is_new,
    leftOut: row.email_left_out,
    ...toDetails(mailboxAddress, {
      sender: row.email_sender,
      messageId: row.email_message_id,
      fileNames: row.email_file_names,
    }),
  };
}

/** The word HR typed, or null when the box is empty or holds only spaces. */
function searchWord(search: string | null | undefined): string | null {
  const word = (search ?? "").trim();
  return word === "" ? null : word;
}

// A cursor is the last line, or the last email, of an answer. The web app
// gets it as one text it cannot read, and hands it back unchanged to get
// what comes after. Inside it are the values the database sorts by.
//
// It is not a secret and not a right: a made-up cursor only moves the place
// in the caller's own company's list. It is still checked, so a broken one
// gets a clear 400 and never reaches the database as a wrong type.

/** A time as the database wrote it. Kept as text: its millionths of a second must survive. */
const cursorTime = z
  .string()
  .max(64)
  .refine((value) => !Number.isNaN(Date.parse(value)));

/** The count, the newest time and the key of a line. */
const lineCursorSchema = z.tuple([
  z.number().int().min(1),
  cursorTime,
  z.string().max(JOB_EMAIL_SUBJECT_MAX),
]);

/** The time and the ID of an email. */
const emailCursorSchema = z.tuple([cursorTime, z.uuid()]);

function writeCursor(parts: unknown[]): string {
  return Buffer.from(JSON.stringify(parts), "utf8").toString("base64url");
}

function readCursor<Parts>(cursor: string, schema: z.ZodType<Parts>): Parts {
  let parts: unknown;
  try {
    parts = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  } catch {
    parts = undefined;
  }
  const checked = schema.safeParse(parts);
  if (!checked.success) {
    throw new ValidationError("This place in the list is not valid. Load the list again.");
  }
  return checked.data;
}

/**
 * The emails of a job: what the Applications page shows, and the start of a
 * mail search.
 *
 * This service reads no mail itself. For a search it saves a run's row and
 * queues the work item of the first page; the worker, a separate program,
 * asks the mailbox a moment later and saves one row per email.
 *
 * The functions here are the actions behind the buttons of the screen. A
 * later chat agent calls the same functions.
 *
 * In every function `tenantId` must come from the sign-in check, never from
 * the request.
 */
export class JobEmailService {
  constructor(
    private readonly jobs: JobRepository,
    private readonly jobEmails: JobEmailRepository,
    private readonly workRuns: WorkRunRepository,
    private readonly connections: MailboxConnectionRepository,
    private readonly queue: MailSearchQueue,
  ) {}

  /**
   * A job's email list: where the company's mailbox stands, the job's newest
   * search, and how many emails are listed. All come in one answer on
   * purpose: the page asks this while a search runs, and sees the count grow
   * and the run end in the same answer.
   *
   * An ID that does not exist, an ID of another company's job and text that
   * is no ID at all get the same "not found" answer, as for the job itself.
   */
  async get(tenantId: string, jobId: string): Promise<JobEmailsView> {
    if (!z.uuid().safeParse(jobId).success) throw jobNotFound();

    const job = await this.jobs.findById(tenantId, jobId);
    if (!job) throw jobNotFound();
    return this.view(tenantId, job);
  }

  /**
   * Starts a mail search for a job, or leaves things as they are. Either way
   * it answers with the job's email list as it stands afterwards. The order
   * matters:
   *
   * 1. The job must be the company's and open: its requirements are
   *    confirmed, and it is not closed. Otherwise 409.
   * 2. The company must have a mailbox whose access has not ended, and it
   *    must be the mailbox the job's list came from, if the job has a list.
   *    Otherwise 409, each with its own code. The worker checks the same
   *    again at the moment it reads; this check is for an early, clear answer.
   * 3. The guard. `seenRunId` names the search the page was showing when the
   *    button was clicked. A search is started only when that is still the
   *    job's newest one. If something newer exists (a second tab started a
   *    search, or the click arrived twice), nothing is started: "Try again"
   *    never runs after a search that ended well in the meantime.
   * 4. A search that stopped moving long ago is closed, so one stuck run
   *    cannot block the button for ever. A search that is still moving is
   *    left alone, and nothing is started beside it.
   * 5. The run's row is saved, with the status `waiting`. What HR sees lives
   *    in Postgres, so the row must exist before any work can. The database
   *    allows one unfinished search per job: of two clicks at the same
   *    moment one row is refused, and that click starts nothing.
   * 6. Then the work item of page 1 is queued. It carries IDs only.
   * 7. If queuing fails, the row is marked failed, so it does not say
   *    "waiting" for work that will never come.
   *
   * A start that the guard or the database turned down is not an error: the
   * answer says `started: false` and holds the current state, which the page
   * then shows.
   */
  async startSearch(
    tenantId: string,
    requestId: string,
    jobId: string,
    seenRunId: string | null,
  ): Promise<{ started: boolean; emails: JobEmailsView }> {
    if (!z.uuid().safeParse(jobId).success) throw jobNotFound();

    const [job, connection, newest] = await Promise.all([
      this.jobs.findById(tenantId, jobId),
      this.connections.find(tenantId),
      this.workRuns.findNewestForJob(tenantId, jobId, "mail_search"),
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

    // The guard: the page must have been looking at the newest search.
    if ((newest?.id ?? null) !== seenRunId) {
      return { started: false, emails: await this.view(tenantId, job) };
    }

    await this.workRuns.closeStale(tenantId, "mail_search", MAIL_SEARCH_STALE_AFTER_MS, jobId);

    let run: WorkRunRow;
    try {
      run = await this.workRuns.insert(tenantId, "mail_search", jobId);
    } catch (error) {
      if (error instanceof WorkRunAlreadyActiveError) {
        // A search of this job is waiting or running, and it is still moving.
        return { started: false, emails: await this.view(tenantId, job) };
      }
      throw error;
    }

    try {
      await this.queue.addPage({
        workRunId: run.id,
        tenantId,
        jobId,
        requestId,
        page: 1,
        pageToken: null,
      });
    } catch (error) {
      if (error instanceof QueueUnavailableError) {
        await this.workRuns.markFailed(tenantId, run.id, "queue_unavailable");
        throw new ServiceUnavailableError(
          "The work queue cannot be reached. Try again in a moment.",
          "queue_unavailable",
        );
      }
      throw error;
    }

    return { started: true, emails: await this.view(tenantId, job) };
  }

  /**
   * The lines of a job's email list, `JOB_EMAIL_LIST_PAGE` at a time. Emails
   * with the same cleaned subject are one line; the line with the most
   * emails comes first, and the single emails stand at the end, newest
   * first.
   *
   * `search` is a word HR typed: only emails whose subject or sender holds
   * it are counted. `cursor` is the `nextCursor` of the answer before; with
   * it the answer holds the lines that come after.
   *
   * One more line than a page is asked for. When it comes, there is more to
   * show, and the cursor of the last line shown is handed out.
   *
   * The job and the lines are asked for side by side. The lines hold only
   * this company's rows whatever the job's ID is, and they are thrown away
   * when the job turns out not to be the company's.
   */
  async listLines(
    tenantId: string,
    jobId: string,
    request: { search?: string | null; cursor?: string | null },
  ): Promise<EmailLinesView> {
    if (!z.uuid().safeParse(jobId).success) throw jobNotFound();

    const after = request.cursor ? readCursor(request.cursor, lineCursorSchema) : null;

    const [job, rows] = await Promise.all([
      this.jobs.findById(tenantId, jobId),
      this.jobEmails.listGroups(tenantId, jobId, {
        search: searchWord(request.search),
        after: after && { count: after[0], newestReceivedAt: after[1], key: after[2] },
        limit: JOB_EMAIL_LIST_PAGE + 1,
      }),
    ]);
    if (!job) throw jobNotFound();

    const shown = rows.slice(0, JOB_EMAIL_LIST_PAGE);
    const last = shown.at(-1);
    return {
      lines: shown.map((row) => toLineView(job.mailbox_address, row)),
      nextCursor:
        rows.length > JOB_EMAIL_LIST_PAGE && last
          ? writeCursor([last.email_count, last.newest_received_at, last.group_key])
          : null,
    };
  }

  /**
   * The emails of one line, newest first, `JOB_EMAIL_LIST_PAGE` at a time.
   * `key` names the line, as `listLines` gave it. `search` and `cursor` work
   * as in `listLines`. A key no line has gives an empty answer.
   */
  async listGroupEmails(
    tenantId: string,
    jobId: string,
    request: { key: string; search?: string | null; cursor?: string | null },
  ): Promise<GroupEmailsView> {
    if (!z.uuid().safeParse(jobId).success) throw jobNotFound();

    const after = request.cursor ? readCursor(request.cursor, emailCursorSchema) : null;

    const [job, rows] = await Promise.all([
      this.jobs.findById(tenantId, jobId),
      this.jobEmails.listInGroup(tenantId, jobId, request.key, {
        search: searchWord(request.search),
        after: after && { receivedAt: after[0], id: after[1] },
        limit: JOB_EMAIL_LIST_PAGE + 1,
      }),
    ]);
    if (!job) throw jobNotFound();

    const shown = rows.slice(0, JOB_EMAIL_LIST_PAGE);
    const last = shown.at(-1);
    return {
      emails: shown.map((row) => toGroupEmailView(job.mailbox_address, row)),
      nextCursor:
        rows.length > JOB_EMAIL_LIST_PAGE && last
          ? writeCursor([last.email_received_at, last.email_id])
          : null,
    };
  }

  /**
   * Leaves emails out of a job's list, or puts them back: one email, or the
   * emails of one line. It is the action behind the buttons at the end of
   * every row of the list.
   *
   * Every listed email is in from the start, and HR leaves out what does not
   * belong. The choice is a mark on the email's row and deletes nothing. The
   * product never fetches a left-out email, reads its file or sends anything
   * of it to the AI.
   *
   * The job must be open, as for a search: on a draft the step is locked on
   * the screen, and the API says the same. Every user of the company may do
   * it. `userId` is kept on the row: who left an applicant's email out is a
   * question a company will ask.
   *
   * What a click on a line does while a word is in the search box, and when
   * a line's subject is remembered for later mail, is one rule that lives in
   * the database function; see `JobEmailRepository.setGroupLeftOut`. It is
   * there because the marking and the remembering must be one step.
   */
  async setLeftOut(
    tenantId: string,
    userId: string,
    jobId: string,
    request: LeaveOutRequest,
    leftOut: boolean,
  ): Promise<LeaveOutView> {
    if (!z.uuid().safeParse(jobId).success) throw jobNotFound();

    const job = await this.jobs.findById(tenantId, jobId);
    if (!job) throw jobNotFound();
    if (job.status !== "open") {
      throw new ConflictError(
        "This job is not open. Confirm its requirements first.",
        "job_not_open",
      );
    }

    const answer =
      "emailId" in request
        ? await this.jobEmails.setEmailLeftOut(tenantId, jobId, userId, request.emailId, leftOut)
        : await this.jobEmails.setGroupLeftOut(
            tenantId,
            jobId,
            userId,
            request.key,
            searchWord(request.search),
            leftOut,
          );

    // The job was there a moment ago. It can only be gone if it was removed
    // in between, which nothing can do today.
    if (answer.result === "job_not_found") throw jobNotFound();
    if (answer.result === "email_not_found") {
      throw new NotFoundError("This email is not in the job's list.", "email_not_found");
    }
    return {
      changed: answer.changed,
      subjectLeftOut: answer.subjectLeftOut,
      total: answer.total,
      leftOut: answer.leftOut,
    };
  }

  /** Reads what the page shows for a job that is known to be the company's. */
  private async view(tenantId: string, job: JobRow): Promise<JobEmailsView> {
    // Asked side by side: the three do not depend on each other.
    const [connection, run, counts] = await Promise.all([
      this.connections.find(tenantId),
      this.workRuns.findNewestForJob(tenantId, job.id, "mail_search"),
      this.jobEmails.counts(tenantId, job.id),
    ]);

    // Only a job with left-out emails can have some that the newest search
    // left out by their subject, so most answers need no further question.
    const leftOutBySubject =
      run && counts.leftOut > 0
        ? await this.jobEmails.countLeftOutBySubjectSince(tenantId, job.id, run.created_at)
        : 0;

    return toView(job, connection, run, { ...counts, leftOutBySubject });
  }
}
