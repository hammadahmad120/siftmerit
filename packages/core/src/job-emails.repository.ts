import type { SupabaseClient } from "@supabase/supabase-js";
import { toDatabaseError } from "./database.js";
import { forTenant } from "./tenant-db.js";

/** The longest subject and sender a row keeps. The same numbers are rules of the table. */
export const JOB_EMAIL_SUBJECT_MAX = 1000;
export const JOB_EMAIL_SENDER_MAX = 500;
/** The longest ID of an email a row can hold. Gmail's IDs have 16 characters. */
export const JOB_EMAIL_MESSAGE_ID_MAX = 200;
/** The most file names a row keeps, and the longest one. The first is a rule of the table too. */
export const JOB_EMAIL_FILES_MAX = 5;
export const JOB_EMAIL_FILE_NAME_MAX = 255;

/** One listed email, as a search hands it over to be saved. */
export type NewJobEmail = {
  /** The mailbox's own ID of the email. */
  messageId: string;
  subject: string;
  /** As the mailbox gives it, for example `Ali Khan <ali@example.com>`. */
  sender: string;
  /** When the mailbox received the email, as ISO 8601. */
  receivedAt: string;
  /**
   * The cleaned subject, from `cleanSubject`. Emails of a job with the same
   * cleaned subject are shown as one line.
   */
  cleanSubject: string;
  /**
   * The names of the email's PDF and Word files, such as `CV.pdf`. Only the
   * names: HR reads from them whether an email is an application.
   */
  fileNames: string[];
};

/**
 * One line of a job's email list, as the database function
 * `list_job_email_groups` gives it. Emails with the same cleaned subject are
 * one line.
 */
export type JobEmailGroupRow = {
  /** The cleaned subject. It names the line, and it is part of the cursor. */
  group_key: string;
  /** The subject as most of the line's emails spell it. */
  shown_subject: string;
  /** How many emails the line holds. Under a search: how many of them match. */
  email_count: number;
  /** How many of them were added by the job's newest search. */
  new_count: number;
  /** When the newest of them was received. */
  newest_received_at: string;
  /** The sender, when the line holds one email. Null for a line of several. */
  only_sender: string | null;
  /** The mailbox's ID of that one email. Null for a line of several. */
  only_message_id: string | null;
  /** The names of that one email's CV files. Null for a line of several. */
  only_file_names: string[] | null;
  /** How many of the line's emails are left out. Equal to `email_count`: all of them. */
  left_out_count: number;
  /** The line's subject is a left-out subject: later mail with it is saved left out. */
  subject_left_out: boolean;
  /** The row ID of that one email. Null for a line of several. */
  only_email_id: string | null;
};

/**
 * The last line a page already shows. The next lines are the ones that come
 * after it in the list's order. The values are handed back exactly as a row
 * gave them: the time keeps its millionths of a second that way.
 */
export type JobEmailGroupCursor = {
  count: number;
  newestReceivedAt: string;
  key: string;
};

/** One email of a line, as the database function `list_job_emails_in_group` gives it. */
export type JobEmailInGroupRow = {
  email_id: string;
  email_subject: string;
  email_sender: string;
  email_received_at: string;
  /** Added by the job's newest search. */
  is_new: boolean;
  /** The mailbox's ID of the email. */
  email_message_id: string;
  /** The names of the email's CV files. */
  email_file_names: string[];
  /** HR left it out, or it was saved left out because of its subject. */
  email_left_out: boolean;
};

/** Two numbers about a job's emails. */
export type JobEmailCounts = {
  /** How many emails the job has listed. */
  total: number;
  /** How many of them are left out. */
  leftOut: number;
};

/**
 * How far the reading of an email got. The same words are a rule of the
 * table.
 *
 *   waiting         not read yet; the next round picks the oldest of these
 *   queued          picked by a round; its work item is queued or running
 *   fetched         the text of its files is saved, and at least one file has text
 *   failed          its item failed on every try; HR tries it again
 *   not_in_mailbox  it was gone from the mailbox when its item asked
 *   could_not_read  it was fetched, and none of its files has text
 *   candidate       the AI read it as a CV; a row of `candidates` points to it
 *   not_a_cv        the AI read it and it is no CV, such as an invoice
 *   duplicate       a newer CV of the same applicant in this job was read
 *
 * Queued, fetched and failed are "midway": a "Leave out" undoes them. An
 * email the product is finished with (every other status but `waiting`) is
 * only hidden by a "Leave out", and nothing reads it a second time.
 */
export type EmailReadingStatus =
  | "waiting"
  | "queued"
  | "fetched"
  | "failed"
  | "not_in_mailbox"
  | "could_not_read"
  | "candidate"
  | "not_a_cv"
  | "duplicate";

/** Every reading status, for counting. */
export const EMAIL_READING_STATUSES: readonly EmailReadingStatus[] = [
  "waiting",
  "queued",
  "fetched",
  "failed",
  "not_in_mailbox",
  "could_not_read",
  "candidate",
  "not_a_cv",
  "duplicate",
];

/**
 * Why an email's reading failed for good, as a short fixed word. Never a raw
 * error message, which could repeat personal data.
 */
export type EmailReadingError =
  /** Google or mailsift did not answer on any try, or Gmail said "slow down" on every one. */
  | "mailbox_unreachable"
  /** mailsift refused our question for this email, or answered in a form we do not know. */
  | "fetch_refused"
  /** The work threw an error on its last try. */
  | "work_failed"
  /** The worker running it died twice, and the queue gave up on it. */
  | "worker_lost"
  /** The AI model did not answer on any try: it was away, too slow, or refused the call. */
  | "ai_failed"
  /** The AI model answered on its last try, and the answer did not pass the check by code. */
  | "ai_answer_refused";

/** The kinds of file whose text is kept. */
export type JobEmailFileKind = "pdf" | "docx";

/**
 * Why a file has no text. `no_text`: it holds none, such as a scanned page.
 * `broken`: it could not be read as its kind. `too_big`: it is over the mail
 * reader's size limit.
 */
export type JobEmailFileNoText = "no_text" | "broken" | "too_big";

/**
 * Why an email could not be read, as a short fixed word: the reason of its
 * first file, or `no_file` when it has no PDF and no Word file at all. It
 * is kept in the email's `reading_error`, like the reason of a failed email.
 */
export type JobEmailCouldNotRead = JobEmailFileNoText | "no_file";

/** The most files of one email whose text is kept. A rule of the table too. */
export const JOB_EMAIL_FILES_KEPT_MAX = 10;
/** The longest text one file keeps. The mail reader cuts at this length; a rule of the table too. */
export const JOB_EMAIL_FILE_TEXT_MAX = 100_000;

/** One file of an email, as a fetch hands it over to be saved. Exactly one of `text` and `noTextReason` is set. */
export type NewJobEmailFile = {
  fileName: string;
  fileKind: JobEmailFileKind;
  sizeBytes: number;
  text: string | null;
  /** The text was cut at its longest length. */
  textCut: boolean;
  noTextReason: JobEmailFileNoText | null;
};

/** How a work item ended with its email. */
export type EmailReadingEnding =
  /** At least one of `files` has text. */
  | { status: "fetched"; files: NewJobEmailFile[] }
  /** None of `files` has text; each of them says why, and `reason` says it for the email. */
  | { status: "could_not_read"; reason: JobEmailCouldNotRead; files: NewJobEmailFile[] }
  | { status: "not_in_mailbox" };

/** What a work item needs to know of its email before it fetches it. */
export type JobEmailForReading = {
  id: string;
  /** The mailbox's own ID of the email. */
  message_id: string;
  reading_status: EmailReadingStatus;
  /** The round that picked it last, or null while it waits. */
  reading_run_id: string | null;
  left_out_at: string | null;
  /** When HR said "this is a CV" with "Read it anyway". Null when HR never did. */
  cv_confirmed_at: string | null;
};

/** How many of a job's emails that are in stand at each reading status. */
export type EmailReadingCounts = Record<EmailReadingStatus, number>;

/** One email of a list of the CV reading step ("Not a CV", "Had a problem" and the others), as it is saved. */
export type JobEmailResultRow = {
  id: string;
  /** The mailbox's own ID of the email. */
  message_id: string;
  sender: string;
  /** The names of its PDF and Word files, as the search listed them. */
  file_names: string[];
  received_at: string;
  reading_status: EmailReadingStatus;
  /** Why it failed or could not be read, as a short fixed word. Null for every other status. */
  reading_error: string | null;
};

/** One file of an email that has text, as the AI step reads it. */
export type EmailFileText = {
  /** The file's place among the email's kept files, from 1. */
  position: number;
  text: string;
};

/** One saved file of a job's emails that has text, as the masking command reads it. */
export type JobEmailFileTextRow = {
  email_id: string;
  /** The file's place among the email's kept files, from 1. */
  position: number;
  file_name: string;
  text: string;
};

/**
 * How a "Leave out" or a "Put back" ended.
 *
 *   ok               the emails are marked, or were already so
 *   job_not_found    this company has no such job
 *   email_not_found  the job has no such email
 */
export type LeaveOutResult =
  | {
      result: "ok";
      /** How many emails changed. 0 when they already were as asked. */
      changed: number;
      /** The subject is a left-out subject now: later mail with it is saved left out. */
      subjectLeftOut: boolean;
      /** The job's emails, and how many of them are left out, after the change. */
      total: number;
      leftOut: number;
    }
  | { result: "job_not_found" }
  | { result: "email_not_found" };

/**
 * The word HR typed in the search box, as a pattern for "the text holds this
 * word": `farhan` gives `%farhan%`. Null for no word.
 *
 * A `%` or `_` in the word is plain text, not a wildcard, so a backslash is
 * put in front of it (and in front of a backslash itself).
 *
 * This is the one place that makes the pattern. The list of lines, the
 * emails of a line and the "Leave out" on a line all get it from here, so a
 * click acts on exactly the emails the list shows.
 */
export function emailSearchPattern(search: string | null): string | null {
  if (search === null || search === "") return null;
  return `%${search.replace(/[\\%_]/g, (mark) => `\\${mark}`)}%`;
}

/** Reads the small object the two "left out" functions of the database answer with. */
function toLeaveOutResult(fn: string, data: unknown): LeaveOutResult {
  const answer = data as {
    result?: unknown;
    changed?: unknown;
    subject_left_out?: unknown;
    total?: unknown;
    left_out?: unknown;
  } | null;

  if (answer?.result === "job_not_found" || answer?.result === "email_not_found") {
    return { result: answer.result };
  }
  if (
    answer?.result === "ok" &&
    typeof answer.changed === "number" &&
    typeof answer.subject_left_out === "boolean" &&
    typeof answer.total === "number" &&
    typeof answer.left_out === "number"
  ) {
    return {
      result: "ok",
      changed: answer.changed,
      subjectLeftOut: answer.subject_left_out,
      total: answer.total,
      leftOut: answer.left_out,
    };
  }
  throw new Error(`${fn} gave an answer that is not one of its forms`);
}

/**
 * Which emails a round picks. `waiting` is every email that is still to be
 * read: one that waits, and one that stopped at `fetched`, which happens
 * when its work item was lost after the fetch. Such an email is fetched
 * anew, which costs nothing. `failed` is what a "Try again" takes, and
 * `not_a_cv` what a "Read it anyway" takes.
 */
const PICKED_STATUSES = {
  waiting: ["waiting", "fetched"],
  failed: ["failed"],
  not_a_cv: ["not_a_cv"],
} as const satisfies Record<string, readonly EmailReadingStatus[]>;

/** The kinds of email a round can be made of. */
export type PickedFrom = keyof typeof PICKED_STATUSES;

/** The last email of a line a page already shows. */
export type JobEmailInGroupCursor = {
  receivedAt: string;
  id: string;
};

/**
 * The job_emails table: the one list of emails of a job. A mail search adds
 * a row for every email it finds; every later step works on these rows.
 *
 * An email that is listed stays listed: nothing here deletes a row, and the
 * database gives the server no right to. So a second search adds only what
 * is new. Two things can change on a row, its "left out" mark and its
 * reading status, and the database lets the server change nothing else of
 * it.
 *
 * The text of an email's files is in a table of its own, `job_email_files`.
 * It is written only by `saveReading` and by a "Leave out", both through a
 * database function.
 *
 * Company separation: every function takes the company's ID first and reaches
 * the table only through `forTenant`, which adds the company filter itself.
 */
export class JobEmailRepository {
  constructor(private readonly db: SupabaseClient) {}

  /**
   * Adds the emails of one page to a job's list and answers how many were
   * new. An email the job already has is skipped: the table allows the same
   * email once per job. So the same page saved twice, by a second search or
   * by a work item that ran twice, adds nothing twice.
   *
   * It goes through a database function, for one reason: an email whose
   * cleaned subject is a left-out subject of the job must be saved already
   * left out, and that look and the saving must be one step. The function
   * locks the job first, so a "Leave out" on a line and a page that is being
   * saved can never cross.
   *
   * The job must be a job of this company: the database refuses any other.
   */
  async addNew(tenantId: string, jobId: string, emails: NewJobEmail[]): Promise<number> {
    if (emails.length === 0) return 0;

    const { data, error } = await forTenant(this.db, tenantId).call("add_job_emails", {
      p_job_id: jobId,
      p_emails: emails.map((email) => ({
        message_id: email.messageId,
        subject: email.subject,
        clean_subject: email.cleanSubject,
        sender: email.sender,
        received_at: email.receivedAt,
        file_names: email.fileNames,
      })),
    });

    if (error) throw toDatabaseError("job_emails add new", error);
    if (typeof data !== "number") {
      throw new Error("add_job_emails gave an answer that is not a number");
    }
    return data;
  }

  /**
   * How many emails a job has, and how many of them are left out. Two
   * counts, asked side by side. They only read, so they need no database
   * function to tie them together. `jobId` must have the form of an ID.
   */
  async counts(tenantId: string, jobId: string): Promise<JobEmailCounts> {
    const company = forTenant(this.db, tenantId);
    const [total, leftOut] = await Promise.all([
      company.count("job_emails").eq("job_id", jobId),
      company.count("job_emails").eq("job_id", jobId).not("left_out_at", "is", null),
    ]);

    if (total.error) throw toDatabaseError("job_emails count", total.error);
    if (leftOut.error) throw toDatabaseError("job_emails count left out", leftOut.error);
    return { total: total.count ?? 0, leftOut: leftOut.count ?? 0 };
  }

  /**
   * How many emails were saved already left out since `since`, because of
   * their subject and not by a person: they are left out and carry no user.
   * `since` is the moment the job's newest search began. The page tells HR
   * about these, so that a real applicant who wrote a left-out subject is
   * not missed without a word.
   */
  async countLeftOutBySubjectSince(tenantId: string, jobId: string, since: string): Promise<number> {
    const { count, error } = await forTenant(this.db, tenantId)
      .count("job_emails")
      .eq("job_id", jobId)
      .not("left_out_at", "is", null)
      .is("left_out_by", null)
      .gte("listed_at", since);

    if (error) throw toDatabaseError("job_emails count left out by subject", error);
    return count ?? 0;
  }

  /**
   * Leaves one email out, or puts it back. `emailId` is the row's ID.
   *
   * One email says nothing about later mail: no subject is remembered.
   * Putting back an email of a left-out line ends that line's "left out"
   * for later mail: the line is no longer left out as a whole. `userId` is
   * the user who clicked, from the sign-in check.
   */
  async setEmailLeftOut(
    tenantId: string,
    jobId: string,
    userId: string,
    emailId: string,
    leftOut: boolean,
  ): Promise<LeaveOutResult> {
    const { data, error } = await forTenant(this.db, tenantId).call("set_job_email_left_out", {
      p_job_id: jobId,
      p_user_id: userId,
      p_email_id: emailId,
      p_left_out: leftOut,
    });

    if (error) throw toDatabaseError("job_emails set left out", error);
    return toLeaveOutResult("set_job_email_left_out", data);
  }

  /**
   * Leaves the emails of one line out, or puts them back. `groupKey` is the
   * line's cleaned subject. With a `search` word the click acts on the
   * line's emails that match it, which are the ones the page shows; with
   * null, on the whole line.
   *
   * The subject is remembered for later mail when a "Leave out" leaves none
   * of the line's emails in, and forgotten as soon as a "Put back" brings
   * one of them in again. So it is remembered only while the whole line is
   * left out. The database function holds that rule.
   */
  async setGroupLeftOut(
    tenantId: string,
    jobId: string,
    userId: string,
    groupKey: string,
    search: string | null,
    leftOut: boolean,
  ): Promise<LeaveOutResult> {
    const { data, error } = await forTenant(this.db, tenantId).call(
      "set_job_email_group_left_out",
      {
        p_job_id: jobId,
        p_user_id: userId,
        p_group_key: groupKey,
        p_pattern: emailSearchPattern(search),
        p_left_out: leftOut,
      },
    );

    if (error) throw toDatabaseError("job_emails set group left out", error);
    return toLeaveOutResult("set_job_email_group_left_out", data);
  }

  /** How many emails a job has listed. `jobId` must have the form of an ID. */
  async countForJob(tenantId: string, jobId: string): Promise<number> {
    const { count, error } = await forTenant(this.db, tenantId)
      .count("job_emails")
      .eq("job_id", jobId);

    if (error) throw toDatabaseError("job_emails count", error);
    return count ?? 0;
  }

  /**
   * The lines of a job's email list: emails with the same cleaned subject
   * are one line. The line with the most emails comes first; the single
   * emails stand at the end, newest first.
   *
   * Nothing folded is stored. The database counts the lines from the rows on
   * every call, so a line is never out of date.
   *
   * `search` is a word HR typed, or null: only emails whose subject or
   * sender holds it are counted. `after` is the last line the page already
   * shows, or null for the first lines. `jobId` must have the form of an ID.
   */
  async listGroups(
    tenantId: string,
    jobId: string,
    options: { search: string | null; after: JobEmailGroupCursor | null; limit: number },
  ): Promise<JobEmailGroupRow[]> {
    const { data, error } = await forTenant(this.db, tenantId).call("list_job_email_groups", {
      p_job_id: jobId,
      p_pattern: emailSearchPattern(options.search),
      p_after_count: options.after?.count ?? null,
      p_after_newest: options.after?.newestReceivedAt ?? null,
      p_after_key: options.after?.key ?? null,
      p_limit: options.limit,
    });

    if (error) throw toDatabaseError("job_emails list groups", error);
    return (data ?? []) as JobEmailGroupRow[];
  }

  /**
   * The emails of one line, newest first. `groupKey` is the line's cleaned
   * subject. `search` and `after` work as in `listGroups`.
   */
  async listInGroup(
    tenantId: string,
    jobId: string,
    groupKey: string,
    options: { search: string | null; after: JobEmailInGroupCursor | null; limit: number },
  ): Promise<JobEmailInGroupRow[]> {
    const { data, error } = await forTenant(this.db, tenantId).call("list_job_emails_in_group", {
      p_job_id: jobId,
      p_group_key: groupKey,
      p_pattern: emailSearchPattern(options.search),
      p_after_received_at: options.after?.receivedAt ?? null,
      p_after_id: options.after?.id ?? null,
      p_limit: options.limit,
    });

    if (error) throw toDatabaseError("job_emails list in group", error);
    return (data ?? []) as JobEmailInGroupRow[];
  }

  // -------------------------------------------------------------------------
  // Reading: the rounds that fetch the emails that are in.
  // -------------------------------------------------------------------------

  /**
   * The IDs of the oldest emails of a job that are in and are of one kind,
   * at most `limit` of them. With `waiting` these are the emails a round
   * reads next; with `failed`, the ones a "Try again" takes. See
   * `PICKED_STATUSES`.
   *
   * It only reads. An email can change between this and `markQueued`, for
   * example when HR leaves it out in that moment; `markQueued` looks again.
   * `jobId` must have the form of an ID.
   */
  async findOldest(
    tenantId: string,
    jobId: string,
    status: "waiting" | "failed",
    limit: number,
  ): Promise<string[]> {
    const { data, error } = await forTenant(this.db, tenantId)
      .select("job_emails", "id")
      .eq("job_id", jobId)
      .in("reading_status", PICKED_STATUSES[status])
      .is("left_out_at", null)
      .order("received_at", { ascending: true })
      .order("id", { ascending: true })
      .limit(limit);

    if (error) throw toDatabaseError("job_emails find oldest", error);
    return (data ?? []).map((row) => row.id as string);
  }

  /**
   * Marks emails as queued for a round, and answers the IDs it marked. Only
   * these may be put into the queue.
   *
   * An email is marked only when it still is as it was picked: of this job,
   * in, and of the kind `from` (see `PICKED_STATUSES`). One that HR left out
   * since it was picked, or that another program took, is passed over. It
   * is one statement, so an
   * email is either marked for this round or not at all.
   *
   * `runId` is the round's row in `work_runs`, which must exist already. The
   * database lets a job have one unfinished round, so no second round can be
   * marking the same emails at this moment.
   *
   * `cvConfirmedBy` is the user who clicked "Read it anyway": the emails get
   * HR's word that they hold a CV, in the same statement, so an email is
   * never queued for that reading without the word. The word stays on the
   * email for every later reading.
   */
  async markQueued(
    tenantId: string,
    jobId: string,
    runId: string,
    emailIds: string[],
    from: PickedFrom,
    cvConfirmedBy?: string,
  ): Promise<string[]> {
    if (emailIds.length === 0) return [];

    const now = new Date().toISOString();
    const { data, error } = await forTenant(this.db, tenantId)
      .update("job_emails", {
        reading_status: "queued",
        reading_run_id: runId,
        reading_error: null,
        reading_changed_at: now,
        ...(cvConfirmedBy ? { cv_confirmed_at: now, cv_confirmed_by: cvConfirmedBy } : {}),
      })
      .eq("job_id", jobId)
      .in("reading_status", PICKED_STATUSES[from])
      .is("left_out_at", null)
      .in("id", emailIds)
      .select("id");

    if (error) throw toDatabaseError("job_emails mark queued", error);
    return (data ?? []).map((row) => row.id as string);
  }

  /**
   * What a work item needs of its email: the mailbox's ID to fetch it by,
   * and whether it is still queued for the item's round. Null when the job
   * has no such email. `jobId` and `emailId` must have the form of an ID.
   */
  async findForReading(
    tenantId: string,
    jobId: string,
    emailId: string,
  ): Promise<JobEmailForReading | null> {
    const { data, error } = await forTenant(this.db, tenantId)
      .select(
        "job_emails",
        "id, message_id, reading_status, reading_run_id, left_out_at, cv_confirmed_at",
      )
      .eq("job_id", jobId)
      .eq("id", emailId)
      .maybeSingle();

    if (error) throw toDatabaseError("job_emails find for reading", error);
    return data as JobEmailForReading | null;
  }

  /**
   * A work item is finished with its email: its files are saved and its
   * status is set, as one step in the database.
   *
   * It answers `saved`, or `not_mine` when the email is not queued for this
   * round any more: HR left it out, the round was stopped, or the item ran
   * a second time after it had saved. Then nothing is changed, and the item
   * must do nothing more with the email.
   *
   * It goes through a database function, because the look "is it still
   * mine", the files and the status must not be split: a "Leave out" that
   * landed between them would leave the text of a left-out email saved. The
   * function locks the job first, as the "Leave out" functions do.
   */
  async saveReading(
    tenantId: string,
    jobId: string,
    runId: string,
    emailId: string,
    ending: EmailReadingEnding,
  ): Promise<"saved" | "not_mine"> {
    const { data, error } = await forTenant(this.db, tenantId).call("save_job_email_reading", {
      p_job_id: jobId,
      p_run_id: runId,
      p_email_id: emailId,
      p_status: ending.status,
      p_error: ending.status === "could_not_read" ? ending.reason : null,
      p_files:
        ending.status === "fetched" || ending.status === "could_not_read"
          ? ending.files.map((file) => ({
              file_name: file.fileName,
              file_kind: file.fileKind,
              size_bytes: file.sizeBytes,
              text: file.text,
              text_cut: file.textCut,
              no_text_reason: file.noTextReason,
            }))
          : [],
    });

    if (error) throw toDatabaseError("job_emails save reading", error);
    if (data !== "saved" && data !== "not_mine") {
      throw new Error("save_job_email_reading gave an answer that is not one of its words");
    }
    return data;
  }

  /**
   * Puts the emails of a round that are still queued back to waiting, and
   * answers how many. For a round that stops as a whole, for example because
   * the mailbox cannot be read: its emails are not at fault, so they wait
   * for the next round and are not marked failed.
   *
   * An item of the round that is still on its way finds its email no longer
   * queued and does nothing. One statement.
   */
  async returnQueuedToWaiting(tenantId: string, runId: string): Promise<number> {
    const { data, error } = await forTenant(this.db, tenantId)
      .update("job_emails", {
        reading_status: "waiting",
        reading_run_id: null,
        reading_changed_at: new Date().toISOString(),
      })
      .eq("reading_run_id", runId)
      .eq("reading_status", "queued")
      .select("id");

    if (error) throw toDatabaseError("job_emails return queued to waiting", error);
    return (data ?? []).length;
  }

  /**
   * How many emails of a round are still in work: queued, or fetched with
   * the AI step still to come. 0 means the round has nothing left to do.
   */
  async countUnfinishedInRound(tenantId: string, runId: string): Promise<number> {
    const { count, error } = await forTenant(this.db, tenantId)
      .count("job_emails")
      .eq("reading_run_id", runId)
      .in("reading_status", ["queued", "fetched"]);

    if (error) throw toDatabaseError("job_emails count unfinished in round", error);
    return count ?? 0;
  }

  /**
   * The files of one email that have text, in the email's own order, at
   * most `limit` of them: what the AI step reads. A file without text is
   * passed over and takes no place. It only reads. `emailId` must have the
   * form of an ID.
   */
  async listEmailTexts(tenantId: string, emailId: string, limit: number): Promise<EmailFileText[]> {
    const { data, error } = await forTenant(this.db, tenantId)
      .select("job_email_files", "position, text")
      .eq("email_id", emailId)
      .not("text", "is", null)
      .order("position", { ascending: true })
      .limit(limit);

    if (error) throw toDatabaseError("job_email_files list texts of email", error);
    return (data ?? []) as EmailFileText[];
  }

  /**
   * The AI read the email, and it is no CV: the email is finished as
   * `not_a_cv`. Answers whether the email was marked. False means it is
   * not fetched for this round any more, for example because HR left it out
   * in the meantime; then nothing is changed.
   *
   * One statement, so it needs no database function: the look "is it still
   * mine" and the change cannot be split.
   */
  async markNotACv(tenantId: string, jobId: string, runId: string, emailId: string): Promise<boolean> {
    const { data, error } = await forTenant(this.db, tenantId)
      .update("job_emails", {
        reading_status: "not_a_cv",
        reading_changed_at: new Date().toISOString(),
      })
      .eq("job_id", jobId)
      .eq("id", emailId)
      .eq("reading_run_id", runId)
      .eq("reading_status", "fetched")
      .is("left_out_at", null)
      .select("id");

    if (error) throw toDatabaseError("job_emails mark not a cv", error);
    return (data ?? []).length > 0;
  }

  /**
   * A work item failed for good: its email is marked `failed` with the
   * reason, whether the item got as far as the fetch (queued) or as far as
   * the AI step (fetched). Answers whether the email was marked. False
   * means it is not this round's to mark any more; then nothing is changed.
   *
   * The saved text of a fetched email stays. A "Try again" fetches the
   * email anew, and that save puts the new files in place of the old ones.
   * One statement, so it needs no database function.
   */
  async markReadingFailed(
    tenantId: string,
    jobId: string,
    runId: string,
    emailId: string,
    reason: EmailReadingError,
  ): Promise<boolean> {
    const { data, error } = await forTenant(this.db, tenantId)
      .update("job_emails", {
        reading_status: "failed",
        reading_error: reason,
        reading_changed_at: new Date().toISOString(),
      })
      .eq("job_id", jobId)
      .eq("id", emailId)
      .eq("reading_run_id", runId)
      .in("reading_status", ["queued", "fetched"])
      .is("left_out_at", null)
      .select("id");

    if (error) throw toDatabaseError("job_emails mark reading failed", error);
    return (data ?? []).length > 0;
  }

  /**
   * A slice of a job's emails that are in and stand at one of `statuses`,
   * oldest first: `limit` rows from place `offset` on. The lists of the CV
   * reading step are read with it: "Not a CV", "Duplicates", "Could not be
   * read" and "Had a problem". It only reads. Left-out emails are not
   * listed: HR took them out. `jobId` must have the form of an ID.
   *
   * By place and not by a cursor: such a list is short, and it changes only
   * when HR leaves one of its emails out or has one read again.
   */
  async listByReadingStatus(
    tenantId: string,
    jobId: string,
    statuses: readonly EmailReadingStatus[],
    offset: number,
    limit: number,
  ): Promise<JobEmailResultRow[]> {
    const { data, error } = await forTenant(this.db, tenantId)
      .select(
        "job_emails",
        "id, message_id, sender, file_names, received_at, reading_status, reading_error",
      )
      .eq("job_id", jobId)
      .in("reading_status", statuses)
      .is("left_out_at", null)
      .order("received_at", { ascending: true })
      .order("id", { ascending: true })
      .range(offset, offset + limit - 1);

    if (error) throw toDatabaseError("job_emails list by reading status", error);
    return (data ?? []) as JobEmailResultRow[];
  }

  /**
   * The saved files of a job's emails that have text, with the text: `limit`
   * rows from place `offset` on, always in the same order. It only reads.
   * `jobId` must have the form of an ID.
   */
  async listFileTexts(
    tenantId: string,
    jobId: string,
    offset: number,
    limit: number,
  ): Promise<JobEmailFileTextRow[]> {
    const { data, error } = await forTenant(this.db, tenantId)
      .select("job_email_files", "email_id, position, file_name, text")
      .eq("job_id", jobId)
      .not("text", "is", null)
      .order("email_id", { ascending: true })
      .order("position", { ascending: true })
      .range(offset, offset + limit - 1);

    if (error) throw toDatabaseError("job_email_files list texts", error);
    return (data ?? []) as JobEmailFileTextRow[];
  }

  /**
   * How many of a job's emails that are in stand at each reading status.
   * Left-out emails are not counted: HR took them out of the reading. One
   * count per status, asked side by side; they only read. `jobId` must have
   * the form of an ID.
   */
  async readingCounts(tenantId: string, jobId: string): Promise<EmailReadingCounts> {
    const company = forTenant(this.db, tenantId);
    const answers = await Promise.all(
      EMAIL_READING_STATUSES.map((status) =>
        company
          .count("job_emails")
          .eq("job_id", jobId)
          .eq("reading_status", status)
          .is("left_out_at", null),
      ),
    );

    const counts = {} as EmailReadingCounts;
    EMAIL_READING_STATUSES.forEach((status, index) => {
      const answer = answers[index];
      if (!answer || answer.error) {
        throw toDatabaseError("job_emails reading counts", answer?.error ?? new Error("no answer"));
      }
      counts[status] = answer.count ?? 0;
    });
    return counts;
  }
}
