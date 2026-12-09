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
};

/** The last email of a line a page already shows. */
export type JobEmailInGroupCursor = {
  receivedAt: string;
  id: string;
};

/**
 * The job_emails table: the one list of emails of a job. A mail search adds
 * a row for every email it finds; every later step works on these rows.
 *
 * It only adds, counts and reads. Nothing here changes or deletes a row, and
 * the database gives the server no right to: an email that is listed stays
 * listed, so a second search adds only what is new.
 *
 * Company separation: every function takes the company's ID first and reaches
 * the table only through `forTenant`, which adds the company filter itself.
 */
export class JobEmailRepository {
  constructor(private readonly db: SupabaseClient) {}

  /**
   * Adds the emails of one page to a job's list and answers how many were
   * new. An email the job already has is skipped: the table allows the same
   * email once per job, and the insert leaves such a row out and does not
   * fail. So the same page saved twice, by a second search or by a work item
   * that ran twice, adds nothing twice.
   *
   * The job must be a job of this company: the database refuses any other.
   */
  async addNew(tenantId: string, jobId: string, emails: NewJobEmail[]): Promise<number> {
    if (emails.length === 0) return 0;

    const { data, error } = await forTenant(this.db, tenantId)
      .insertNew(
        "job_emails",
        emails.map((email) => ({
          job_id: jobId,
          message_id: email.messageId,
          subject: email.subject,
          clean_subject: email.cleanSubject,
          sender: email.sender,
          received_at: email.receivedAt,
          file_names: email.fileNames,
        })),
        "job_id,message_id",
      )
      // Only the rows that were really added come back.
      .select("id");

    if (error) throw toDatabaseError("job_emails add new", error);
    return (data ?? []).length;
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
      p_search: options.search,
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
      p_search: options.search,
      p_after_received_at: options.after?.receivedAt ?? null,
      p_after_id: options.after?.id ?? null,
      p_limit: options.limit,
    });

    if (error) throw toDatabaseError("job_emails list in group", error);
    return (data ?? []) as JobEmailInGroupRow[];
  }
}
