// The first step of reading one email: fetch it from the mailbox, look
// whether any of its files can be read, and save the text of its files.
//
// From an email the product takes the text of its PDF and Word files, never
// the files themselves and never the email's own message. The text of every
// such file is kept, each on its own: which of them is the CV is decided by
// a later step. A file of another kind, such as the picture in a signature,
// is passed over.
//
// Before the save comes the free check (`free-check.ts`): an email with at
// least one file that has text is saved as fetched and goes on; an email
// with none is saved as "could not be read", and the product is finished
// with it. The check and the save are one step, so no email is ever saved
// as fetched without having passed it.
//
// This file does one email: look whether it is still to be read, ask the
// mailbox, tidy, check, save. The work item around it (the worker's
// handler) decides about another try.

import {
  JOB_EMAIL_FILE_NAME_MAX,
  JOB_EMAIL_FILE_TEXT_MAX,
  JOB_EMAIL_FILES_KEPT_MAX,
  type JobEmailCouldNotRead,
  type JobEmailRepository,
  type NewJobEmailFile,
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
import { MailboxError } from "../mailbox/errors.js";
import type { FetchedEmail, FetchedEmailFile } from "../mailbox/mailsift-client.js";
import { cvFileKind } from "../mail-search/cv-files.js";
import type { WorkRunError, WorkRunRepository } from "../work-runs.repository.js";
import { checkEmailFiles, hasEnoughText } from "./free-check.js";
import { stopReadingRound } from "./round.js";

/**
 * A file over this size gets no text from mailsift (its own limit, 10 MB).
 * mailsift reports such a file and a file of an unknown kind with the same
 * word, so the size tells them apart here.
 */
const TOO_BIG_BYTES = 10 * 1024 * 1024;

/** Postgres cannot store this character in a text column. */
const NUL = /\u0000/g;

/**
 * A file came back as "could not be read", and this is not the item's last
 * try. mailsift says the same for a file that is really broken and for one
 * it could not download from Gmail at that moment. So the word is not
 * believed at once: the try counts as failed and the email is fetched again.
 * On the last try the file is saved as broken.
 */
export class FileNotReadError extends Error {
  constructor() {
    super("A file of the email could not be read; the email is fetched again");
    this.name = "FileNotReadError";
  }
}

export type CvReadingDeps = {
  jobs: Pick<JobRepository, "findById">;
  jobEmails: Pick<
    JobEmailRepository,
    "findForReading" | "saveReading" | "countUnfinishedInRound" | "returnQueuedToWaiting"
  >;
  connections: Pick<MailboxConnectionRepository, "find">;
  mailboxes: Pick<CompanyMailboxes, "getEmail">;
  workRuns: Pick<WorkRunRepository, "markDone" | "markFailed">;
  logger: Logger;
};

/** How the fetch of one email ended. */
export type FetchEmailResult =
  /**
   * The text of its files is saved, and at least one of them has text.
   * `files` were kept, `withText` of them have text. `downloaded` is every
   * file of the email that the mail reader downloaded, a picture in a
   * signature too: what the call cost at Gmail.
   */
  | { outcome: "fetched"; files: number; withText: number; downloaded: number }
  /**
   * An earlier try of this item fetched the email and saved its text, and
   * failed at a later step. Nothing was asked of the mailbox this time.
   */
  | { outcome: "already_fetched" }
  /**
   * The email was fetched and none of its files has text. Saved as its
   * result, with `reason`; nothing reads it a second time. `files` were
   * kept, each with its own reason.
   */
  | { outcome: "could_not_read"; reason: JobEmailCouldNotRead; files: number; downloaded: number }
  /** The email is no longer in the mailbox. Saved as its result; nothing to try again. */
  | { outcome: "not_in_mailbox" }
  /**
   * The email is not this item's to read: HR left it out, the round was
   * stopped, the job is gone, or the item ran a second time after it had
   * saved. Nothing was changed.
   */
  | { outcome: "not_mine" }
  /**
   * The round was stopped as a whole, and its queued emails wait again. No
   * second try of this item would change the reason.
   */
  | { outcome: "round_stopped"; reason: WorkRunError };

/**
 * One file of mailsift's answer as a row to save, or null for a file that is
 * no PDF and no Word file. `brokenIsFinal` is false while the item has
 * tries left; see `FileNotReadError`.
 */
function toFile(file: FetchedEmailFile, brokenIsFinal: boolean): NewJobEmailFile | null {
  const fileKind = cvFileKind(file);
  if (fileKind === null) return null;

  const base = {
    fileName: file.filename.replace(NUL, "").slice(0, JOB_EMAIL_FILE_NAME_MAX).trim(),
    fileKind,
    sizeBytes: Math.max(0, Math.round(file.size)),
  };
  const none = (noTextReason: NewJobEmailFile["noTextReason"]): NewJobEmailFile => ({
    ...base,
    text: null,
    textCut: false,
    noTextReason,
  });

  if (file.skipped_reason === "NO_TEXT_LAYER") return none("no_text");
  if (file.skipped_reason === "ATTACHMENT_UNSUPPORTED") {
    return none(file.size > TOO_BIG_BYTES ? "too_big" : "broken");
  }
  if (file.skipped_reason === "PARSE_FAILED") {
    if (!brokenIsFinal) throw new FileNotReadError();
    return none("broken");
  }

  const whole = (file.text ?? "").replace(NUL, "");
  // A file that gave nothing, or only a few words, holds no text to read:
  // a scanned page can carry a line of its scanner app. Such text is not
  // kept.
  if (!hasEnoughText(whole)) return none("no_text");

  return {
    ...base,
    // mailsift cuts at the same length already. This is the guard for a
    // mailsift that is set up with a longer one: the table takes no more.
    text: whole.slice(0, JOB_EMAIL_FILE_TEXT_MAX),
    textCut: file.truncated || whole.length > JOB_EMAIL_FILE_TEXT_MAX,
    noTextReason: null,
  };
}

/** The PDF and Word files of a fetched email as rows to save, in the email's own order. */
export function filesToKeep(email: FetchedEmail, brokenIsFinal: boolean): NewJobEmailFile[] {
  const files: NewJobEmailFile[] = [];
  for (const file of email.attachments) {
    const kept = toFile(file, brokenIsFinal);
    if (kept) files.push(kept);
    if (files.length === JOB_EMAIL_FILES_KEPT_MAX) break;
  }
  return files;
}

/**
 * Fetches one email of a round from the company's mailbox and saves the
 * text of its files: as fetched when at least one file has text, and as
 * "could not be read" when none has.
 *
 * It is safe to run twice. The save happens only while the email is still
 * queued for this round, so a second run after a save changes nothing and
 * answers `already_fetched`, and a run for an email that HR left out in the
 * meantime changes nothing either.
 *
 * It throws when another try can find things well again: a `MailboxError`
 * (with "a second try can help: yes or no"), a `FileNotReadError`, or a
 * failure of the database. The caller, a work item, decides about another
 * try. It returns normally for every end that no second try would change.
 *
 * `tenantId` must come from a checked work item, never from a request.
 * `lastTry` says that the item has no try left after this one.
 *
 * `beforeMailCall` is run at the last moment before the mailbox is asked,
 * after every look that can end the work without a call. The work item uses
 * it to ask the speed guard for room. What it throws is passed on untouched.
 */
export async function fetchJobEmail(
  deps: CvReadingDeps,
  input: {
    tenantId: string;
    jobId: string;
    emailId: string;
    workRunId: string;
    traceId: string;
    lastTry: boolean;
    beforeMailCall?: () => Promise<void>;
  },
): Promise<FetchEmailResult> {
  const { tenantId, jobId, emailId, workRunId, traceId, lastTry } = input;

  // Looked at before the mailbox is asked, so an email HR left out a moment
  // ago costs no call. The save looks again, as one step with the saving.
  const email = await deps.jobEmails.findForReading(tenantId, jobId, emailId);
  if (!email || email.reading_run_id !== workRunId || email.left_out_at !== null) {
    return { outcome: "not_mine" };
  }
  // The text is saved already: this is a second try of the item, after its
  // AI step failed. The fetch is not repeated.
  if (email.reading_status === "fetched") return { outcome: "already_fetched" };
  if (email.reading_status !== "queued") return { outcome: "not_mine" };

  const stop = async (reason: WorkRunError): Promise<FetchEmailResult> => {
    await stopReadingRound(deps, tenantId, workRunId, reason);
    return { outcome: "round_stopped", reason };
  };

  const job = await deps.jobs.findById(tenantId, jobId);
  // The job is gone, and its emails and rounds went with it.
  if (!job) return { outcome: "not_mine" };
  if (job.status !== "open") return stop("job_not_open");

  const connection = await deps.connections.find(tenantId);
  if (!connection) return stop("mailbox_not_connected");

  // The email's ID exists only in the mailbox the job's list came from.
  const mailboxAddress = job.mailbox_address ?? connection.email_address;
  if (!sameMailboxAddress(mailboxAddress, connection.email_address)) return stop("mailbox_differs");

  await input.beforeMailCall?.();

  let fetched: FetchedEmail;
  try {
    // The mailbox is looked at once more at the moment of the call, so a
    // disconnect or another mailbox connected a moment ago is not missed.
    fetched = await deps.mailboxes.getEmail({ tenantId, traceId }, email.message_id, {
      mailboxAddress,
    });
  } catch (error) {
    // The mailbox itself cannot be read. Every email of the round would end
    // the same way, and none of them is at fault: the round stops, and its
    // emails wait for the next one.
    if (error instanceof MailboxNotConnectedError) return stop("mailbox_not_connected");
    if (error instanceof MailboxChangedError) return stop("mailbox_differs");
    if (error instanceof MailboxError) {
      // Google no longer accepts the mailbox secret. The mail client has
      // already asked Google for a new pass before it says this.
      if (error.code === "reconnect_needed") return stop("mailbox_access_ended");
      // Our own keys are refused: a fault of our setup, the same for every email.
      if (error.code === "setup_wrong") return stop("mailbox_setup");
      if (error.code === "not_found") {
        const saved = await deps.jobEmails.saveReading(tenantId, jobId, workRunId, emailId, {
          status: "not_in_mailbox",
        });
        return saved === "saved" ? { outcome: "not_in_mailbox" } : { outcome: "not_mine" };
      }
    }
    throw error;
  }

  const files = filesToKeep(fetched, lastTry);

  // The free check, on what is about to be saved. With no file that has
  // text the product is finished with the email: HR reads it in the mailbox.
  const check = checkEmailFiles(files);
  if (!check.readable) {
    const saved = await deps.jobEmails.saveReading(tenantId, jobId, workRunId, emailId, {
      status: "could_not_read",
      reason: check.reason,
      files,
    });
    if (saved !== "saved") return { outcome: "not_mine" };
    return {
      outcome: "could_not_read",
      reason: check.reason,
      files: files.length,
      downloaded: fetched.attachments.length,
    };
  }

  const saved = await deps.jobEmails.saveReading(tenantId, jobId, workRunId, emailId, {
    status: "fetched",
    files,
  });
  if (saved !== "saved") return { outcome: "not_mine" };

  return {
    outcome: "fetched",
    files: files.length,
    withText: files.filter((file) => file.text !== null).length,
    downloaded: fetched.attachments.length,
  };
}
