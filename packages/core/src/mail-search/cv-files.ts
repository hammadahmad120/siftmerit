// Which files of an email count as a possible CV: a PDF or a Word (.docx)
// file. The rule is written once, here. The mail search uses it for the file
// names it lists, and the CV reading for the files whose text it keeps, so
// the two can never disagree about an email's files.

import type { JobEmailFileKind } from "../job-emails.repository.js";

/** The kinds the mailbox reports for a PDF and a Word file. */
const KIND_OF_MIME: Record<string, JobEmailFileKind> = {
  "application/pdf": "pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
};

/** The end of a file name that says the same. */
const KIND_IN_NAME = /\.(pdf|docx)$/i;

/**
 * The kind of a file an applicant sends a CV as, or null for any other file,
 * such as the picture in a signature or an old Word file (.doc).
 *
 * A file counts by the kind the mailbox reports or by the end of its name,
 * so a CV named without ".pdf" still counts. When both speak, the mailbox's
 * kind wins: it is what the mail reader goes by when it turns the file into
 * text.
 */
export function cvFileKind(file: { filename: string; mime: string }): JobEmailFileKind | null {
  // The part before a ";", as in "application/pdf; name=cv.pdf".
  const mime = file.mime.toLowerCase().split(";")[0]?.trim() ?? "";
  const byMime = KIND_OF_MIME[mime];
  if (byMime) return byMime;

  const inName = KIND_IN_NAME.exec(file.filename.trim())?.[1]?.toLowerCase();
  return inName === "pdf" || inName === "docx" ? inName : null;
}
