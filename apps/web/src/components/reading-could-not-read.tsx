"use client";

import { useEffect, useRef, useState } from "react";
import { FileNames, RowEnd } from "@/components/job-email-list";
import { ListDialog } from "@/components/list-dialog";
import { StateLabel } from "@/components/state-label";
import {
  ApiError,
  apiFailureMessage,
  listCouldNotRead,
  type CouldNotReadReason,
  type NotReadEmail,
} from "@/lib/api";
import { QUIET_BUTTON_CLASSES } from "@/lib/styles";

/**
 * Why an email could not be read, in words for HR: the short form stands on
 * the row's label, and the long one shows when the mouse rests on it.
 */
const REASONS: Record<CouldNotReadReason, { label: string; more: string }> = {
  no_text: {
    label: "Scanned or no text",
    more: "No text in the file. It may be a scanned page or a photo.",
  },
  broken: { label: "File could not be opened", more: "The file could not be opened." },
  too_big: { label: "Over 10 MB", more: "The file is over 10 MB." },
  no_file: { label: "No PDF or Word file", more: "No PDF or Word file in this email." },
};

/** What the popup's list holds. */
type List = {
  emails: NotReadEmail[];
  /** Where the next emails start. Null when all are shown. */
  nextOffset: number | null;
  /** A call for emails is on its way. */
  loading: boolean;
  /** The last call failed. */
  problem: string | null;
};

const EMPTY: List = { emails: [], nextOffset: null, loading: false, problem: null };

/**
 * The first tile of the CV reading step: how many of the job's emails could
 * not be read, and a link that opens them in a popup.
 *
 * An email could not be read when none of its PDF and Word files has text:
 * a scanned page, a broken file, a file that is too big. The product is
 * finished with such an email and never reads it again. HR opens it in the
 * mailbox, so every row has its "Gmail" link and says why.
 *
 * `count` comes from the step, which asks for the reading state anyway. The
 * emails themselves are asked for only when the popup is opened, 50 at a
 * time. The popup only shows: nothing in it changes anything.
 */
export function ReadingCouldNotRead({ jobId, count }: { jobId: string; count: number }) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<List>(EMPTY);

  // Each opening of the popup has a number. An answer that arrives for an
  // earlier opening, or after the page was left, is dropped.
  const opening = useRef(0);
  useEffect(() => {
    return () => {
      opening.current += 1;
    };
  }, []);

  /** Asks for the emails from `offset` on and adds them to the ones shown. */
  async function load(offset: number, mine: number) {
    setList((shown) => ({ ...shown, loading: true, problem: null }));
    try {
      const more = await listCouldNotRead(jobId, offset);
      if (opening.current !== mine) return;
      setList((shown) => {
        // An email that is shown already is not shown twice.
        const known = new Set(shown.emails.map((email) => email.id));
        return {
          emails: [...shown.emails, ...more.emails.filter((email) => !known.has(email.id))],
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
      setList((shown) => ({ ...shown, loading: false, problem }));
    }
  }

  function show() {
    opening.current += 1;
    setList(EMPTY);
    setOpen(true);
    void load(0, opening.current);
  }

  function close() {
    opening.current += 1;
    setOpen(false);
  }

  const { emails, nextOffset, loading, problem } = list;

  return (
    <>
      {/* A row of tiles, so far with one. Later tasks add theirs beside it. */}
      <section aria-label="Results of the reading" className="mt-5 grid gap-4 sm:grid-cols-2">
        <div className="rounded-xl border border-brand-navy/15 bg-white p-5">
          <p className="text-3xl font-semibold">{count}</p>
          <p className="mt-1 text-sm font-medium">Could not be read</p>
          {count > 0 ? (
            <button
              type="button"
              onClick={show}
              className="mt-1 rounded text-sm font-medium text-brand-purple underline hover:no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-navy"
            >
              Open the emails
            </button>
          ) : null}
        </div>
      </section>

      <ListDialog
        open={open}
        title={`Could not be read (${count})`}
        intro="We could not read the file of these emails, so they are not among the candidates. Open each one in Gmail to read it there."
        onClose={close}
      >
        {emails.length > 0 ? (
          <ul className="divide-y divide-brand-navy/10 border-y border-brand-navy/10">
            {emails.map((email) => (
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
                {/* The file and, beside it, why it could not be read. Inside
                    this row the file's name is only as wide as its text, so
                    its tooltip shows on the name and nowhere else. */}
                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                  {email.fileNames.length > 0 ? (
                    <FileNames names={email.fileNames} className="text-brand-light-navy" />
                  ) : null}
                  <span className="shrink-0" title={REASONS[email.reason].more}>
                    <StateLabel tone="amber">{REASONS[email.reason].label}</StateLabel>
                  </span>
                </div>
              </li>
            ))}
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
            onClick={() => void load(problem ? emails.length : (nextOffset ?? 0), opening.current)}
            className={`mt-3 ${QUIET_BUTTON_CLASSES}`}
          >
            {problem ? "Try again" : "Show more"}
          </button>
        ) : null}
      </ListDialog>
    </>
  );
}
