// The free check on a fetched email: can the product read any of its files?
//
// It is code, costs nothing and needs no AI. An email goes on to the later
// steps when at least one of its PDF and Word files has text. Every other
// email is finished as "could not be read", with the reason: HR finds it on
// that list and opens the original in the mailbox. Nothing is dropped
// silently, because code cannot know whether a file it cannot read came
// from a real applicant.
//
// What the check does not do: it does not look for the same file or the
// same person twice, and it does not tell a newsletter from an application.
// Both were decided on 2026-12-10 (docs/decisions.md).

import type { JobEmailCouldNotRead, NewJobEmailFile } from "../job-emails.repository.js";

/**
 * A file counts as having text only from this many characters on, spaces
 * and line breaks not counted. Some scanner apps write a few words into a
 * scanned page ("Scanned by CamScanner"); such a file must not go to the AI
 * as if it were a CV. A real CV has thousands of characters. A starting
 * value.
 */
export const FILE_TEXT_MIN_CHARS = 200;

const SPACES = /\s+/g;

/** Whether a file's text is long enough to count as text; see `FILE_TEXT_MIN_CHARS`. */
export function hasEnoughText(text: string): boolean {
  return text.replace(SPACES, "").length >= FILE_TEXT_MIN_CHARS;
}

/** What the free check says about an email's files. */
export type EmailFilesCheck =
  /** At least one file has text: the email goes on. */
  | { readable: true }
  /** No file has text: the email is finished as "could not be read". */
  | { readable: false; reason: JobEmailCouldNotRead };

/**
 * Looks at the files of a fetched email, as they are about to be saved.
 *
 * With no file that has text, the reason is the one of the email's first
 * file, in the email's own order, or `no_file` when the email has no PDF
 * and no Word file at all.
 */
export function checkEmailFiles(files: readonly NewJobEmailFile[]): EmailFilesCheck {
  if (files.some((file) => file.text !== null)) return { readable: true };
  return { readable: false, reason: files[0]?.noTextReason ?? "no_file" };
}
