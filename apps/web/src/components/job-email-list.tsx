"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import {
  ApiError,
  apiFailureMessage,
  getGroupEmails,
  getJobEmailLines,
  setEmailsLeftOut,
  type EmailDetails,
  type EmailLine,
  type GroupEmail,
  type LeaveOutTarget,
} from "@/lib/api";
import { QUIET_BUTTON_CLASSES } from "@/lib/styles";

/** After the last key in the search box the page waits this long before it asks. */
const SEARCH_WAIT_MS = 300;

/** The longest word the API takes. The box stops there. */
const SEARCH_MAX = 100;

/** The lines of the list, for one search word and one state of the job's emails. */
type Lines =
  | { for: string; kind: "ok"; lines: EmailLine[]; nextCursor: string | null }
  | { for: string; kind: "failed"; message: string };

/** The emails of one opened line. */
type Group =
  | { kind: "loading" }
  | { kind: "failed"; message: string }
  | {
      kind: "ok";
      emails: GroupEmail[];
      nextCursor: string | null;
      /** "Show more" inside the line is on its way. */
      moreBusy: boolean;
      moreProblem: string | null;
    };

/** The lines that are open, by their key. */
type OpenGroups = { for: string; byKey: Map<string, Group> };

/**
 * What every row needs to draw its "Leave out" or "Put back" button.
 *
 * A row is named by a short text: `email:<id>` for one email, `line:<key>`
 * for a line of several. The names say whose click is on its way and whose
 * click failed.
 */
type Actions = {
  /** HR may leave out and put back. False: the rows have no button. */
  canChange: boolean;
  /** No button reacts now: a click is on its way, or the lines are being loaded anew. */
  off: boolean;
  /** The row whose click is on its way, or null. */
  busyAt: string | null;
  /** The last click that failed, and the row it was made on. */
  problem: { at: string; message: string } | null;
  /** A click on one email: `leftOut` is what it should be afterwards. */
  onEmail: (lineKey: string, emailId: string, leftOut: boolean) => void;
  /** A click on a line of several. */
  onLine: (line: EmailLine, leftOut: boolean) => void;
};

function emailRowName(emailId: string): string {
  return `email:${emailId}`;
}

function lineRowName(key: string): string {
  return `line:${key}`;
}

/** "1 email" or "64 emails". */
function emailCount(count: number): string {
  return `${count.toLocaleString()} ${count === 1 ? "email" : "emails"}`;
}

/** "21 emails", or "21 emails · 1 left out" for a line with some of its emails left out. */
function lineCount(line: EmailLine): string {
  const some = line.leftOutCount > 0 && line.leftOutCount < line.count;
  return some
    ? `${emailCount(line.count)} · ${line.leftOutCount.toLocaleString()} left out`
    : emailCount(line.count);
}

/** A day as "3 Dec", with the year when it is not this year. In the reader's own time zone. */
function shortDay(time: string): string {
  const date = new Date(time);
  return date.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    ...(date.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }),
  });
}

/** A day and a time as "3 Dec, 14:32", with the year when it is not this year. */
function dayAndTime(time: string): string {
  const date = new Date(time);
  return date.toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    ...(date.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }),
  });
}

/** An email with no subject still needs words on its line. */
function shownSubject(subject: string): string {
  return subject === "" ? "(no subject)" : subject;
}

/** Adds `more` to `shown` and leaves out what is already there, by `idOf`. */
function addNew<Item>(shown: Item[], more: Item[], idOf: (item: Item) => string): Item[] {
  const have = new Set(shown.map(idOf));
  return [...shown, ...more.filter((item) => !have.has(idOf(item)))];
}

/**
 * The emails found for a job, below the mailbox search: one card, a row per
 * line. Emails with the same subject fold into one line with a count; a
 * click opens it and shows its emails. An email whose subject no other email
 * has is a line of its own, with its sender and date in view, so the odd
 * ones stand out.
 *
 * Every listed email is in from the start: its CV will be read. HR leaves
 * out what is no application, with the button at the end of a row: one
 * email, or a whole line. What is left out turns grey where it stands and
 * its button becomes "Put back"; nothing moves and nothing is deleted. A
 * line that is left out as a whole stays left out for later mail with the
 * same subject, and its row says so.
 *
 * A click on one email is sent with the email's ID. A click on a line is
 * sent with the line's key and the word in the search box, and acts on the
 * emails the line shows. The API answers with the job's new counts, which
 * go to the parent (`onCounts`); the row's own look is changed here, from
 * what was asked, so the list is not loaded again after a click.
 *
 * One click is sent at a time. Two answers that cross could leave an older
 * count on the page.
 *
 * Nothing is loaded whole. The page gets 50 lines and "Show more" gets the
 * next 50; an opened line does the same with its emails. The search box
 * filters by a word in the subject or the sender, and the database does the
 * filtering, so it finds an email among all of them, not only among the
 * lines already on the page.
 *
 * `version` names the state of the job's emails this page last saw. The
 * parent changes it when a mail search ends, and never while one runs: the
 * list is loaded anew then, and lines do not jump while HR reads.
 */
export function JobEmailList(props: {
  jobId: string;
  /** The job's emails, and how many of them are left out. */
  total: number;
  leftOut: number;
  /** How many emails the newest search saved already left out, because of their subject. */
  leftOutBySubject: number;
  version: string;
  /** HR may leave out and put back: the job is open. */
  canChange: boolean;
  /** Told after every click: the job's emails, and how many are left out now. */
  onCounts: (counts: { total: number; leftOut: number }) => void;
}) {
  const { jobId, total, leftOut, leftOutBySubject, version, canChange, onCounts } = props;
  const baseId = useId();

  // What stands in the box, and the word the list is asked with: the box's
  // text a moment after the last key, without spaces at the ends.
  const [box, setBox] = useState("");
  const [word, setWord] = useState("");
  // Counted up by "Try again" after a failed load.
  const [tries, setTries] = useState(0);

  // What the list is loaded for. Lines and open groups that belong to
  // another search word or an older state are not this list's.
  const listKey = `${version}|${word}|${tries}`;

  const [loaded, setLoaded] = useState<Lines | null>(null);
  const [moreBusy, setMoreBusy] = useState(false);
  const [moreProblem, setMoreProblem] = useState<string | null>(null);
  const [groups, setGroups] = useState<OpenGroups>({ for: listKey, byKey: new Map() });
  // The row whose "Leave out" or "Put back" is on its way, and the last click that failed.
  const [busyAt, setBusyAt] = useState<string | null>(null);
  const [clickProblem, setClickProblem] = useState<Actions["problem"]>(null);

  // Whether the list is still shown, and what it is loaded for right now. An
  // answer that arrives for an older question changes nothing.
  const shownRef = useRef(true);
  const listKeyRef = useRef(listKey);
  useEffect(() => {
    shownRef.current = true;
    return () => {
      shownRef.current = false;
    };
  }, []);
  useEffect(() => {
    listKeyRef.current = listKey;
  }, [listKey]);

  // The word follows the box after a short wait, so typing "farhan" asks the
  // API once and not six times.
  useEffect(() => {
    const timer = window.setTimeout(() => setWord(box.trim()), SEARCH_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [box]);

  // The first lines: when the list appears, when the word changes, when a
  // mail search has ended, and on "Try again".
  useEffect(() => {
    // If something else is asked for before the answer arrives, the answer is dropped.
    let left = false;

    getJobEmailLines(jobId, { search: word }).then(
      (answer) => {
        if (left) return;
        setLoaded({ for: listKey, kind: "ok", lines: answer.lines, nextCursor: answer.nextCursor });
        setMoreProblem(null);
      },
      (error: unknown) => {
        if (left) return;
        // The sign-in has ended. The call helper has signed the user out.
        if (error instanceof ApiError && error.status === 401) return;
        setLoaded({ for: listKey, kind: "failed", message: apiFailureMessage(error) });
      },
    );

    return () => {
      left = true;
    };
  }, [jobId, word, listKey]);

  /** "Show more" at the end of the list: the next lines after the last one shown. */
  async function showMoreLines() {
    if (loaded?.kind !== "ok" || loaded.nextCursor === null || moreBusy) return;
    const asked = loaded.for;
    setMoreBusy(true);
    setMoreProblem(null);
    try {
      const answer = await getJobEmailLines(jobId, { search: word, cursor: loaded.nextCursor });
      if (!shownRef.current) return;
      setLoaded((current) =>
        current?.kind === "ok" && current.for === asked
          ? {
              ...current,
              lines: addNew(current.lines, answer.lines, (line) => line.key),
              nextCursor: answer.nextCursor,
            }
          : current,
      );
    } catch (error) {
      if (!shownRef.current) return;
      if (!(error instanceof ApiError && error.status === 401)) {
        setMoreProblem(apiFailureMessage(error));
      }
    } finally {
      if (shownRef.current) setMoreBusy(false);
    }
  }

  // The open groups of this list. Those of another word or an older state are dropped.
  const open = groups.for === listKey ? groups.byKey : new Map<string, Group>();

  /** Changes one group of the list `asked`, and nothing when the list has moved on. */
  function changeGroup(
    asked: string,
    key: string,
    change: (group: Group | undefined) => Group | null,
  ) {
    if (asked !== listKeyRef.current) return;
    setGroups((current) => {
      const byKey = new Map(current.for === asked ? current.byKey : []);
      const next = change(byKey.get(key));
      if (next === null) byKey.delete(key);
      else byKey.set(key, next);
      return { for: asked, byKey };
    });
  }

  /** A click on a line of several: open it and get its emails, or close it. */
  async function toggleGroup(key: string) {
    const asked = listKey;
    if (open.has(key)) {
      changeGroup(asked, key, () => null);
      return;
    }
    // While a "Leave out" is on its way no line is opened: its emails could
    // be read a moment before the click lands, and show the old state.
    if (busyAt !== null) return;
    changeGroup(asked, key, () => ({ kind: "loading" }));
    try {
      const answer = await getGroupEmails(jobId, key, { search: word });
      if (!shownRef.current) return;
      // Closed again before the answer came: it stays closed.
      changeGroup(asked, key, (group) =>
        group === undefined
          ? null
          : {
              kind: "ok",
              emails: answer.emails,
              nextCursor: answer.nextCursor,
              moreBusy: false,
              moreProblem: null,
            },
      );
    } catch (error) {
      if (!shownRef.current) return;
      if (error instanceof ApiError && error.status === 401) return;
      changeGroup(asked, key, (group) =>
        group === undefined ? null : { kind: "failed", message: apiFailureMessage(error) },
      );
    }
  }

  /** "Show more" inside an open line: the next emails after the last one shown. */
  async function showMoreEmails(key: string) {
    const asked = listKey;
    const group = open.get(key);
    if (group?.kind !== "ok" || group.nextCursor === null || group.moreBusy) return;
    changeGroup(asked, key, (now) =>
      now?.kind === "ok" ? { ...now, moreBusy: true, moreProblem: null } : (now ?? null),
    );
    try {
      const answer = await getGroupEmails(jobId, key, { search: word, cursor: group.nextCursor });
      if (!shownRef.current) return;
      changeGroup(asked, key, (now) =>
        now?.kind === "ok"
          ? {
              ...now,
              emails: addNew(now.emails, answer.emails, (email) => email.id),
              nextCursor: answer.nextCursor,
              moreBusy: false,
            }
          : (now ?? null),
      );
    } catch (error) {
      if (!shownRef.current) return;
      const signedOut = error instanceof ApiError && error.status === 401;
      changeGroup(asked, key, (now) =>
        now?.kind === "ok"
          ? { ...now, moreBusy: false, moreProblem: signedOut ? null : apiFailureMessage(error) }
          : (now ?? null),
      );
    }
  }

  /** Changes one line of the list `asked`, and nothing when the list has moved on. */
  function changeLine(asked: string, key: string, change: (line: EmailLine) => EmailLine) {
    setLoaded((current) =>
      current?.kind === "ok" && current.for === asked
        ? {
            ...current,
            lines: current.lines.map((line) => (line.key === key ? change(line) : line)),
          }
        : current,
    );
  }

  /**
   * Sends one "Leave out" or "Put back" and hands the job's new counts to
   * the parent. It answers with what the API said, or null when the click
   * was not made or failed; the failure then stands at the row `at`.
   */
  async function sendClick(at: string, target: LeaveOutTarget, toLeftOut: boolean) {
    if (busyAt !== null) return null;
    setBusyAt(at);
    setClickProblem(null);
    try {
      const answer = await setEmailsLeftOut(jobId, target, toLeftOut);
      if (!shownRef.current) return null;
      onCounts({ total: answer.total, leftOut: answer.leftOut });
      return answer;
    } catch (error) {
      if (shownRef.current && !(error instanceof ApiError && error.status === 401)) {
        setClickProblem({ at, message: apiFailureMessage(error) });
      }
      return null;
    } finally {
      if (shownRef.current) setBusyAt(null);
    }
  }

  /**
   * A click on one email: a line of one, or an email inside an opened line.
   * `lineKey` is the line it stands in, whose numbers change with it.
   */
  async function clickEmail(lineKey: string, emailId: string, toLeftOut: boolean) {
    const asked = listKey;
    const answer = await sendClick(emailRowName(emailId), { emailId }, toLeftOut);
    if (!answer) return;

    changeLine(asked, lineKey, (line) => {
      // A line of one is as its email is. In a line of several the count
      // moves by what really changed: 0 when the email already was so.
      const moved = toLeftOut ? answer.changed : -answer.changed;
      const leftOutCount =
        line.count === 1
          ? Number(toLeftOut)
          : Math.min(line.count, Math.max(0, line.leftOutCount + moved));
      return { ...line, leftOutCount, subjectLeftOut: answer.subjectLeftOut };
    });
    changeGroup(asked, lineKey, (group) =>
      group?.kind === "ok"
        ? {
            ...group,
            emails: group.emails.map((email) =>
              email.id === emailId ? { ...email, leftOut: toLeftOut } : email,
            ),
          }
        : (group ?? null),
    );
  }

  /**
   * A click on a line of several. It acts on the emails the line shows:
   * with a word in the search box, on those that match it. Afterwards every
   * one of them is as asked.
   */
  async function clickLine(line: EmailLine, toLeftOut: boolean) {
    const asked = listKey;
    const answer = await sendClick(
      lineRowName(line.key),
      { key: line.key, search: word === "" ? null : word },
      toLeftOut,
    );
    if (!answer) return;

    changeLine(asked, line.key, (now) => ({
      ...now,
      leftOutCount: toLeftOut ? now.count : 0,
      subjectLeftOut: answer.subjectLeftOut,
    }));
    changeGroup(asked, line.key, (group) =>
      group?.kind === "ok"
        ? { ...group, emails: group.emails.map((email) => ({ ...email, leftOut: toLeftOut })) }
        : (group ?? null),
    );
  }

  // The lines on the page are those of an older question until the new
  // answer is there. They stay in view, paler, so the card does not jump.
  const behind = loaded !== null && loaded.for !== listKey;

  const actions: Actions = {
    canChange,
    // Lines of an older question are not clicked on: the click would be sent
    // with the new word and act on other emails than the ones in view.
    off: busyAt !== null || behind,
    busyAt,
    problem: clickProblem,
    onEmail: (lineKey, emailId, toLeftOut) => void clickEmail(lineKey, emailId, toLeftOut),
    onLine: (line, toLeftOut) => void clickLine(line, toLeftOut),
  };

  return (
    <section
      aria-labelledby={`${baseId}-heading`}
      className="mt-6 overflow-hidden rounded-xl border border-brand-navy/15 bg-white"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-brand-navy/10 px-6 py-4">
        <h3 id={`${baseId}-heading`} className="font-semibold">
          Emails found{" "}
          <span className="font-normal text-brand-light-navy">
            · {total.toLocaleString()}
            {leftOut > 0 ? ` · ${leftOut.toLocaleString()} left out` : ""}
          </span>
        </h3>
        <input
          type="search"
          value={box}
          onChange={(event) => setBox(event.target.value)}
          maxLength={SEARCH_MAX}
          placeholder="Search subject or sender"
          aria-label="Search the emails by subject or sender"
          className="w-full rounded-lg border border-brand-navy/30 bg-white px-3 py-1.5 text-sm focus:outline-2 focus:outline-brand-navy sm:w-72"
        />
      </div>

      {/*
        A real applicant can write a subject HR left out. So mail that a
        search left out by its subject is never left out without a word.
      */}
      {leftOutBySubject > 0 ? (
        <p className="border-b border-brand-navy/10 bg-brand-cream px-6 py-3 text-sm">
          The last search left out {emailCount(leftOutBySubject)}, because you had left out{" "}
          {leftOutBySubject === 1 ? "its" : "their"} subject.{" "}
          {leftOutBySubject === 1 ? "It is" : "They are"} marked &quot;New&quot; in the list.
        </p>
      ) : null}

      {/* `aria-live` makes a screen reader say when the lines have changed. */}
      <div aria-live="polite" aria-busy={loaded === null || behind}>
        {loaded === null ? (
          <p className="px-6 py-4 text-sm text-brand-light-navy">Loading...</p>
        ) : null}

        {loaded?.kind === "failed" ? (
          <div className="px-6 py-4">
            <p className="text-sm text-red-700">{loaded.message}</p>
            <button
              type="button"
              onClick={() => setTries((count) => count + 1)}
              className={`mt-3 ${QUIET_BUTTON_CLASSES}`}
            >
              Try again
            </button>
          </div>
        ) : null}

        {loaded?.kind === "ok" && loaded.lines.length === 0 ? (
          <p className="px-6 py-4 text-sm text-brand-light-navy">
            {word === "" ? "No emails are listed." : `No email matches "${word}".`}
          </p>
        ) : null}

        {loaded?.kind === "ok" && loaded.lines.length > 0 ? (
          <ul className={`divide-y divide-brand-navy/10 ${behind ? "opacity-60" : ""}`}>
            {loaded.lines.map((line, index) =>
              line.email !== null ? (
                <li key={`line:${line.key}`}>
                  <SingleEmailRow line={line} email={line.email} actions={actions} />
                </li>
              ) : (
                <li key={`line:${line.key}`}>
                  <GroupRow
                    line={line}
                    group={open.get(line.key)}
                    panelId={`${baseId}-group-${index}`}
                    actions={actions}
                    onToggle={() => void toggleGroup(line.key)}
                    onShowMore={() => void showMoreEmails(line.key)}
                  />
                </li>
              ),
            )}
          </ul>
        ) : null}
      </div>

      {loaded?.kind === "ok" && loaded.nextCursor !== null ? (
        <div className="border-t border-brand-navy/10 px-6 py-4 text-center">
          <button
            type="button"
            onClick={() => void showMoreLines()}
            disabled={moreBusy || behind}
            className={QUIET_BUTTON_CLASSES}
          >
            {moreBusy ? "Loading..." : "Show more"}
          </button>
          {moreProblem ? <p className="mt-2 text-sm text-red-700">{moreProblem}</p> : null}
        </div>
      ) : null}
    </section>
  );
}

/** The small mark on an email, or a line, that the newest search added. */
function NewMark({ children }: { children: string }) {
  return (
    <span className="shrink-0 rounded-full border border-brand-purple/40 px-2 py-0.5 text-xs font-medium text-brand-purple">
      {children}
    </span>
  );
}

/** What is left out is greyed where it stands. Its button and its label keep their full colour. */
const LEFT_OUT_LOOK = "opacity-50";

/**
 * The end of every row: the "Left out" label on what is left out, and the
 * button, "Leave out" or "Put back". The button has one width for both
 * words, so the parts of all rows stay in line.
 *
 * `what` names what the click acts on for a screen reader, which hears the
 * button without its row: "this email", "the 21 emails with this subject".
 */
function RowAction(props: {
  leftOut: boolean;
  what: string;
  /** The row's name, as `Actions` knows it. */
  at: string;
  actions: Actions;
  /** Also off while the row's own emails are on their way. */
  off?: boolean;
  /** On a phone the label is left away: the grey row and "Put back" say the same. */
  labelFromTablet?: boolean;
  onClick: () => void;
}) {
  const { leftOut, what, at, actions, off = false, labelFromTablet = false, onClick } = props;
  const busy = actions.busyAt === at;
  const word = leftOut ? "Put back" : "Leave out";

  return (
    <span className="flex shrink-0 items-center justify-end gap-2">
      {leftOut ? (
        <span
          className={`shrink-0 rounded-full bg-brand-navy/10 px-2 py-0.5 text-xs font-medium text-brand-light-navy ${
            labelFromTablet ? "hidden sm:inline" : ""
          }`}
        >
          Left out
        </span>
      ) : null}
      {actions.canChange ? (
        <button
          type="button"
          onClick={onClick}
          disabled={actions.off || off}
          aria-label={`${word} ${what}`}
          className="w-20 shrink-0 rounded-md border border-brand-navy/30 bg-white py-1 text-center text-xs font-medium enabled:hover:border-brand-navy focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-navy disabled:opacity-60"
        >
          {busy ? "Saving..." : word}
        </button>
      ) : null}
    </span>
  );
}

/** A click that failed, under the row it was made on. */
function RowProblem({ at, actions }: { at: string; actions: Actions }) {
  if (actions.problem?.at !== at) return null;
  return (
    <p role="alert" className="mt-1 text-right text-xs text-red-700">
      {actions.problem.message}
    </p>
  );
}

// A row has no headings over its parts, so each part must say by its own
// form what it is: an address has its "@", a file has a paperclip in front
// and its ending (".pdf"), a time reads as a time, the link says "Gmail"
// with the sign for "opens elsewhere", and the button says what it does.
//
// On a phone or a small tablet a row shows only what HR needs to judge an
// email: who, which file and which day, and the button under the day. The
// address and the time of day are left out there, and the link is its sign
// alone.

/**
 * The email's files: a paperclip and the first name, and "+2" when there are
 * more. All names show when the mouse rests on it. With no file it keeps its
 * place empty, so the parts after it stay in line.
 *
 * Also used by the "could not be read" list of the CV reading step, so an
 * email looks the same there.
 */
export function FileNames({ names, className = "" }: { names: string[]; className?: string }) {
  if (names.length === 0) return <span className={className} />;
  return (
    <span className={`flex min-w-0 items-center gap-1.5 ${className}`} title={names.join(", ")}>
      <svg aria-hidden="true" viewBox="0 0 16 16" className="size-3.5 shrink-0">
        <path
          d="M13 7.5l-5 5a3.2 3.2 0 01-4.5-4.5l5.5-5.5a2.1 2.1 0 013 3L6.6 11a1 1 0 01-1.5-1.5L9.8 4.8"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.3"
          strokeLinecap="round"
        />
      </svg>
      <span className="sr-only">File: </span>
      <span className="truncate">{names[0]}</span>
      {names.length > 1 ? <span className="shrink-0">+{names.length - 1}</span> : null}
    </span>
  );
}

/**
 * The facts at the end of a row: the "New" mark, when the email was
 * received, and the link that opens it in Gmail. A phone gets the day alone
 * and the link as a sign.
 *
 * Also used by the "could not be read" list of the CV reading step.
 */
export function RowEnd(props: { isNew: boolean; time: string; link: string | null }) {
  return (
    <span className="flex shrink-0 items-center justify-end gap-2 text-sm text-brand-light-navy">
      {props.isNew ? <NewMark>New</NewMark> : null}
      <time dateTime={props.time} title={new Date(props.time).toLocaleString()}>
        <span className="lg:hidden">{shortDay(props.time)}</span>
        <span className="hidden lg:inline">{dayAndTime(props.time)}</span>
      </time>
      {props.link ? (
        <a
          href={props.link}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Open this email in Gmail"
          title="Open this email in Gmail"
          className="inline-flex items-center gap-1 rounded font-medium text-brand-purple hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-navy"
        >
          <span className="hidden lg:inline">Gmail</span>
          <svg aria-hidden="true" viewBox="0 0 16 16" className="size-3.5">
            <path
              d="M6.5 3.5h-3v9h9v-3M9.5 3.5h3v3M12.5 3.5l-5.5 5.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </a>
      ) : null}
    </span>
  );
}

/**
 * The facts of one email and its button, the same for every email on the
 * page: on a wide screen one row of five parts, each in its own column, so
 * that all rows line up whether they stand alone or inside a group: the
 * sender's name, the address, the file, the row's end, and the button. The
 * button's column has a fixed width, so a row that says "Left out" beside
 * "Put back" is as wide as one that only says "Leave out".
 *
 * On a phone it is two rows: the name with the day, and the file with the
 * button.
 *
 * An email that is left out is greyed, and its button is not.
 */
function EmailFacts(props: {
  details: EmailDetails;
  isNew: boolean;
  time: string;
  leftOut: boolean;
  /** The button at the row's end. */
  action: ReactNode;
}) {
  const { details } = props;
  const look = props.leftOut ? LEFT_OUT_LOOK : "";
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 text-sm lg:grid-cols-[minmax(0,2fr)_minmax(0,2.8fr)_minmax(0,2.8fr)_minmax(0,2.8fr)_10rem]">
      <span className={`truncate font-medium ${look}`} title={details.senderName}>
        {details.senderName}
      </span>
      <span
        className={`hidden truncate text-brand-light-navy lg:block ${look}`}
        title={details.senderAddress ?? undefined}
      >
        {details.senderAddress ?? ""}
      </span>
      {/* On a phone the file stands on the second row, under the name. */}
      <FileNames
        names={details.fileNames}
        className={`col-start-1 row-start-2 text-brand-light-navy lg:col-start-auto lg:row-start-auto ${look}`}
      />
      <span className={`col-start-2 row-start-1 lg:col-start-auto lg:row-start-auto ${look}`}>
        <RowEnd isNew={props.isNew} time={props.time} link={details.link} />
      </span>
      {/* On a phone the button stands on the second row, under the day. */}
      <span className="col-start-2 row-start-2 lg:col-start-auto lg:row-start-auto">
        {props.action}
      </span>
    </div>
  );
}

/**
 * An email that is a line of the list by itself: its subject, and under it
 * the same row of facts an email inside a group has. It starts where a
 * group's text starts, to the right of its arrow, which is also where the
 * emails inside a group start. So the columns of all rows stand under each
 * other.
 *
 * Its button acts on this one email and says nothing about later mail: a
 * subject is remembered only for a line of several that HR leaves out as a
 * whole. Under a search word a line of several can show as one email, the
 * one that matches; the click then takes only that one out of its line.
 */
function SingleEmailRow(props: {
  line: EmailLine;
  email: { id: string } & EmailDetails;
  actions: Actions;
}) {
  const { line, email, actions } = props;
  const subject = shownSubject(line.subject);
  const leftOut = line.leftOutCount > 0;
  const at = emailRowName(email.id);

  return (
    <div className="py-3 pr-6 pl-13">
      <p className={`truncate font-medium ${leftOut ? LEFT_OUT_LOOK : ""}`} title={subject}>
        {subject}
      </p>
      <div className="mt-1">
        <EmailFacts
          details={email}
          isNew={line.newCount > 0}
          time={line.newestReceivedAt}
          leftOut={leftOut}
          action={
            <RowAction
              leftOut={leftOut}
              what="this email"
              at={at}
              actions={actions}
              onClick={() => actions.onEmail(line.key, email.id, !leftOut)}
            />
          }
        />
      </div>
      <RowProblem at={at} actions={actions} />
    </div>
  );
}

/**
 * An email inside an opened group: its row of facts alone.
 *
 * The subject is the group's own and is not shown again. An email is in a
 * group only when its subject differs from the group's in things that say
 * nothing new: capitals, spaces, "Re:" or "Fwd:" in front, or the sender's
 * own name at the end, which the row already shows. Its exact subject still
 * shows when the mouse rests on the row, and the Gmail link opens the email.
 *
 * Its button acts on this one email. `off` is true while the group's next
 * emails are on their way.
 */
function InsideEmailRow(props: {
  email: GroupEmail;
  line: EmailLine;
  actions: Actions;
  off: boolean;
}) {
  const { email, line, actions, off } = props;
  const at = emailRowName(email.id);

  return (
    <div className="py-2 pr-6 pl-4" title={email.subject === line.subject ? undefined : email.subject}>
      <EmailFacts
        details={email}
        isNew={email.isNew}
        time={email.receivedAt}
        leftOut={email.leftOut}
        action={
          <RowAction
            leftOut={email.leftOut}
            what="this email"
            at={at}
            actions={actions}
            off={off}
            onClick={() => actions.onEmail(line.key, email.id, !email.leftOut)}
          />
        }
      />
      <RowProblem at={at} actions={actions} />
    </div>
  );
}

/**
 * A line of several emails with the same subject: the subject and the count,
 * and under it, when opened, the emails themselves. The subject and the
 * count are the button that opens it, so it also works with the keyboard;
 * the "Leave out" button stands beside it, not inside it.
 *
 * An opened group must read as one thing, apart from the single emails that
 * follow it in the list. So its own row is tinted while it is open, and its
 * emails stand in a block that is pushed in, tinted, and has a navy bar down
 * its left side. The bar stands under the arrow, and the emails' text starts
 * where the group's subject starts.
 *
 * How the line stands, from its two numbers:
 *
 * - none left out: "21 emails", and "Leave out".
 * - some left out: "21 emails · 1 left out". The line stays as it is, and
 *   "Leave out" takes out the ones still in.
 * - all left out: the line is greyed, with "Left out" and "Put back", which
 *   brings back every one of them.
 *
 * When the line's subject is remembered, a second line of text says that
 * later mail with it is left out too. A subject is remembered only while
 * every email with it is left out, so that text stands on a grey line and
 * never on another: it goes as soon as one of the line's emails is put
 * back. A line whose emails HR left out one by one is grey without it.
 *
 * With a word in the search box the numbers are those of the emails that
 * match, and so is what the button acts on.
 *
 * What a row inside shows is said at `InsideEmailRow`.
 */
function GroupRow(props: {
  line: EmailLine;
  /** The line's emails when it is open, or undefined when it is closed. */
  group: Group | undefined;
  panelId: string;
  actions: Actions;
  onToggle: () => void;
  onShowMore: () => void;
}) {
  const { line, group, panelId, actions, onToggle, onShowMore } = props;
  const isOpen = group !== undefined;
  const allOut = line.leftOutCount >= line.count;
  const look = allOut ? LEFT_OUT_LOOK : "";
  const at = lineRowName(line.key);
  // Emails that are on their way were read before a click made now, and
  // would arrive showing the old state. So the buttons wait for them.
  const emailsOnTheirWay = group?.kind === "loading" || (group?.kind === "ok" && group.moreBusy);
  const count = lineCount(line);

  return (
    <>
      <div
        className={`flex items-center gap-3 pr-6 hover:bg-brand-cream/50 ${
          isOpen ? "bg-brand-cream/60" : ""
        }`}
      >
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={isOpen}
          aria-controls={panelId}
          className="flex min-w-0 flex-1 items-center gap-3 py-3 pl-6 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-navy"
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 16 16"
            className={`size-4 shrink-0 text-brand-light-navy transition-transform ${isOpen ? "rotate-90" : ""}`}
          >
            <path d="M6 3l5 5-5 5" fill="none" stroke="currentColor" strokeWidth="2" />
          </svg>
          <span className="min-w-0 flex-1">
            <span className={`block truncate font-medium ${look}`} title={line.subject}>
              {shownSubject(line.subject)}
            </span>
            {line.subjectLeftOut ? (
              <span className="block text-xs text-brand-light-navy">
                Later mail with this subject is left out too
              </span>
            ) : null}
            {/* On a phone the count stands under the subject. */}
            <span className={`block text-sm text-brand-light-navy sm:hidden ${look}`}>{count}</span>
          </span>
          {line.newCount > 0 ? <NewMark>{`${line.newCount.toLocaleString()} new`}</NewMark> : null}
          <span className={`hidden shrink-0 text-sm text-brand-light-navy sm:inline ${look}`}>
            {count}
          </span>
        </button>
        <RowAction
          leftOut={allOut}
          what={
            allOut
              ? `the ${emailCount(line.count)} with this subject`
              : `the ${emailCount(line.count - line.leftOutCount)} with this subject that ${
                  line.count - line.leftOutCount === 1 ? "is" : "are"
                } in`
          }
          at={at}
          actions={actions}
          off={emailsOnTheirWay}
          labelFromTablet
          onClick={() => actions.onLine(line, !allOut)}
        />
      </div>
      {actions.problem?.at === at ? (
        <div className="px-6 pb-2">
          <RowProblem at={at} actions={actions} />
        </div>
      ) : null}

      {isOpen ? (
        <div id={panelId} className="pt-1 pb-3 pl-8">
          <div className="border-l-4 border-brand-navy/70 bg-brand-cream/40">
            {group.kind === "loading" ? (
              <p className="py-2 pr-6 pl-4 text-sm text-brand-light-navy">Loading...</p>
            ) : null}
            {group.kind === "failed" ? (
              <p className="py-2 pr-6 pl-4 text-sm text-red-700">{group.message}</p>
            ) : null}
            {group.kind === "ok" ? (
              <>
                <ul className="divide-y divide-brand-navy/10">
                  {group.emails.map((email) => (
                    <li key={email.id}>
                      <InsideEmailRow
                        email={email}
                        line={line}
                        actions={actions}
                        off={emailsOnTheirWay}
                      />
                    </li>
                  ))}
                </ul>
                {group.emails.length === 0 ? (
                  <p className="py-2 pr-6 pl-4 text-sm text-brand-light-navy">
                    This line has no emails any more.
                  </p>
                ) : null}
                {group.nextCursor !== null ? (
                  <div className="border-t border-brand-navy/10 py-2 pr-6 pl-4">
                    <button
                      type="button"
                      onClick={onShowMore}
                      // Not while a click is on its way, for the reason said at `toggleGroup`.
                      disabled={group.moreBusy || actions.busyAt !== null}
                      className={QUIET_BUTTON_CLASSES}
                    >
                      {group.moreBusy ? "Loading..." : "Show more"}
                    </button>
                    {group.moreProblem ? (
                      <p className="mt-2 text-sm text-red-700">{group.moreProblem}</p>
                    ) : null}
                  </div>
                ) : null}
              </>
            ) : null}
          </div>
        </div>
      ) : null}
    </>
  );
}
