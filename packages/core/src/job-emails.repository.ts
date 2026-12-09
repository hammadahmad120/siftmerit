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

/** Three numbers about a job's emails. */
export type JobEmailCounts = {
  /** How many emails the job has listed. */
  total: number;
  /** How many of them are left out. */
  leftOut: number;
  /** How many the job's newest search saved already left out, because of their subject. */
  newLeftOutBySubject: number;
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
 * is new. The one thing that can change on a row is its "left out" mark, and
 * the database lets the server change nothing else of it.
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
   * How many emails a job has, how many of them are left out, and how many
   * the newest search saved already left out because of their subject.
   *
   * Three counts, asked side by side. They only read, so they need no
   * database function to tie them together.
   *
   * `newSince` is the moment the job's newest search began, or null when it
   * was never searched. An email saved since then that is left out and has
   * no user was left out by its subject, not by a person: the page tells HR
   * about these, so that a real applicant who wrote a left-out subject is
   * not missed without a word. `jobId` must have the form of an ID.
   */
  async counts(tenantId: string, jobId: string, newSince: string | null): Promise<JobEmailCounts> {
    const company = forTenant(this.db, tenantId);
    const [total, leftOut, fresh] = await Promise.all([
      company.count("job_emails").eq("job_id", jobId),
      company.count("job_emails").eq("job_id", jobId).not("left_out_at", "is", null),
      newSince === null
        ? null
        : company
            .count("job_emails")
            .eq("job_id", jobId)
            .not("left_out_at", "is", null)
            .is("left_out_by", null)
            .gte("listed_at", newSince),
    ]);

    if (total.error) throw toDatabaseError("job_emails count", total.error);
    if (leftOut.error) throw toDatabaseError("job_emails count left out", leftOut.error);
    if (fresh?.error) throw toDatabaseError("job_emails count left out by subject", fresh.error);
    return {
      total: total.count ?? 0,
      leftOut: leftOut.count ?? 0,
      newLeftOutBySubject: fresh?.count ?? 0,
    };
  }

  /**
   * Leaves one email out, or puts it back. `emailId` is the row's ID.
   *
   * One email says nothing about later mail: no subject is remembered.
   * Putting back the last left-out email of a left-out line ends that line's
   * "left out" for later mail too. `userId` is the user who clicked, from
   * the sign-in check.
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
   * of the line's emails in, and forgotten when a "Put back" leaves none of
   * them left out. The database function holds that rule.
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
}
