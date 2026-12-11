import type { SupabaseClient } from "@supabase/supabase-js";
import { toDatabaseError } from "./database.js";
import { forTenant } from "./tenant-db.js";

// The longest each box of the fact sheet may be. The table keeps the same
// limits, so a longer value would be refused by the database.
export const CANDIDATE_NAME_MAX = 200;
export const CANDIDATE_PLACE_MAX = 100;
export const CANDIDATE_ROLE_MAX = 200;
export const CANDIDATE_EDUCATION_MAX = 300;
export const CANDIDATE_SUMMARY_MAX = 1000;
/** The most skills a candidate has, and the longest one of them may be. Starting values. */
export const CANDIDATE_SKILLS_MAX = 15;
export const CANDIDATE_SKILL_MAX = 50;
/** The most links a candidate has, and the longest one of them may be. */
export const CANDIDATE_LINKS_MAX = 10;
export const CANDIDATE_LINK_MAX = 300;
export const CANDIDATE_EMAIL_MAX = 320;
export const CANDIDATE_PHONE_MAX = 40;
/** A person's years of work experience are a whole number in this range. */
export const CANDIDATE_YEARS_MAX = 60;

/**
 * A candidate that is about to be saved: which of the email's files is the
 * CV, and the fact sheet. A box the CV says nothing about is null, and a
 * list is then empty.
 *
 * The AI fills the boxes from `name` to `links`. Code fills `emailAddress`
 * and `phone` from what masking found in the CV's text: the AI never sees
 * them.
 */
export type NewCandidate = {
  /** The CV file's place among the email's kept files, from 1. */
  cvFilePosition: number;
  name: string;
  city: string | null;
  country: string | null;
  /** Whole years of work experience. */
  totalYears: number | null;
  /** The present or latest job: the title and the employer. */
  presentRole: string | null;
  /** The highest degree. */
  education: string | null;
  skills: string[];
  summary: string | null;
  links: string[];
  /** In small letters. It is what makes two CVs of a job the same applicant. */
  emailAddress: string | null;
  phone: string | null;
};

/**
 * How saving a candidate ended.
 *
 *   saved      a new candidate; the email is `candidate`
 *   replaced   the applicant was a candidate already, from an older email:
 *              the row is filled anew from this one, and the older email is
 *              `duplicate`
 *   duplicate  the applicant is a candidate already, from a newer email:
 *              the row stays, and this email is `duplicate`
 *   not_mine   the email is not fetched for this round any more (HR left it
 *              out, or the item ran a second time); nothing was changed
 */
export type SaveCandidateResult = "saved" | "replaced" | "duplicate" | "not_mine";

const RESULTS: readonly string[] = ["saved", "replaced", "duplicate", "not_mine"];

/**
 * The candidates table: one row per candidate of one job, with the fact
 * sheet. A person who applies to two jobs is two rows, and neither touches
 * the other.
 *
 * Within one job, two emails whose CVs hold the same email address are the
 * same applicant, and the newest CV wins. The database function behind
 * `save` applies that rule, in one place.
 *
 * Company separation: every function takes the company's ID first and
 * reaches the table only through `forTenant`.
 */
export class CandidateRepository {
  constructor(private readonly db: SupabaseClient) {}

  /**
   * Saves what the AI read from an email's CV, as one step in the database:
   * the candidate's row is added or filled anew, and the email's reading
   * status is set, together with the older email's when a newer CV replaces
   * it.
   *
   * It goes through a database function, because these statements must not
   * be split. A program that dies between the row and the status would
   * leave a candidate whose email is read a second time and marked as a
   * duplicate of itself. The function locks the job first, as the "Leave
   * out" functions do, so a "Leave out" cannot land in between and two
   * items that read the two emails of one applicant come one after the
   * other.
   *
   * It is safe to run twice: the second run answers `not_mine`. `jobId`,
   * `runId` and `emailId` must have the form of an ID.
   */
  async save(
    tenantId: string,
    jobId: string,
    runId: string,
    emailId: string,
    candidate: NewCandidate,
  ): Promise<SaveCandidateResult> {
    const { data, error } = await forTenant(this.db, tenantId).call("save_candidate", {
      p_job_id: jobId,
      p_run_id: runId,
      p_email_id: emailId,
      p_cv_file_position: candidate.cvFilePosition,
      p_facts: {
        name: candidate.name,
        city: candidate.city,
        country: candidate.country,
        total_years: candidate.totalYears,
        present_role: candidate.presentRole,
        education: candidate.education,
        skills: candidate.skills,
        summary: candidate.summary,
        links: candidate.links,
        email_address: candidate.emailAddress,
        phone: candidate.phone,
      },
    });

    if (error) throw toDatabaseError("candidates save", error);
    if (typeof data !== "string" || !RESULTS.includes(data)) {
      throw new Error("save_candidate gave an answer that is not one of its words");
    }
    return data as SaveCandidateResult;
  }
}
