import type { SupabaseClient } from "@supabase/supabase-js";
import { toDatabaseError } from "./database.js";
import { forTenant } from "./tenant-db.js";

/** The longest subject and sender a row keeps. The same numbers are rules of the table. */
export const JOB_EMAIL_SUBJECT_MAX = 1000;
export const JOB_EMAIL_SENDER_MAX = 500;
/** The longest ID of an email a row can hold. Gmail's IDs have 16 characters. */
export const JOB_EMAIL_MESSAGE_ID_MAX = 200;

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
};

/**
 * The job_emails table: the one list of emails of a job. A mail search adds
 * a row for every email it finds; every later step works on these rows.
 *
 * It only adds and counts. Nothing here changes or deletes a row, and the
 * database gives the server no right to: an email that is listed stays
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
}
