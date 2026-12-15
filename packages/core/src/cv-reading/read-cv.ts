// The AI step of reading one email: is one of its files a CV, and if so,
// who is the person? The answer becomes a candidate with a fact sheet.
//
// It is the first of two AI calls for a CV. This one knows nothing of the
// job: the fact sheet is the same form for every job and every company. The
// second call, the ticks against a job's requirements, is a later task.
//
// Four pieces, in the order they are used:
//
//   instructionsFor  our words to the model
//   cvAnswerSchema   the fixed form of its answer
//   checkCvAnswer    the check by code, run on the answer
//   readJobEmailCv   reads the saved texts, makes the call, saves the result
//
// The model gets the text of the email's files with the contact details
// hidden (the AI wrapper masks every text that says `mask: true`). So the
// email address and the phone of a candidate never come from the model:
// code takes them from the CV's own text.
//
// The examples inside the instructions are made up on purpose. None of them
// is a person or a line of the test set: the eval measures this call on
// those CVs, and a CV the model was shown the answer for measures nothing.
//
// The rules were decided on 2026-12-11 (docs/decisions.md, task 29).

import { z } from "zod";
import type { AiCaller } from "../ai/call.js";
import {
  CANDIDATE_EDUCATION_MAX,
  CANDIDATE_EMAIL_MAX,
  CANDIDATE_LINK_MAX,
  CANDIDATE_LINKS_MAX,
  CANDIDATE_NAME_MAX,
  CANDIDATE_PHONE_MAX,
  CANDIDATE_PLACE_MAX,
  CANDIDATE_ROLE_MAX,
  CANDIDATE_SKILL_MAX,
  CANDIDATE_SKILLS_MAX,
  CANDIDATE_SUMMARY_MAX,
  CANDIDATE_YEARS_MAX,
  type CandidateRepository,
} from "../candidates.repository.js";
import type { JobEmailRepository } from "../job-emails.repository.js";
import type { Logger } from "../logger.js";
import { maskText } from "../masking/mask-text.js";

/**
 * The most files of one email the model gets: the first ones that have
 * text, in the email's own order. A CV, a cover letter and one more. A
 * starting value.
 */
export const CV_FILES_SENT_MAX = 3;

/**
 * The longest text of one file the model gets; what is over it is cut. Each
 * file has its own cut, so a long portfolio in front cannot use up the room
 * of the CV behind it. About 5,000 tokens, and well over a long CV. A
 * starting value.
 */
export const CV_FILE_CHARS_MAX = 20_000;

/** The cap on the answer's length. A full fact sheet is about 300 tokens. */
const MAX_OUTPUT_TOKENS = 1_500;

/** The names the files are given to the model under, in the order they are sent. */
const FILE_LABELS = ["first_file", "second_file", "third_file"] as const;

const INSTRUCTIONS = `You read the text of the files that came with an email to a company's hiring mailbox, and you fill a fixed form about the person who applied. You are given one to three files, named first_file, second_file and third_file. Most emails have only first_file.

STEP 1: IS ONE OF THE FILES A CV?
- A CV (a resume) is a person's own account of their working life: who they are, where they worked or studied, what they can do. A short CV, the CV of a student with no job yet and a CV in any language are all CVs.
- Not a CV: an invoice, a newsletter, a brochure, a job advert, a form, a contract, and, when it comes alone, a cover letter, a certificate or a collection of work samples.
- When one file is a CV: isCv is true and cvFile names that file. When several are, name the most complete one.
- When no file is a CV: isCv is false, cvFile is "first_file", every text is "", totalYears is null and every list is empty. Do nothing more.

STEP 2: FILL THE FORM FROM THE CV FILE
- The CV file is your only source. Do not use the other files, and use nothing you know from elsewhere.
- When the CV does not state something, leave that box empty: "" for a text, null for totalYears, an empty list for a list. Never guess, and never fill a box with what is usual or likely.

THE BOXES
- name: the person's full name, spelled as in the CV, with normal capitals: "MARIA LOPEZ" is written "Maria Lopez".
- city and country: where the person lives, only as given at the top of the CV or with its contact details. Use the same words as the CV: "UAE" stays "UAE". The place of a job or of a school does not say where the person lives: when the top of the CV gives no place, leave both empty.
- totalYears: the years of work experience, as a whole number.
  First look whether the CV states the total itself, as in "7+ years of experience": then use that number, 7. Only a total of the whole working life counts. A number of years in one skill ("5 years of Python") or in one job is not a total.
  Only when the CV states no total, count it: take each job on its own, work out how long it lasted from its start date to its end date, and add these lengths up. A job that runs until "present" or "now" ends at today's date, given below. Time in two jobs at once counts once, and a gap between two jobs counts as nothing. Never take the year of today minus the year of the first job. Internships and freelance work count; study does not. Round the sum down: 9 years and 8 months is 9.
- presentRole: the present job, or the latest one when none is marked as present: the job title, the word "at", the employer, as in "Accountant at Northside Traders". Only the title when no employer is given.
- education: the highest degree: the degree, the subject and the school, as in "BSc Accounting, City University".
- skills: at most 15 skills, tools or methods the CV names, the most important first. Each is a short name, not a sentence, in its common official name: "JS" is "JavaScript", "ReactJS" and "React.js" are "React", "Postgres" is "PostgreSQL", "MS Excel" is "Excel". You may tidy the name of a skill the CV names. Never add a skill the CV does not name.
- summary: two or three plain sentences in English about the person's working life, for a recruiter who has not opened the CV: the field, the experience and the main strengths. Facts from the CV only, no praise and no contact details.
- links: the web addresses that are written out in the CV, such as a LinkedIn, GitHub or portfolio address, exactly as written, at most 10. A word such as "LinkedIn" with no address is not a link. An email address is not a link.

In the text, email addresses and long numbers were replaced by the words [EMAIL] and [NUMBER]. Never write these two words into the form.`;

/**
 * Added to the instructions when HR has said "this is a CV" with "Read it
 * anyway": the model said "not a CV" of this email before, and a person who
 * looked at it says otherwise.
 */
const CONFIRMED = `A person at the company has looked at these files and confirms that one of them is the applicant's CV, although it may not look like a usual CV. So do not answer "not a CV": isCv is true, cvFile names the file that is most like a CV, and you fill the form from that file as far as it goes.`;

/**
 * Our words to the model, with the date a job that runs "until present" is
 * counted to, and with HR's word when HR has given it.
 */
function instructionsFor(today: Date, confirmed: boolean): string {
  const date = `Today's date is ${today.toISOString().slice(0, 10)}.`;
  return [INSTRUCTIONS, ...(confirmed ? [CONFIRMED] : []), date].join("\n\n");
}

/**
 * The form of the model's answer. OpenAI is made to fill exactly this (its
 * "strict" form), and the wrapper checks the answer against it again. A
 * text box that is empty is "", so only `totalYears` needs a null. The
 * strict form has no rule for a text's length or a list's size; those are
 * for `checkCvAnswer`.
 */
const cvAnswerSchema = z.object({
  isCv: z.boolean(),
  cvFile: z.enum(FILE_LABELS),
  name: z.string(),
  city: z.string(),
  country: z.string(),
  totalYears: z.number().nullable(),
  presentRole: z.string(),
  education: z.string(),
  skills: z.array(z.string()),
  summary: z.string(),
  links: z.array(z.string()),
});

export type CvAnswer = z.infer<typeof cvAnswerSchema>;

/** The boxes of the fact sheet the AI fills, after the check by code. */
export type CvFacts = {
  name: string;
  city: string | null;
  country: string | null;
  totalYears: number | null;
  presentRole: string | null;
  education: string | null;
  skills: string[];
  summary: string | null;
  links: string[];
};

/** What the model said about an email's files, after the check by code. */
export type CvReading =
  | { isCv: false }
  /** `cvIndex` is the CV's place among the texts that were sent, from 0. */
  | { isCv: true; cvIndex: number; facts: CvFacts };

/**
 * Why an answer was refused. Only the name can refuse an answer, and the
 * file the model points at: every other box that is wrong is emptied.
 *
 *   no_name         it says "CV" and gives no name
 *   name_not_in_cv  the name it gives does not stand in the CV's text
 *   file_not_sent   several files were sent, and it names one that was not
 *   said_not_a_cv   it says "not a CV" of an email HR has confirmed as one
 */
export type CvRefusal = "no_name" | "name_not_in_cv" | "file_not_sent" | "said_not_a_cv";

/** Postgres cannot store this character in a text column. */
const NUL = /\u0000/g;

/** A text with the spaces around it gone and several spaces inside made one. */
const tidy = (text: string): string => text.replace(NUL, "").replace(/\s+/g, " ").trim();

/** A text as its letters and digits only, in small letters: what two spellings are compared by. */
const lettersOf = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/**
 * Whether a value stands in a text. Capitals, spaces, line breaks and signs
 * do not count, so a name in capital letters or an address broken over two
 * lines is still found. `letters` is the text as `lettersOf` gives it.
 */
function standsIn(letters: string, value: string): boolean {
  const wanted = lettersOf(value);
  return wanted !== "" && letters.includes(wanted);
}

/** A text box: tidied and cut at its longest length, or null when it is empty. */
function box(text: string, max: number): string | null {
  const value = tidy(text).slice(0, max).trim();
  return value === "" ? null : value;
}

/**
 * A list box: each item tidied; an empty one, one that is too long to be
 * what the box asks for, one that does not pass `keep` and one that is
 * there twice (capitals not counted) are dropped; at most `most` stay.
 */
function list(
  items: readonly string[],
  limits: { most: number; longest: number },
  keep: (item: string) => boolean = () => true,
): string[] {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const item of items) {
    const value = tidy(item);
    const key = value.toLowerCase();
    if (value === "" || value.length > limits.longest || seen.has(key) || !keep(value)) continue;
    seen.add(key);
    kept.push(value);
    if (kept.length === limits.most) break;
  }
  return kept;
}

/**
 * The check by code on the model's answer. It asks whether the answer can
 * be used, never whether the person is good: a weak CV passes like a strong
 * one.
 *
 * `sent` holds the texts as the model got them, masked and cut, in the
 * order they were sent.
 *
 * What the model copies from the CV is looked for in the CV's text: the
 * name, the city, the country and the links. What it works out or words
 * itself (the years, the skills in their official names, the role, the
 * education, the summary) cannot be looked for, and is measured by the
 * eval.
 *
 * Refused: see `CvRefusal`. Everything else that is wrong is emptied and
 * the rest of the answer kept: a city or country that does not stand in the
 * text, a link that does not, years outside 0 to 60.
 */
export function checkCvAnswer(
  answer: CvAnswer,
  sent: readonly string[],
): { ok: true; reading: CvReading } | { ok: false; why: CvRefusal } {
  if (!answer.isCv) return { ok: true, reading: { isCv: false } };

  let cvIndex = FILE_LABELS.indexOf(answer.cvFile);
  if (cvIndex >= sent.length) {
    // With one file there is nothing to choose. With several, code cannot
    // know which one the model read.
    if (sent.length !== 1) return { ok: false, why: "file_not_sent" };
    cvIndex = 0;
  }
  const cvLetters = lettersOf(sent[cvIndex] ?? "");

  const name = box(answer.name, CANDIDATE_NAME_MAX);
  if (name === null) return { ok: false, why: "no_name" };
  // Word by word, so "Lopez, Maria" in the CV and "Maria Lopez" in the
  // answer are the same name.
  if (!name.split(" ").every((word) => lettersOf(word) === "" || standsIn(cvLetters, word))) {
    return { ok: false, why: "name_not_in_cv" };
  }

  const place = (text: string): string | null => {
    const value = box(text, CANDIDATE_PLACE_MAX);
    return value !== null && standsIn(cvLetters, value) ? value : null;
  };

  const years = answer.totalYears === null ? null : Math.floor(answer.totalYears);

  return {
    ok: true,
    reading: {
      isCv: true,
      cvIndex,
      facts: {
        name,
        city: place(answer.city),
        country: place(answer.country),
        totalYears: years !== null && years >= 0 && years <= CANDIDATE_YEARS_MAX ? years : null,
        presentRole: box(answer.presentRole, CANDIDATE_ROLE_MAX),
        education: box(answer.education, CANDIDATE_EDUCATION_MAX),
        skills: list(answer.skills, { most: CANDIDATE_SKILLS_MAX, longest: CANDIDATE_SKILL_MAX }),
        summary: box(answer.summary, CANDIDATE_SUMMARY_MAX),
        // A link counts as written out in the CV also when the model put
        // "https://" in front of it.
        links: list(answer.links, { most: CANDIDATE_LINKS_MAX, longest: CANDIDATE_LINK_MAX }, (link) =>
          standsIn(cvLetters, link.replace(/^https?:\/\//i, "")),
        ),
      },
    },
  };
}

export type ReadCvDeps = {
  ai: AiCaller;
  jobEmails: Pick<JobEmailRepository, "findForReading" | "listEmailTexts" | "markNotACv">;
  candidates: Pick<CandidateRepository, "save">;
  logger: Logger;
};

/** How the AI step of one email ended. */
export type ReadCvResult =
  /** A new candidate is saved. */
  | { outcome: "candidate" }
  /** The applicant was a candidate already; this newer CV took the older one's place. */
  | { outcome: "candidate_replaced" }
  /** The applicant is a candidate already, from a newer email. This email is a duplicate. */
  | { outcome: "duplicate" }
  /** None of the email's files is a CV. No candidate was made. */
  | { outcome: "not_a_cv" }
  /**
   * The email is not this item's to read: HR left it out, or the item ran a
   * second time after it had saved. Nothing was changed.
   */
  | { outcome: "not_mine" };

/**
 * Reads the saved texts of one fetched email with the AI model and saves
 * the result: a candidate, "not a CV" or a duplicate.
 *
 * It needs the email to be fetched for this round. It reads the first files
 * that have text, each cut at its longest length, hands them to the model
 * with the contact details hidden, checks the answer, takes the email
 * address and the phone from the CV file's own text, and saves.
 *
 * It is safe to run twice: the save happens only while the email is still
 * fetched for this round, so a second run after a save changes nothing. A
 * second run before the save pays for a second call.
 *
 * It throws an `AiCallError` when the call gave no usable answer (the
 * provider was away or slow, or the answer did not pass the check), and
 * whatever the database throws. The caller, a work item, decides about
 * another try.
 *
 * `tenantId` must come from a checked work item, never from a request.
 * `today` is the date a job "until present" is counted to; left out, it is
 * now.
 */
export async function readJobEmailCv(
  deps: ReadCvDeps,
  input: {
    tenantId: string;
    jobId: string;
    emailId: string;
    workRunId: string;
    traceId: string;
    today?: Date;
  },
): Promise<ReadCvResult> {
  const { tenantId, jobId, emailId, workRunId, traceId } = input;

  // Looked at before the call, so an email HR left out a moment ago costs
  // no AI money. The save looks again, as one step with the saving.
  const email = await deps.jobEmails.findForReading(tenantId, jobId, emailId);
  if (
    !email ||
    email.reading_status !== "fetched" ||
    email.reading_run_id !== workRunId ||
    email.left_out_at !== null
  ) {
    return { outcome: "not_mine" };
  }

  const files = await deps.jobEmails.listEmailTexts(tenantId, emailId, CV_FILES_SENT_MAX);
  // A fetched email has a file with text. With none, a "Leave out" took the
  // texts away in this moment.
  if (files.length === 0) return { outcome: "not_mine" };

  const texts = files.map((file) => file.text.slice(0, CV_FILE_CHARS_MAX));

  // HR clicked "Read it anyway" on this email: the model is told so, and an
  // answer "not a CV" is refused, which tries the call again.
  const confirmed = email.cv_confirmed_at !== null;

  // The wrapper's check answers only "use it" or "refuse it". What the
  // check made of the answer, and why it refused one, is kept here.
  const checked: { reading: CvReading | null; refused: CvRefusal | null } = {
    reading: null,
    refused: null,
  };

  try {
    await deps.ai.call({
      purpose: "cv_read",
      tenantId,
      jobId,
      traceId,
      instructions: instructionsFor(input.today ?? new Date(), confirmed),
      // The text of a person: always masked. Each file is its own block.
      data: texts.map((text, index) => ({
        label: FILE_LABELS[index] ?? "first_file",
        text,
        mask: true,
      })),
      answer: { name: "cv_read", schema: cvAnswerSchema },
      check: (given, sent) => {
        if (confirmed && !given.isCv) {
          checked.refused = "said_not_a_cv";
          return null;
        }
        const result = checkCvAnswer(given, sent);
        if (!result.ok) {
          checked.refused = result.why;
          return null;
        }
        checked.reading = result.reading;
        return given;
      },
      maxOutputTokens: MAX_OUTPUT_TOKENS,
    });
  } catch (error) {
    // A fixed word and IDs, never the answer or the text.
    if (checked.refused !== null) {
      deps.logger.warn("cv reading: the answer did not pass the check", {
        traceId,
        tenantId,
        jobId,
        emailId,
        why: checked.refused,
      });
    }
    throw error;
  }

  // The call returned, so the check accepted the answer and set this.
  const read = checked.reading;
  if (read === null) throw new Error("The CV call returned without a checked answer");

  if (!read.isCv) {
    const marked = await deps.jobEmails.markNotACv(tenantId, jobId, workRunId, emailId);
    return { outcome: marked ? "not_a_cv" : "not_mine" };
  }

  // The contact details come from the CV file's own text, as it was sent
  // but not masked: the first email address and the first phone in it.
  const cvFile = files[read.cvIndex];
  const cvText = texts[read.cvIndex];
  if (cvFile === undefined || cvText === undefined) {
    throw new Error("The checked answer names a file that was not sent");
  }
  const found = maskText(cvText);
  const emailAddress = found.emails.find((address) => address.length <= CANDIDATE_EMAIL_MAX) ?? null;
  const phone = found.phones.find((number) => number.length <= CANDIDATE_PHONE_MAX) ?? null;

  const saved = await deps.candidates.save(tenantId, jobId, workRunId, emailId, {
    cvFilePosition: cvFile.position,
    ...read.facts,
    emailAddress,
    phone,
  });

  if (saved === "saved") return { outcome: "candidate" };
  if (saved === "replaced") return { outcome: "candidate_replaced" };
  if (saved === "duplicate") return { outcome: "duplicate" };
  return { outcome: "not_mine" };
}
