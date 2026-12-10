// One page of a job's mail search.
//
// A job's emails are found by code, never by AI: the mailbox is asked for the
// emails whose subject holds one of the job's subject phrases, that carry a
// PDF or a Word file, and that arrived since the job's posting date. Only
// light details are taken: the subject, the sender and when the email
// arrived. No email text and no file.
//
// mailsift answers in pages, newest first, and we ask for 50 emails a page. This file
// does one page: ask, tidy, save. The work item around it (the worker's
// handler) keeps the run's row in step and queues the next page.

import {
  JOB_EMAIL_FILE_NAME_MAX,
  JOB_EMAIL_FILES_MAX,
  JOB_EMAIL_MESSAGE_ID_MAX,
  JOB_EMAIL_SENDER_MAX,
  JOB_EMAIL_SUBJECT_MAX,
  type JobEmailRepository,
  type NewJobEmail,
} from "../job-emails.repository.js";
import type { JobRepository } from "../jobs.repository.js";
import type { Logger } from "../logger.js";
import type { MailboxConnectionRepository } from "../mailbox-connections.repository.js";
import {
  MailboxChangedError,
  MailboxNotConnectedError,
  sameMailboxAddress,
  type CompanyMailboxes,
} from "../mailbox/company-mailboxes.js";
import type { ListedEmail, MailSearch } from "../mailbox/mailsift-client.js";
import { cleanSubject } from "./clean-subject.js";
import { cvFileKind } from "./cv-files.js";

/**
 * Emails per page. mailsift would give up to 100, but it reads every email
 * of a page at Gmail to build the list, and a page of 100 costs about as
 * much as a mailbox's whole allowance for one minute. A page of 50 is about
 * half of it, so the speed guard (`mail-speed.ts`) can fit a page in.
 */
export const MAIL_SEARCH_PAGE_SIZE = 50;

/**
 * The most pages one search walks: 1,000 emails. A guard against a wrong
 * subject word, such as "Application" matching thousands of emails, that a
 * normal job never reaches. The number equals the job budget, the most CVs
 * the product reads for one job. A starting value.
 */
export const MAIL_SEARCH_MAX_PAGES = 20;

/**
 * The furthest back a search asks, in days from today. mailsift refuses a
 * search that goes back more than 365 days, so a search stays one day inside.
 */
export const MAIL_SEARCH_MAX_DAYS_BACK = 364;

/**
 * A search whose run has not changed for this long counts as stuck. A search
 * that is working changes its run at the start and the end of every page and
 * on every retry, and one page takes about three and a half minutes in the
 * worst case (three tries of up to a minute each, and the waits). A starting
 * value.
 */
export const MAIL_SEARCH_STALE_AFTER_MS = 5 * 60 * 1000;

const DAY_MS = 86_400_000;

/** A day as `YYYY-MM-DD`, in UTC. */
function toDay(time: number): string {
  return new Date(time).toISOString().slice(0, 10);
}

/**
 * The first day a job's search asks Gmail for.
 *
 * It is one day before the job's posting date. Gmail reads a plain date in a
 * search as midnight on the west coast of the USA (Google's own page says
 * so), which is about noon of that day in the UAE and 1 pm in Pakistan. A
 * search "from 1 Nov" would leave out everyone who applied that morning. One
 * day earlier loses nothing of the posting day in any time zone; the price
 * is that mail of the day before can be listed too.
 *
 * It is never further back than mailsift allows. `olderLeftOut` says that
 * the search had to start later than it wanted, so HR can be told that mail
 * older than a year is not searched.
 *
 * `postingDate` is `YYYY-MM-DD`, as the job keeps it.
 */
export function mailSearchStart(
  postingDate: string,
  now: Date = new Date(),
): { from: string; olderLeftOut: boolean } {
  const wanted = toDay(Date.parse(`${postingDate}T00:00:00Z`) - DAY_MS);
  const earliest = toDay(now.getTime() - MAIL_SEARCH_MAX_DAYS_BACK * DAY_MS);
  // Two days written as `YYYY-MM-DD` compare correctly as plain text.
  return wanted >= earliest
    ? { from: wanted, olderLeftOut: false }
    : { from: earliest, olderLeftOut: true };
}

/** Postgres cannot store this character in a text column. */
const NUL = /\u0000/g;

/**
 * A subject or a sender as it is saved: no character the database cannot
 * hold, and no longer than its column allows.
 */
function tidy(text: string, max: number): string {
  return text.replace(NUL, "").slice(0, max);
}

/**
 * The names of an email's PDF and Word files, as they are saved. Which files
 * count is the rule in `cv-files.ts`: by the end of the name or by the kind
 * the mailbox reports, so a CV named without ".pdf" is still named here.
 * Other files, such as the picture in a signature, are left out. Only names
 * are taken, never a file.
 */
function cvFileNames(email: ListedEmail): string[] {
  return email.attachments
    .filter((file) => cvFileKind(file) !== null)
    .map((file) => tidy(file.filename, JOB_EMAIL_FILE_NAME_MAX).trim())
    .filter((name) => name !== "")
    .slice(0, JOB_EMAIL_FILES_MAX);
}

/**
 * One email of mailsift's list as a row to save, or null when it cannot be
 * one: it has no usable time, or an ID longer than any mailbox gives. Gmail
 * sets its own time on every email, so the first should not happen.
 */
function toNewJobEmail(email: ListedEmail): NewJobEmail | null {
  if (email.message_id.length > JOB_EMAIL_MESSAGE_ID_MAX) return null;

  // The time Gmail received the email. The time the sender's mail program
  // wrote is only the stand-in for an email that has none.
  const time = [email.received_at, email.date].find((value) => !Number.isNaN(Date.parse(value)));
  if (time === undefined) return null;

  const subject = tidy(email.subject, JOB_EMAIL_SUBJECT_MAX);
  const sender = tidy(email.from, JOB_EMAIL_SENDER_MAX);

  return {
    messageId: email.message_id,
    subject,
    sender,
    receivedAt: new Date(time).toISOString(),
    // Worked out from the values as they are saved, so the row's cleaned
    // subject always belongs to the row's own subject and sender.
    cleanSubject: cleanSubject(subject, sender),
    fileNames: cvFileNames(email),
  };
}

export type MailSearchDeps = {
  jobs: JobRepository;
  jobEmails: JobEmailRepository;
  connections: MailboxConnectionRepository;
  mailboxes: CompanyMailboxes;
  logger: Logger;
};

/**
 * How one page ended. Every outcome but `listed` means the search cannot go
 * on, and no second try will change that.
 */
export type MailSearchPageResult =
  | {
      outcome: "listed";
      /** Emails in mailsift's answer for this page. */
      found: number;
      /** Emails of this page the job did not have yet. */
      added: number;
      /** Gmail's mark for the next page, or null when this was the last one. */
      nextPageToken: string | null;
    }
  /** This company has no such job. */
  | { outcome: "job_not_found" }
  /** The job's requirements are not confirmed, or the job is closed. */
  | { outcome: "job_not_open" }
  /** The company has no mailbox connected. */
  | { outcome: "mailbox_not_connected" }
  /** The connected mailbox is not the one the job's list came from. */
  | { outcome: "mailbox_differs" };

/**
 * Asks the company's mailbox for one page of a job's emails and adds them to
 * the job's list.
 *
 * It is safe to run twice: an email the job already has is skipped, so the
 * same page saved again adds nothing. It only ever adds rows.
 *
 * It throws when the mailbox could not be asked (a `MailboxError`, with "a
 * second try can help: yes or no") and when the database fails. The caller,
 * a work item, decides about another try.
 *
 * `tenantId` must come from a checked work item, never from a request.
 * `pageToken` is null for the first page.
 */
export async function searchMailPage(
  deps: MailSearchDeps,
  input: { tenantId: string; jobId: string; traceId: string; pageToken: string | null; now?: Date },
): Promise<MailSearchPageResult> {
  const { tenantId, jobId, traceId, pageToken } = input;

  const job = await deps.jobs.findById(tenantId, jobId);
  if (!job) return { outcome: "job_not_found" };
  if (job.status !== "open") return { outcome: "job_not_open" };

  const connection = await deps.connections.find(tenantId);
  if (!connection) return { outcome: "mailbox_not_connected" };

  // A job's list belongs to the mailbox it was first read from: the IDs in
  // it exist nowhere else. A job with no list yet takes the mailbox that is
  // connected now.
  const mailboxAddress = job.mailbox_address ?? connection.email_address;
  if (!sameMailboxAddress(mailboxAddress, connection.email_address)) {
    return { outcome: "mailbox_differs" };
  }

  const search: MailSearch = {
    // One of the job's phrases must be in the subject. All phrases go into
    // one search, so the pages are walked once.
    subject_any: job.subject_words,
    after: mailSearchStart(job.posting_date, input.now).from,
    // An applicant sends the CV as a PDF or a Word file. An email with
    // neither is not listed.
    attachment_types: ["pdf", "docx"],
    page_size: MAIL_SEARCH_PAGE_SIZE,
    ...(pageToken === null ? {} : { page_token: pageToken }),
  };

  let page;
  try {
    // The mailbox is looked at once more at the moment of the call, so a
    // disconnect or another mailbox connected a moment ago is not missed.
    page = await deps.mailboxes.searchMail({ tenantId, traceId }, search, { mailboxAddress });
  } catch (error) {
    if (error instanceof MailboxNotConnectedError) return { outcome: "mailbox_not_connected" };
    if (error instanceof MailboxChangedError) return { outcome: "mailbox_differs" };
    throw error;
  }

  const emails: NewJobEmail[] = [];
  for (const item of page.items) {
    const email = toNewJobEmail(item);
    if (email) emails.push(email);
  }
  const unusable = page.items.length - emails.length;
  if (unusable > 0) {
    // A count, never a subject or a sender.
    deps.logger.warn("mail search: emails with no usable time or ID were not listed", {
      traceId,
      tenantId,
      jobId,
      unusable,
    });
  }

  const added = await deps.jobEmails.addNew(tenantId, jobId, emails);

  // With its first rows the job is tied to this mailbox. A search that found
  // nothing ties it to none. Asked for again by a second run of this page:
  // a job that has a mailbox keeps it.
  if (job.mailbox_address === null && emails.length > 0) {
    await deps.jobs.noteMailbox(tenantId, jobId, connection.email_address);
  }

  return {
    outcome: "listed",
    found: page.items.length,
    added,
    nextPageToken: page.next_page_token,
  };
}
