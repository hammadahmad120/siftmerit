"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  ApiError,
  apiFailureMessage,
  getGroupEmails,
  getJobEmailLines,
  type EmailDetails,
  type EmailLine,
  type GroupEmail,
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

/** "1 email" or "64 emails". */
function emailCount(count: number): string {
  return `${count.toLocaleString()} ${count === 1 ? "email" : "emails"}`;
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
 * HR can look and change nothing here. Leaving emails out comes with the
 * next task, as a button at the end of each row.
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
export function JobEmailList(props: { jobId: string; total: number; version: string }) {
  const { jobId, total, version } = props;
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

  // The lines on the page are those of an older question until the new
  // answer is there. They stay in view, paler, so the card does not jump.
  const behind = loaded !== null && loaded.for !== listKey;

  return (
    <section
      aria-labelledby={`${baseId}-heading`}
      className="mt-6 overflow-hidden rounded-xl border border-brand-navy/15 bg-white"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-brand-navy/10 px-6 py-4">
        <h3 id={`${baseId}-heading`} className="font-semibold">
          Emails found{" "}
          <span className="font-normal text-brand-light-navy">· {total.toLocaleString()}</span>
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
                  <SingleEmailRow
                    subject={shownSubject(line.subject)}
                    details={line.email}
                    isNew={line.newCount > 0}
                    time={line.newestReceivedAt}
                  />
                </li>
              ) : (
                <li key={`line:${line.key}`}>
                  <GroupRow
                    line={line}
                    group={open.get(line.key)}
                    panelId={`${baseId}-group-${index}`}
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

// A row has no headings over its parts, so each part must say by its own
// form what it is: an address has its "@", a file has a paperclip in front
// and its ending (".pdf"), a time reads as a time, and the link says "Gmail"
// with the sign for "opens elsewhere".
//
// On a phone a row shows only what HR needs to judge an email: who, which
// file and which day. The address and the time of day are left out there,
// and the link is its sign alone.

/**
 * The email's files: a paperclip and the first name, and "+2" when there are
 * more. All names show when the mouse rests on it. With no file it keeps its
 * place empty, so the parts after it stay in line.
 */
function FileNames({ names, className = "" }: { names: string[]; className?: string }) {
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
 * The end of a row: the "New" mark, when the email was received, and the
 * link that opens it in Gmail. A phone gets the day alone and the link as a
 * sign.
 */
function RowEnd(props: { isNew: boolean; time: string; link: string | null }) {
  return (
    <span className="flex shrink-0 items-center justify-end gap-2 text-sm text-brand-light-navy">
      {props.isNew ? <NewMark>New</NewMark> : null}
      <time dateTime={props.time} title={new Date(props.time).toLocaleString()}>
        <span className="md:hidden">{shortDay(props.time)}</span>
        <span className="hidden md:inline">{dayAndTime(props.time)}</span>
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
          <span className="hidden md:inline">Gmail</span>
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
 * The facts of one email, the same for every email on the page: on a wide
 * screen one row of four parts, each in its own column, so that all rows
 * line up whether they stand alone or inside a group: the sender's name, the
 * address, the file, and the row's end. On a phone it is the name with the
 * day, and the file under it.
 */
function EmailFacts(props: { details: EmailDetails; isNew: boolean; time: string }) {
  const { details } = props;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-0.5 text-sm md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)_minmax(0,3fr)_minmax(0,2.6fr)]">
      <span className="truncate font-medium" title={details.senderName}>
        {details.senderName}
      </span>
      <span
        className="hidden truncate text-brand-light-navy md:block"
        title={details.senderAddress ?? undefined}
      >
        {details.senderAddress ?? ""}
      </span>
      {/* On a phone the file stands on a row of its own, under the name. */}
      <FileNames
        names={details.fileNames}
        className="col-span-2 row-start-2 text-brand-light-navy md:col-span-1 md:row-start-auto"
      />
      <span className="col-start-2 row-start-1 md:col-start-auto md:row-start-auto">
        <RowEnd isNew={props.isNew} time={props.time} link={details.link} />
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
 */
function SingleEmailRow(props: {
  subject: string;
  details: EmailDetails;
  isNew: boolean;
  time: string;
}) {
  return (
    <div className="py-3 pr-6 pl-13">
      <p className="truncate font-medium" title={props.subject}>
        {props.subject}
      </p>
      <div className="mt-1">
        <EmailFacts details={props.details} isNew={props.isNew} time={props.time} />
      </div>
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
 */
function InsideEmailRow({ email, groupSubject }: { email: GroupEmail; groupSubject: string }) {
  return (
    <div
      className="py-2 pr-6 pl-4"
      title={email.subject === groupSubject ? undefined : email.subject}
    >
      <EmailFacts details={email} isNew={email.isNew} time={email.receivedAt} />
    </div>
  );
}

/**
 * A line of several emails with the same subject: the subject and the count,
 * and under it, when opened, the emails themselves. The whole line is the
 * button, so it also works with the keyboard.
 *
 * An opened group must read as one thing, apart from the single emails that
 * follow it in the list. So its own row is tinted while it is open, and its
 * emails stand in a block that is pushed in, tinted, and has a navy bar down
 * its left side. The bar stands under the arrow, and the emails' text starts
 * where the group's subject starts.
 *
 * What a row inside shows is said at `InsideEmailRow`.
 */
function GroupRow(props: {
  line: EmailLine;
  /** The line's emails when it is open, or undefined when it is closed. */
  group: Group | undefined;
  panelId: string;
  onToggle: () => void;
  onShowMore: () => void;
}) {
  const { line, group, panelId, onToggle, onShowMore } = props;
  const isOpen = group !== undefined;

  return (
    <>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={isOpen}
        aria-controls={panelId}
        className={`flex w-full items-center gap-3 px-6 py-3 text-left hover:bg-brand-cream/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-navy ${
          isOpen ? "bg-brand-cream/60" : ""
        }`}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          className={`size-4 shrink-0 text-brand-light-navy transition-transform ${isOpen ? "rotate-90" : ""}`}
        >
          <path d="M6 3l5 5-5 5" fill="none" stroke="currentColor" strokeWidth="2" />
        </svg>
        <span className="min-w-0 flex-1 truncate font-medium" title={line.subject}>
          {shownSubject(line.subject)}
        </span>
        {line.newCount > 0 ? <NewMark>{`${line.newCount.toLocaleString()} new`}</NewMark> : null}
        <span className="shrink-0 text-sm text-brand-light-navy">{emailCount(line.count)}</span>
      </button>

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
                      <InsideEmailRow email={email} groupSubject={line.subject} />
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
                      disabled={group.moreBusy}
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
