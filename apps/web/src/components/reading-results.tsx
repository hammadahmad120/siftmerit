"use client";

import { useEffect, useRef, useState } from "react";
import { FileNames, RowEnd } from "@/components/job-email-list";
import { ListDialog } from "@/components/list-dialog";
import { StateLabel, type StateTone } from "@/components/state-label";
import {
  ApiError,
  apiFailureMessage,
  listReadingEmails,
  type JobReading,
  type ReadingEmail,
  type ReadingList,
} from "@/lib/api";
import { QUIET_BUTTON_CLASSES } from "@/lib/styles";

/** What a popup says above its emails. */
const LISTS: Record<ReadingList, { title: string; intro: string }> = {
  not_a_cv: {
    title: "Not a CV",
    intro:
      "The AI read the files of these emails and found no CV in them, so they are not among the candidates. Open one in Gmail to look at it yourself. If it is a real CV, click “Read it anyway” and the AI reads it as one.",
  },
  duplicates: {
    title: "Duplicates",
    intro:
      "These applicants sent more than one email. The newest CV of each is among the candidates. These are their older emails.",
  },
  could_not_read: {
    title: "Could not be read",
    intro:
      "We could not read the file of these emails, so they are not among the candidates. Open each one in Gmail to read it there.",
  },
  failed: {
    title: "Had a problem",
    intro:
      "These emails were tried three times and did not get through. Nothing is known to be wrong with them, so try them again.",
  },
};

/**
 * The label at the end of a row, by the short fixed word the API sends: the
 * short form stands on the label, and the long one shows when the mouse
 * rests on it.
 */
const REASONS: Record<string, { label: string; more: string }> = {
  // Could not be read.
  no_text: {
    label: "Scanned or no text",
    more: "No text in the file. It may be a scanned page or a photo.",
  },
  broken: { label: "File could not be opened", more: "The file could not be opened." },
  too_big: { label: "Over 10 MB", more: "The file is over 10 MB." },
  no_file: { label: "No PDF or Word file", more: "No PDF or Word file in this email." },
  not_in_mailbox: {
    label: "No longer in the mailbox",
    more: "The email was deleted or moved out of the mailbox before it was read.",
  },
  // Had a problem.
  ai_failed: {
    label: "The AI did not answer",
    more: "The AI service gave no answer on any of the three tries.",
  },
  ai_answer_refused: {
    label: "The AI's answer could not be used",
    more: "The AI answered, and its answer did not pass our checks on any of the three tries.",
  },
  mailbox_unreachable: {
    label: "The mailbox did not answer",
    more: "The mailbox could not be reached on any of the three tries.",
  },
  fetch_refused: {
    label: "The email could not be fetched",
    more: "The mailbox did not hand this email over.",
  },
};

/** For a failure word this page does not know. */
const REASON_OTHER = {
  label: "Something went wrong on our side",
  more: "The reading of this email broke off on our side.",
};

/** The label of one row: its words, what the mouse shows, and its colour. Null for a row with none. */
function labelOf(
  list: ReadingList,
  reason: string | null,
): { label: string; more: string; tone: StateTone } | null {
  if (list === "not_a_cv") return null;
  if (list === "duplicates") {
    return {
      label: "A newer CV was read",
      more: "The same applicant sent a newer CV, and that one is the candidate.",
      tone: "plain",
    };
  }
  return { ...((reason && REASONS[reason]) || REASON_OTHER), tone: "amber" };
}

/** What the popup's list holds. */
type Shown = {
  emails: ReadingEmail[];
  /** Where the next emails start. Null when all are shown. */
  nextOffset: number | null;
  /** A call for emails is on its way. */
  loading: boolean;
  /** The last call failed. */
  problem: string | null;
};

const EMPTY: Shown = { emails: [], nextOffset: null, loading: false, problem: null };

const LINK_CLASSES =
  "mt-1 rounded text-sm font-medium text-brand-purple underline hover:no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-purple";

/**
 * One tile: a number, what it counts, and a link that opens its emails.
 * A tile with 0, or one that has no list, shows the number and the words.
 */
function Tile(props: { count: number; label: string; onOpen?: () => void }) {
  return (
    <div className="rounded-xl border border-brand-navy/15 bg-white p-5">
      <p className="text-3xl font-semibold">{props.count}</p>
      <p className="mt-1 text-sm font-medium">{props.label}</p>
      {props.onOpen && props.count > 0 ? (
        <button type="button" onClick={props.onOpen} className={LINK_CLASSES}>
          Open the emails
        </button>
      ) : null}
    </div>
  );
}

/**
 * The results of the reading: a row of five tiles under the step's main
 * card, and the popup a tile opens.
 *
 * - Candidates: a real CV with its fact sheet. It opens nothing here; the
 *   candidates have their own step.
 * - Not a CV: the AI read the email's files and none is a CV.
 * - Duplicates: an older email of an applicant whose newer CV was read.
 * - Could not be read: no file with text, or the email is gone from the
 *   mailbox.
 * - Had a problem: tried three times, and failed each time. Its button is
 *   "Try again", because it is the one result that is not final.
 *
 * "Not a CV" has a button too, "Read it anyway", for the few times the AI
 * is wrong about a real CV: HR's click has the email read once more, with
 * the AI told that a person says it holds a CV.
 *
 * The counts come from the step, which asks for the reading state anyway.
 * The emails of a list are asked for only when its popup is opened, 50 at a
 * time.
 *
 * `onTryAgain` starts a round of failed emails, one or (with `null`) all;
 * `onReadAnyway` starts a round of one "not a CV" email. Both answer
 * whether a round started; the popup closes when it did. `canStart` is
 * false while a round is in work: a job reads one round at a time. `note`
 * is what the last such click brought when no round started.
 */
export function ReadingResults(props: {
  jobId: string;
  counts: JobReading["counts"];
  canStart: boolean;
  note: string | null;
  onTryAgain: (emailId: string | null) => Promise<boolean>;
  onReadAnyway: (emailId: string) => Promise<boolean>;
}) {
  const { jobId, counts, canStart, note, onTryAgain, onReadAnyway } = props;

  // The list the popup shows. It is kept after closing, so the popup does
  // not lose its title while it goes away.
  const [list, setList] = useState<ReadingList>("could_not_read");
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState<Shown>(EMPTY);

  // Each opening of the popup has a number. An answer that arrives for an
  // earlier opening, or after the page was left, is dropped.
  const opening = useRef(0);
  useEffect(() => {
    return () => {
      opening.current += 1;
    };
  }, []);

  /** Asks for the emails of `which` from `offset` on and adds them to the ones shown. */
  async function load(which: ReadingList, offset: number, mine: number) {
    setShown((now) => ({ ...now, loading: true, problem: null }));
    try {
      const more = await listReadingEmails(jobId, which, offset);
      if (opening.current !== mine) return;
      setShown((now) => {
        // An email that is shown already is not shown twice.
        const known = new Set(now.emails.map((email) => email.id));
        return {
          emails: [...now.emails, ...more.emails.filter((email) => !known.has(email.id))],
          nextOffset: more.nextOffset,
          loading: false,
          problem: null,
        };
      });
    } catch (error) {
      if (opening.current !== mine) return;
      // A 401 has signed the user out already; the page guard takes over.
      const problem =
        error instanceof ApiError && error.status === 401 ? null : apiFailureMessage(error);
      setShown((now) => ({ ...now, loading: false, problem }));
    }
  }

  function show(which: ReadingList) {
    opening.current += 1;
    setList(which);
    setShown(EMPTY);
    setOpen(true);
    void load(which, 0, opening.current);
  }

  function close() {
    opening.current += 1;
    setOpen(false);
  }

  /** A click on a button of the popup. The popup closes when a round started. */
  async function start(call: () => Promise<boolean>) {
    const mine = opening.current;
    const started = await call();
    if (started && opening.current === mine) close();
  }

  const countOf: Record<ReadingList, number> = {
    not_a_cv: counts.notACv,
    duplicates: counts.duplicates,
    // An email that is gone from the mailbox could not be read either.
    could_not_read: counts.couldNotRead + counts.notInMailbox,
    failed: counts.failed,
  };

  const { emails, nextOffset, loading, problem } = shown;

  return (
    <>
      <section
        aria-label="Results of the reading"
        className="mt-5 grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-5"
      >
        <Tile count={counts.candidates} label="Candidates" />
        <Tile count={countOf.not_a_cv} label="Not a CV" onOpen={() => show("not_a_cv")} />
        <Tile count={countOf.duplicates} label="Duplicates" onOpen={() => show("duplicates")} />
        <Tile
          count={countOf.could_not_read}
          label="Could not be read"
          onOpen={() => show("could_not_read")}
        />
        <Tile count={countOf.failed} label="Had a problem" onOpen={() => show("failed")} />
      </section>

      <ListDialog
        open={open}
        title={`${LISTS[list].title} (${countOf[list]})`}
        intro={LISTS[list].intro}
        onClose={close}
      >
        {list === "failed" && emails.length > 1 ? (
          <div className="mb-3 flex justify-end">
            <button
              type="button"
              onClick={() => void start(() => onTryAgain(null))}
              disabled={!canStart}
              className={`disabled:opacity-60 ${QUIET_BUTTON_CLASSES}`}
            >
              Try all again
            </button>
          </div>
        ) : null}

        {note && (list === "failed" || list === "not_a_cv") ? (
          <p role="status" className="mb-3 text-sm font-medium">
            {note}
          </p>
        ) : null}

        {emails.length > 0 ? (
          <ul className="divide-y divide-brand-navy/10 border-y border-brand-navy/10">
            {emails.map((email) => {
              const label = labelOf(list, email.reason);
              return (
                <li key={email.id} className="py-3 text-sm">
                  {/* Who and when, with the link that opens the email. */}
                  <div className="flex items-center justify-between gap-4">
                    <p className="flex min-w-0 items-baseline gap-2">
                      <span className="truncate font-medium" title={email.senderName}>
                        {email.senderName}
                      </span>
                      {email.senderAddress ? (
                        <span
                          className="hidden truncate text-brand-light-navy sm:inline"
                          title={email.senderAddress}
                        >
                          {email.senderAddress}
                        </span>
                      ) : null}
                    </p>
                    <RowEnd isNew={false} time={email.receivedAt} link={email.link} />
                  </div>
                  {/* The file, what happened to the email, and the list's
                      button at the end. Inside this row the file's name is
                      only as wide as its text, so its tooltip shows on the
                      name and nowhere else. */}
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                    {email.fileNames.length > 0 ? (
                      <FileNames names={email.fileNames} className="text-brand-light-navy" />
                    ) : null}
                    {label ? (
                      <span className="shrink-0" title={label.more}>
                        <StateLabel tone={label.tone}>{label.label}</StateLabel>
                      </span>
                    ) : null}
                    {list === "failed" || list === "not_a_cv" ? (
                      <button
                        type="button"
                        onClick={() =>
                          void start(() =>
                            list === "failed" ? onTryAgain(email.id) : onReadAnyway(email.id),
                          )
                        }
                        disabled={!canStart}
                        className="ml-auto rounded-lg border border-brand-navy/30 px-3 py-1 text-sm font-medium enabled:hover:border-brand-navy focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-navy disabled:opacity-60"
                      >
                        {list === "failed" ? "Try again" : "Read it anyway"}
                      </button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : null}

        {loading ? <p className="mt-3 text-sm text-brand-light-navy">Loading…</p> : null}

        {!loading && !problem && emails.length === 0 ? (
          <p className="text-sm text-brand-light-navy">No email is on this list any more.</p>
        ) : null}

        {problem ? (
          <p role="alert" className="mt-3 text-sm text-red-700">
            {problem}
          </p>
        ) : null}

        {!loading && (problem || nextOffset !== null) ? (
          <button
            type="button"
            onClick={() =>
              void load(list, problem ? emails.length : (nextOffset ?? 0), opening.current)
            }
            className={`mt-3 ${QUIET_BUTTON_CLASSES}`}
          >
            {problem ? "Try again" : "Show more"}
          </button>
        ) : null}
      </ListDialog>
    </>
  );
}
