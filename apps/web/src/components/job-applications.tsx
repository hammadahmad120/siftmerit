"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  ApiError,
  apiFailureMessage,
  getJobEmails,
  startMailSearch,
  type JobEmails,
} from "@/lib/api";
import { JobEmailList } from "@/components/job-email-list";
import { useJob } from "@/components/job-frame";
import { plainDate } from "@/components/job-list";
import { StateLabel } from "@/components/state-label";
import { StepBar } from "@/components/step-bar";
import { StepPlaceholder } from "@/components/step-placeholder";
import { PhraseChip } from "@/components/subject-words-field";
import { stepStates } from "@/lib/job-steps";
import { BUTTON_CLASSES, LINK_BUTTON_CLASSES, QUIET_BUTTON_CLASSES } from "@/lib/styles";
import { useAskWhile } from "@/lib/use-ask-while";

/** While a search is unfinished, the page asks for its status this often. */
const ASK_EVERY_MS = 3000;

/**
 * After this long the page stops asking by itself and offers "Check again".
 * It is only a stop for a page left open: whether a search is stuck is
 * decided by the API, from the last time the search moved, and a search of
 * the most emails allowed takes a few minutes.
 */
const STOP_ASKING_AFTER_MS = 15 * 60 * 1000;

/** The answer of `GET /v1/jobs/<id>/emails`: on its way, arrived, not there, or failed. */
type EmailsState =
  | { kind: "loading" }
  | { kind: "ok"; emails: JobEmails }
  | { kind: "missing" }
  | { kind: "failed"; message: string };

/** How one call for the list ended. */
type Loaded =
  | { kind: "ok"; emails: JobEmails }
  /** The sign-in has ended. The call helper has signed the user out; the page guard goes to sign-in. */
  | { kind: "signed_out" }
  /** The job is gone, or is not the company's. */
  | { kind: "missing" }
  | { kind: "failed"; message: string };

/** Asks the API once and sorts the answer into one of the four cases. It never throws. */
async function loadEmails(jobId: string): Promise<Loaded> {
  try {
    return { kind: "ok", emails: (await getJobEmails(jobId)).emails };
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return { kind: "signed_out" };
    if (error instanceof ApiError && error.code === "job_not_found") return { kind: "missing" };
    return { kind: "failed", message: apiFailureMessage(error) };
  }
}

/**
 * What the list of emails under the search is loaded for, worked out from
 * one answer of the API.
 *
 * - `undefined`: a search is running and moving. Whatever the list shows
 *   stays as it is: it is not loaded again every few seconds, so lines do
 *   not jump while HR reads. A list that is not there yet stays away, so a
 *   first search shows its list when it has ended, not half of it.
 * - `null`: the job has no emails. There is no list.
 * - a text: the job's newest search and how it ended. When it changes, a
 *   search has ended, and the list is loaded anew.
 */
function listVersionOf(emails: JobEmails): string | null | undefined {
  const { run, total } = emails;
  const moving =
    run !== null && (run.status === "waiting" || run.status === "running") && !run.stuck;
  if (moving) return undefined;
  if (total === 0) return null;
  return run ? `${run.id}:${run.status}` : "no-search";
}

/**
 * What HR reads when a search failed, by the short fixed word the API sends
 * for the reason. A word that is not listed gets `FAILURE_OTHER`.
 */
const FAILURE_SENTENCES: Record<string, string> = {
  mailbox_unreachable: "Your mailbox could not be reached. Try again in a moment.",
  mailbox_access_ended: "Access to your mailbox has ended. Reconnect it in Settings, then try again.",
  mailbox_not_connected: "No mailbox was connected. Connect one in Settings, then try again.",
  mailbox_differs:
    "This job's emails were listed from another mailbox. Connect that mailbox again in Settings.",
  mailbox_setup: "Something went wrong on our side. Please tell support.",
  job_not_open: "This job is not open, so its mailbox search did not run.",
  queue_unavailable: "The work queue could not be reached. Try again in a moment.",
  timed_out: "The search stopped before it finished. Try again.",
};

const FAILURE_OTHER = "The search did not finish. Try again.";

/** "1 email" or "64 emails". */
function emailCount(total: number): string {
  return `${total.toLocaleString()} ${total === 1 ? "email" : "emails"}`;
}

/**
 * The "Applications" step of a job, at `/jobs/<id>/applications`.
 *
 * A job whose requirements are not confirmed yet has this step locked, and
 * the page says so. An open job gets the mailbox search.
 */
export function JobApplications() {
  const { job } = useJob();
  if (stepStates(job).applications === "locked") {
    return <StepPlaceholder step="applications" />;
  }
  return <MailboxSearch />;
}

/**
 * The mailbox search of a job, in two columns like the mailbox section of
 * Settings. Left, always the same: what is searched. Right: where the search
 * stands, and the button that fits.
 *
 * The search is not made by this page and not by the API. The click only
 * asks the API to queue it; the worker reads the mailbox page by page and
 * saves one row per email. So the page shows what the API reports: not
 * searched yet, searching with the count so far, done with the total, or
 * failed with the reason. While a search is unfinished the page asks again
 * every few seconds; `useAskWhile` holds every case in which that stops.
 *
 * Every click that starts a search tells the API which search this page is
 * showing. The API starts a new one only when that is still the job's newest
 * search; otherwise it answers with the state as it is, and the page shows
 * that. So a tab that is behind never starts a search nobody needs.
 *
 * Below the two columns stands the list of the emails found, folded by
 * subject (`JobEmailList`). It is loaded when the page opens and each time a
 * search ends, never while one runs. In it HR leaves out what is no
 * application; every other listed email will be read.
 *
 * Nothing is confirmed on this page. The way on is a plain "Next" in the
 * bar. It is on once a search has ended and at least one email is in, and
 * while it is off the bar says why. The bar shows no count: the heading of
 * the list has the numbers ("Emails found · 23 · 2 left out"), and a line
 * "21 will be read" read as "will be read again" once the reading had
 * started. The click that starts the reading, and spends AI money, is made
 * in step 3.
 */
function MailboxSearch() {
  const { job, setEmailsIn } = useJob();
  const jobId = job.id;
  const [state, setState] = useState<EmailsState>({ kind: "loading" });
  // A status call failed while a search runs. The asking goes on.
  const [cannotReach, setCannotReach] = useState(false);
  // The click's own call to the API is on its way.
  const [starting, setStarting] = useState(false);
  const [startProblem, setStartProblem] = useState<string | null>(null);
  // What the list of emails is loaded for, or null while there is no list.
  const [listVersion, setListVersion] = useState<string | null>(null);

  /**
   * Puts one answer about the job's emails on the page.
   *
   * When no search is moving, the frame around the steps is told how many
   * emails are in: with the first one the row of steps opens CV reading.
   * While a search moves it is not told, so the step does not open in the
   * middle of a first search.
   */
  const showEmails = useCallback(
    (answer: JobEmails) => {
      setState({ kind: "ok", emails: answer });
      const version = listVersionOf(answer);
      if (version !== undefined) {
        setListVersion(version);
        setEmailsIn(answer.total - answer.leftOut);
      }
    },
    [setEmailsIn],
  );

  // Whether the page is still shown. An answer that arrives after the page
  // was left changes nothing.
  const shownRef = useRef(true);
  useEffect(() => {
    shownRef.current = true;
    return () => {
      shownRef.current = false;
    };
  }, []);

  /**
   * Puts the answer of one call on the page. It answers whether asking again
   * makes sense: `false` when the sign-in has ended or the job is gone.
   *
   * `first` is the call made when the page appears: if that one fails, the
   * page shows the failure. A later call that fails only shows a small line,
   * and the asking goes on.
   */
  const show = useCallback(
    (loaded: Loaded, first: boolean): boolean => {
      if (loaded.kind === "ok") {
        showEmails(loaded.emails);
        setCannotReach(false);
        return true;
      }
      if (loaded.kind === "signed_out") return false;
      if (loaded.kind === "missing") {
        setState({ kind: "missing" });
        return false;
      }
      if (first) {
        setState({ kind: "failed", message: loaded.message });
        return false;
      }
      setCannotReach(true);
      return true;
    },
    [showEmails],
  );

  // Asked once when the page appears, also after a reload in the middle of a
  // search: the answer says whether a search is unfinished, and only then
  // does the asking below start.
  useEffect(() => {
    // If the page is left before the answer arrives, the answer is dropped.
    let left = false;

    void loadEmails(jobId).then((loaded) => {
      if (!left) show(loaded, true);
    });

    return () => {
      left = true;
    };
  }, [jobId, show]);

  /** One later call: while a search is unfinished, and for "Check again". */
  const askAgain = useCallback(async (): Promise<boolean> => {
    const loaded = await loadEmails(jobId);
    if (!shownRef.current) return false;
    return show(loaded, false);
  }, [jobId, show]);

  const emails = state.kind === "ok" ? state.emails : null;
  const run = emails?.run ?? null;
  // A search that is still moving. One the API calls stuck is not asked about
  // any more: only a click changes it.
  const unfinished =
    run !== null && (run.status === "waiting" || run.status === "running") && !run.stuck;

  const { gaveUp, restart } = useAskWhile({
    active: unfinished,
    ask: askAgain,
    everyMs: ASK_EVERY_MS,
    giveUpAfterMs: STOP_ASKING_AFTER_MS,
  });

  /**
   * HR's click on "Search mailbox", "Search again" or "Try again". The page
   * names the search it is showing; the API decides whether a new one starts.
   */
  async function startSearch() {
    if (!emails) return;
    setStarting(true);
    setStartProblem(null);
    // A new round of asking, so an earlier stop is taken back.
    restart();
    try {
      const answer = await startMailSearch(jobId, emails.run?.id ?? null);
      if (!shownRef.current) return;
      // Started or not, the answer holds the list as it stands now.
      showEmails(answer.emails);
    } catch (error) {
      if (!shownRef.current) return;
      if (error instanceof ApiError && error.status === 401) return;
      if (error instanceof ApiError && error.status === 409) {
        // The mailbox or the job changed since the page was loaded. The
        // fresh state says what to do, so no second sentence is needed.
        await askAgain();
      } else {
        setStartProblem(apiFailureMessage(error));
      }
    } finally {
      if (shownRef.current) setStarting(false);
    }
  }

  /**
   * The job's counts after a "Leave out" or a "Put back" in the list. The
   * rest of the page's answer stays as it is.
   */
  function takeCounts(counts: { total: number; leftOut: number }) {
    setState((current) =>
      current.kind === "ok" ? { kind: "ok", emails: { ...current.emails, ...counts } } : current,
    );
    // As in `showEmails`: the steps are told when no search is moving.
    if (!unfinished) setEmailsIn(counts.total - counts.leftOut);
  }

  /** "Check again", after the page stopped asking: one call now, and a new round. */
  function checkAgain() {
    restart();
    void askAgain();
  }

  const heading = (
    <>
      <h2 className="text-lg font-semibold">
        <span className="font-normal text-brand-light-navy">Step 2: </span>Applications
      </h2>
      <p className="mt-1 mb-5 text-sm text-brand-light-navy">We find them in your mailbox</p>
    </>
  );

  if (!emails) {
    return (
      <>
        {heading}
        {state.kind === "loading" ? (
          <p className="text-sm text-brand-light-navy">Loading...</p>
        ) : null}
        {state.kind === "failed" ? <p className="text-sm text-red-700">{state.message}</p> : null}
        {state.kind === "missing" ? (
          <p className="text-sm text-brand-light-navy">This job does not exist.</p>
        ) : null}
        <StepBar step="applications" nextOff />
      </>
    );
  }

  const searching = starting || unfinished;
  const { total, leftOut } = emails;
  // The emails that are in: listed and not left out.
  const emailsIn = total - leftOut;

  // The one line of the bar: why "Next" is off. When it is on, the bar has
  // no line; the counts stand in the heading of the list.
  let barNote: string | undefined;
  if (searching) barNote = "Searching your mailbox. You can go on when the search has ended.";
  else if (total === 0) barNote = "Search your mailbox to find the applications.";
  else if (emailsIn === 0) barNote = "Every email is left out. Put at least one back to go on.";

  return (
    <>
      {heading}

      <section
        // The left column has no heading of its own, so the section is named here.
        aria-label="The mailbox search of this job"
        className="overflow-hidden rounded-xl border border-brand-navy/15 bg-white md:grid md:grid-cols-[3fr_2fr]"
      >
        <div className="p-6">
          <WhatIsSearched emails={emails} />
        </div>
        {/* The line between the two is on top on a phone and on the left on a laptop. */}
        <div className="border-t border-brand-navy/10 p-6 md:border-t-0 md:border-l">
          {/* `role="status"` makes a screen reader read the column when it changes. */}
          <div role="status">
            <SearchState
              emails={emails}
              searching={searching}
              stoppedAsking={unfinished && gaveUp}
              canSearch={job.status === "open" && !starting}
              onSearch={() => void startSearch()}
              onCheckAgain={checkAgain}
            />
            {unfinished && cannotReach ? (
              <p className="mt-3 text-sm text-brand-light-navy">
                Cannot reach the server. Trying again...
              </p>
            ) : null}
            {startProblem ? <p className="mt-3 text-sm text-red-700">{startProblem}</p> : null}
          </div>
        </div>
      </section>

      {listVersion !== null && total > 0 ? (
        <JobEmailList
          jobId={jobId}
          total={total}
          leftOut={leftOut}
          leftOutBySubject={emails.leftOutBySubject}
          version={listVersion}
          canChange={job.status === "open"}
          onCounts={takeCounts}
        />
      ) : null}

      <StepBar step="applications" note={barNote} nextOff={searching || emailsIn === 0} />
    </>
  );
}

/** The left column: which mailbox, which subject words, from which day, and what is left out. */
function WhatIsSearched({ emails }: { emails: JobEmails }) {
  const { job } = useJob();
  // A job that has a list shows the mailbox the list came from. A job with
  // none shows the mailbox a search would read now.
  const mailbox = emails.search.listedFrom ?? emails.mailbox.emailAddress;

  return (
    <>
      <dl className="space-y-3 text-sm">
        <div>
          <dt className="text-brand-light-navy">Mailbox</dt>
          <dd className="mt-0.5 font-medium break-all">{mailbox ?? "No mailbox connected"}</dd>
        </div>
        <div>
          <dt className="text-brand-light-navy">Subject holds one of</dt>
          <dd className="mt-1 flex flex-wrap gap-2">
            {job.subjectWords.map((phrase) => (
              <PhraseChip key={phrase} phrase={phrase} />
            ))}
          </dd>
        </div>
        <div>
          <dt className="text-brand-light-navy">Mail from</dt>
          <dd className="mt-0.5 font-medium">{plainDate(job.postingDate)} onward</dd>
        </div>
        <div>
          <dt className="text-brand-light-navy">With</dt>
          <dd className="mt-0.5 font-medium">A PDF or Word (.docx) file attached</dd>
        </div>
      </dl>

      {emails.search.olderLeftOut ? (
        <p className="mt-4 rounded-lg bg-brand-cream px-3 py-2 text-sm">
          Mail older than one year is not searched, so the search starts later than this
          job&apos;s posting date.
        </p>
      ) : null}

      <p className="mt-4 text-sm text-brand-light-navy">
        Emails in your Spam folder are not searched. If you expect more applications, look there
        and click &quot;Not spam&quot; in Gmail. The next search then finds them.
      </p>
    </>
  );
}

/**
 * The right column: where the search stands, in the first case that fits.
 *
 * A mailbox that cannot be searched comes first, because no button would
 * help: none connected, access ended, or another mailbox than the job's.
 * Then the search itself: running, stuck, failed, done, or never started.
 */
function SearchState(props: {
  emails: JobEmails;
  /** A search is running, or the click that starts one is on its way. */
  searching: boolean;
  /** The page stopped asking by itself while the search was still unfinished. */
  stoppedAsking: boolean;
  /** A click may start a search now. */
  canSearch: boolean;
  onSearch: () => void;
  onCheckAgain: () => void;
}) {
  const { emails, searching, stoppedAsking, canSearch, onSearch, onCheckAgain } = props;
  const { mailbox, search, run, total } = emails;

  /** The emails listed by earlier searches, said under a state that is not "done". */
  const listedSoFar =
    total > 0 ? (
      <p className="mt-2 text-sm text-brand-light-navy">
        {emailCount(total)} {total === 1 ? "is" : "are"} listed so far, and stay listed.
      </p>
    ) : null;

  const toSettings = (label: string) => (
    <Link href="/settings" className={`mt-4 px-4 py-2 ${LINK_BUTTON_CLASSES}`}>
      {label}
    </Link>
  );

  const searchButton = (label: string, quiet = false) => (
    <button
      type="button"
      onClick={onSearch}
      disabled={!canSearch}
      className={quiet ? `mt-4 ${QUIET_BUTTON_CLASSES}` : `mt-4 px-4 py-2 ${BUTTON_CLASSES}`}
    >
      {label}
    </button>
  );

  if (searching) {
    return (
      <>
        <StateLabel tone="plain">Searching</StateLabel>
        <p className="mt-2 font-medium">Searching your mailbox...</p>
        <BigCount>{emailCount(total)} found so far</BigCount>
        <p className="mt-2 text-sm text-brand-light-navy">
          You can leave this page. The search goes on.
        </p>
        {stoppedAsking ? (
          <p className="mt-3 text-sm">
            This page has stopped checking.{" "}
            <button
              type="button"
              onClick={onCheckAgain}
              className="font-medium text-brand-purple underline focus-visible:outline-2 focus-visible:outline-brand-navy"
            >
              Check again
            </button>
          </p>
        ) : null}
      </>
    );
  }

  if (mailbox.state === "not_connected") {
    return (
      <>
        <StateLabel tone="plain">No mailbox</StateLabel>
        <p className="mt-2 font-medium">Connect your mailbox first</p>
        <p className="mt-2 text-sm text-brand-light-navy">
          Siftmerit finds the applications in your company&apos;s mailbox. None is connected yet.
        </p>
        {listedSoFar}
        {toSettings("Go to Settings")}
      </>
    );
  }

  if (mailbox.state === "access_ended") {
    return (
      <>
        <StateLabel tone="red">Access ended</StateLabel>
        <p role="alert" className="mt-2 font-medium text-red-700">
          Reconnect your mailbox
        </p>
        <p className="mt-2 text-sm text-brand-light-navy">
          Google no longer lets Siftmerit read{" "}
          <span className="font-medium break-all">{mailbox.emailAddress}</span>. Reconnect it in
          Settings, then search here.
        </p>
        {listedSoFar}
        {toSettings("Go to Settings")}
      </>
    );
  }

  if (search.mailboxDiffers) {
    return (
      <>
        <StateLabel tone="amber">Another mailbox</StateLabel>
        <p className="mt-2 font-medium">This job belongs to another mailbox</p>
        <p className="mt-2 text-sm text-brand-light-navy">
          This job&apos;s emails were listed from{" "}
          <span className="font-medium break-all">{search.listedFrom}</span>. The mailbox
          connected now is <span className="font-medium break-all">{mailbox.emailAddress}</span>.
          Connect that mailbox again, or create a new job for the new mailbox.
        </p>
        {listedSoFar}
        {toSettings("Go to Settings")}
      </>
    );
  }

  if (run?.stuck) {
    return (
      <>
        <StateLabel tone="amber">Taking too long</StateLabel>
        <p className="mt-2 font-medium">This is taking too long</p>
        <p className="mt-2 text-sm text-brand-light-navy">
          The search has stopped moving. Trying again starts it from the beginning; emails that
          are already listed are not listed twice.
        </p>
        {listedSoFar}
        {searchButton("Try again")}
      </>
    );
  }

  if (run?.status === "failed") {
    return (
      <>
        <StateLabel tone="red">Search failed</StateLabel>
        <p role="alert" className="mt-2 font-medium text-red-700">
          {FAILURE_SENTENCES[run.error ?? ""] ?? FAILURE_OTHER}
        </p>
        {listedSoFar}
        {searchButton("Try again")}
      </>
    );
  }

  if (run?.status === "done") {
    return (
      <>
        <StateLabel tone="green">Searched</StateLabel>
        <BigCount>{total === 0 ? "No emails found" : `${emailCount(total)} found`}</BigCount>
        <p className="mt-1 text-sm text-brand-light-navy">
          Searched {run.finishedAt ? new Date(run.finishedAt).toLocaleString() : "just now"}
        </p>
        {total === 0 ? (
          <p className="mt-3 text-sm">
            No email matches the subject words with a PDF or Word file. Check the subject words,
            and look in your Spam folder.
          </p>
        ) : null}
        {run.note === "list_capped" ? (
          <p className="mt-3 rounded-lg bg-brand-cream px-3 py-2 text-sm">
            More than {search.maxEmails.toLocaleString()} emails match. Only the newest{" "}
            {search.maxEmails.toLocaleString()} of this search are listed. To see only the
            applications, create a new job with more exact subject words.
          </p>
        ) : null}
        {searchButton("Search again", true)}
      </>
    );
  }

  return (
    <>
      <StateLabel tone="plain">Not searched yet</StateLabel>
      <p className="mt-2 font-medium">Find the applications for this job</p>
      <p className="mt-2 text-sm text-brand-light-navy">
        The search takes about a minute for a few hundred emails.
      </p>
      {listedSoFar}
      {searchButton("Search mailbox")}
    </>
  );
}

/** The one number of the search, large. */
function BigCount({ children }: { children: ReactNode }) {
  return <p className="mt-2 text-2xl font-semibold">{children}</p>;
}
