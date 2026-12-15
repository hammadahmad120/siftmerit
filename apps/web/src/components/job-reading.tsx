"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { AiIcon } from "@/components/ai-icon";
import { Banner } from "@/components/banner";
import { useJob } from "@/components/job-frame";
import { ReadingResults } from "@/components/reading-results";
import { StepBar } from "@/components/step-bar";
import { StepPlaceholder } from "@/components/step-placeholder";
import {
  ApiError,
  apiFailureMessage,
  getJobReading,
  readJobEmailAnyway,
  startJobReading,
  tryJobReadingAgain,
  type JobReading,
  type StartReadingAnswer,
} from "@/lib/api";
import { stepStates } from "@/lib/job-steps";
import { BUTTON_CLASSES } from "@/lib/styles";
import { useAskWhile } from "@/lib/use-ask-while";

/** While a round runs, the page asks for the reading state this often. */
const ASK_EVERY_MS = 3000;

/**
 * After this long the page stops asking by itself, whatever the round does.
 * It is only a stop for a page left open: whether a round has stopped moving
 * is decided by the API, after five minutes without a change, and the asking
 * ends then too. A round of 50 emails takes a minute or two.
 */
const STOP_ASKING_AFTER_MS = 10 * 60 * 1000;

const STOPPED =
  "Something looks wrong: the reading has stopped. It goes on by itself when the service is back.";

/** How one call for the reading state ended. */
type Loaded =
  | { kind: "ok"; reading: JobReading }
  /** The sign-in has ended. The call helper has signed the user out; the page guard goes to sign-in. */
  | { kind: "signed_out" }
  /** The job is gone, or is not the company's. */
  | { kind: "missing" }
  | { kind: "failed"; message: string };

async function loadReading(jobId: string): Promise<Loaded> {
  try {
    return { kind: "ok", reading: (await getJobReading(jobId)).reading };
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return { kind: "signed_out" };
    if (error instanceof ApiError && error.status === 404) return { kind: "missing" };
    return { kind: "failed", message: apiFailureMessage(error) };
  }
}

/** "1 email", "22 emails". */
function emails(count: number): string {
  return `${count} ${count === 1 ? "email" : "emails"}`;
}

/** Why a round was stopped as a whole, in words for HR. Not for a stop for the AI service: see `aiStopOf`. */
function whyRoundFailed(error: string | null): ReactNode {
  const settings = (
    <Link href="/settings" className="underline">
      Settings
    </Link>
  );
  if (error === "mailbox_access_ended") {
    return <>The mailbox cannot be read: access to it has ended. Reconnect it in {settings}.</>;
  }
  if (error === "mailbox_not_connected") {
    return <>The mailbox was disconnected. Connect it again in {settings}.</>;
  }
  if (error === "mailbox_differs") {
    return <>Another mailbox is connected than the one this job&apos;s emails came from.</>;
  }
  if (error === "job_not_open") return "The job is not open any more, so the reading stopped.";
  if (error === "queue_unavailable") return "The reading could not be started. Try again in a moment.";
  return "The reading stopped because something went wrong on our side.";
}

/**
 * A round that stopped for the AI service: `busy` when the service said
 * "slow down" again and again, `unavailable` when it cannot be used at all
 * (our key or our credit, which HR cannot repair and is not told). Null for
 * every other reason.
 */
type AiStop = "busy" | "unavailable";

function aiStopOf(error: string | null): AiStop | null {
  if (error === "ai_busy") return "busy";
  if (error === "ai_setup" || error === "ai_no_credit") return "unavailable";
  return null;
}

const AI_STOP_SENTENCES: Record<AiStop, string> = {
  busy: "Reading paused: the AI service is busy. Start again in a few minutes.",
  unavailable: "Reading stopped: the AI service is not available right now. Please try again later.",
};

/** Whether the job's newest round is not over: it runs, or it has stopped moving. */
function roundUnfinished(reading: JobReading): boolean {
  return reading.round?.status === "running" || reading.round?.status === "stopped";
}

/**
 * How many emails the next round can take: those that wait, and, when no
 * round is in work, those whose text is saved and that the AI has not read.
 * While a round runs, such an email is in work and not waiting.
 */
function waitingToRead(reading: JobReading): number {
  const { counts } = reading;
  return counts.waiting + (roundUnfinished(reading) ? 0 : counts.fetched);
}

/**
 * How many emails the product is finished with: every result that is final.
 * It is the sum of four of the tiles: candidates, not a CV, duplicates, and
 * could not be read (which counts the emails gone from the mailbox too). An
 * email that had a problem is not among them: it has no result yet.
 */
function readSoFar(reading: JobReading): number {
  const { counts } = reading;
  return (
    counts.candidates + counts.notACv + counts.duplicates + counts.couldNotRead + counts.notInMailbox
  );
}

/**
 * Step 3 of a job: the reading of its emails.
 *
 * The main card says how far the reading is and holds the step's button.
 * Under it a row of tiles counts how the emails ended, and each tile opens
 * its emails in a popup (`ReadingResults`).
 *
 * What a round does: the worker fetches each email from the mailbox and
 * saves the text of its PDF and Word files. An email with no file that has
 * text is counted as "could not be read". Every other email is read by AI:
 * it becomes a candidate with a fact sheet, or is counted as "not a CV" or
 * as a duplicate. An email that fails three times "had a problem", and HR
 * can have it tried again. The candidates themselves are shown by step 4.
 *
 * A click only asks the API to start a round, and the API answers at once.
 * The work happens in the worker, so while a round runs the page asks the
 * API for the state every few seconds. That asking always ends:
 *
 * - the round is done, or was stopped as a whole;
 * - the API says the round has stopped moving: the card says so, and
 *   nothing more is asked;
 * - the page is left, the sign-in has ended, or the job is gone;
 * - ten minutes have passed: the card says to reload.
 *
 * In a tab that is in the background nothing is asked. `useAskWhile` holds
 * these cases.
 *
 * A round that stops for the AI service is told by a banner at the top of
 * the step. It shows when the stop arrives on this page, and stays until HR
 * closes it or starts reading again. A page opened later shows no banner
 * and no line about it: nobody knows then whether the service is still in
 * trouble, and the next click finds out.
 */
export function JobReadingStep() {
  const { job } = useJob();
  const jobId = job.id;
  const open = stepStates(job).reading !== "locked";

  const [reading, setReading] = useState<JobReading | null>(null);
  // The first call failed, or the job is gone: nothing can be started.
  const [loadProblem, setLoadProblem] = useState<{ message: string; canRetry: boolean } | null>(
    null,
  );
  // Counts HR's clicks on "Try again" after a first call that failed.
  const [loadTry, setLoadTry] = useState(0);
  // A later call failed while a round runs. The asking goes on.
  const [cannotReach, setCannotReach] = useState(false);
  // A click's own call to the API is on its way.
  const [starting, setStarting] = useState(false);
  // What the last click on the card's button brought, when it was not a started round.
  const [clickNote, setClickNote] = useState<string | null>(null);
  // The same for a click in a popup: "Try again" or "Read it anyway".
  const [popupNote, setPopupNote] = useState<string | null>(null);
  // A round stopped for the AI service while this page watched it.
  const [aiStop, setAiStop] = useState<AiStop | null>(null);
  // The round this page saw running last, to notice the moment it stops.
  const runningRoundRef = useRef<string | null>(null);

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
   */
  const show = useCallback((loaded: Loaded, first: boolean): boolean => {
    if (loaded.kind === "ok") {
      const round = loaded.reading.round;
      // The round this page saw running has stopped for the AI service.
      if (round && round.id === runningRoundRef.current && round.status === "failed") {
        const stop = aiStopOf(round.error);
        if (stop) setAiStop(stop);
      }
      runningRoundRef.current = round?.status === "running" ? round.id : null;
      setReading(loaded.reading);
      setCannotReach(false);
      return true;
    }
    if (loaded.kind === "signed_out") return false;
    if (loaded.kind === "missing") {
      setLoadProblem({ message: "This job does not exist any more.", canRetry: false });
      return false;
    }
    if (first) {
      setLoadProblem({ message: loaded.message, canRetry: true });
      return false;
    }
    setCannotReach(true);
    return true;
  }, []);

  // Asked once when the step appears, also after a reload in the middle of
  // a round: the answer says whether a round is running, and only then does
  // the asking below start. A locked step asks nothing. `loadTry` asks once
  // more, after a first call that failed.
  useEffect(() => {
    if (!open) return;
    // If the page is left before the answer arrives, the answer is dropped.
    let left = false;

    void loadReading(jobId).then((loaded) => {
      if (!left) show(loaded, true);
    });

    return () => {
      left = true;
    };
  }, [jobId, open, show, loadTry]);

  /** One later call, while a round runs. */
  const askAgain = useCallback(async (): Promise<boolean> => {
    const loaded = await loadReading(jobId);
    if (!shownRef.current) return false;
    return show(loaded, false);
  }, [jobId, show]);

  const round = reading?.round ?? null;
  // Only a round that is moving is asked about. One the API calls stopped
  // is not: the card says so, and a reload shows whether it went on.
  const running = round?.status === "running";

  const { gaveUp, restart } = useAskWhile({
    active: open && running,
    ask: askAgain,
    everyMs: ASK_EVERY_MS,
    giveUpAfterMs: STOP_ASKING_AFTER_MS,
  });

  /**
   * Asks the API to start a round, and puts its answer on the page. `call`
   * is the start of a round: of waiting emails, of failed ones, or of one
   * "not a CV" email. It answers whether a round started, and otherwise the
   * sentence for HR, or null when the state on the page says it already.
   * `nothing` says that no email of the kind asked for was there.
   */
  async function startRound(
    call: () => Promise<StartReadingAnswer>,
  ): Promise<{ started: boolean; note: string | null; nothing?: boolean }> {
    setStarting(true);
    setClickNote(null);
    setPopupNote(null);
    setAiStop(null);
    // A new round of asking, so an earlier stop is taken back.
    restart();
    try {
      const answer = await call();
      if (!shownRef.current) return { started: false, note: null };
      // Started or not, the answer holds the state as it stands now.
      const answered = answer.reading.round;
      runningRoundRef.current = answered?.status === "running" ? answered.id : null;
      // Rare: the round this click started has stopped before the answer came.
      if (answer.started && answered?.status === "failed") setAiStop(aiStopOf(answered.error));
      setReading(answer.reading);
      setCannotReach(false);
      if (answer.started) return { started: true, note: null };
      if (answer.reason === "round_running") return { started: false, note: "A round is already running." };
      if (answer.reason === "nothing_to_read") {
        return { started: false, note: "No email is waiting to be read.", nothing: true };
      }
      // `round_stopped` needs no note of its own: the state says it.
      return { started: false, note: null };
    } catch (error) {
      if (!shownRef.current) return { started: false, note: null };
      // A 401 has signed the user out already; the page guard takes over.
      const signedOut = error instanceof ApiError && error.status === 401;
      return { started: false, note: signedOut ? null : apiFailureMessage(error) };
    } finally {
      if (shownRef.current) setStarting(false);
    }
  }

  /** HR's click on the card's button: the emails that wait. */
  async function start() {
    const { note } = await startRound(() => startJobReading(jobId));
    if (shownRef.current) setClickNote(note);
  }

  /** HR's "Try again" in the popup: one email that had a problem, or with `null` all of them. */
  async function tryAgain(emailId: string | null): Promise<boolean> {
    const { started, note } = await startRound(() => tryJobReadingAgain(jobId, emailId));
    if (shownRef.current) setPopupNote(note);
    return started;
  }

  /**
   * HR's "Read it anyway" in the popup of "Not a CV": the email is read once
   * more, with the AI told that HR says it holds a CV. One AI call.
   */
  async function readAnyway(emailId: string): Promise<boolean> {
    const { started, note, nothing } = await startRound(() => readJobEmailAnyway(jobId, emailId));
    if (shownRef.current) {
      // Somebody else had it read, or left it out, since the popup was opened.
      setPopupNote(nothing ? "This email is not on the list any more." : note);
    }
    return started;
  }

  const heading = (
    <>
      <h2 className="text-lg font-semibold">
        <span className="font-normal text-brand-light-navy">Step 3: </span>CV reading
      </h2>
      <p className="mt-1 mb-5 text-sm text-brand-light-navy">AI reads every CV</p>
    </>
  );

  // A locked step shows what it will do and what unlocks it.
  if (!open) return <StepPlaceholder step="reading" />;

  if (!reading) {
    return (
      <>
        {heading}
        {loadProblem ? (
          <p role="alert" className="text-sm text-red-700">
            {loadProblem.message}{" "}
            {loadProblem.canRetry ? (
              <button
                type="button"
                onClick={() => {
                  setLoadProblem(null);
                  setLoadTry((tries) => tries + 1);
                }}
                className="cursor-pointer font-medium underline hover:no-underline"
              >
                Try again
              </button>
            ) : null}
          </p>
        ) : (
          <p className="text-sm text-brand-light-navy">Loading…</p>
        )}
        <StepBar step="reading" nextOff />
      </>
    );
  }

  const { counts } = reading;
  const read = readSoFar(reading);
  const waiting = waitingToRead(reading);
  const next = Math.min(waiting, reading.roundSize);
  const unfinished = roundUnfinished(reading);
  const firstRound = round === null;

  // Something HR should know beside the count, when there is something. It
  // is red when the reading itself is in trouble. A stop for the AI service
  // is told by the banner, not here.
  let notice: ReactNode = null;
  let noticeIsTrouble = false;
  if (round?.status === "stopped") {
    notice = STOPPED;
    noticeIsTrouble = true;
  } else if (running && gaveUp) {
    notice = "This page stopped checking. Reload it to see the latest.";
  } else if (running && cannotReach) notice = "The API cannot be reached. Still trying…";
  else if (clickNote) notice = clickNote;
  else if (round?.status === "failed" && aiStopOf(round.error) === null) {
    notice = whyRoundFailed(round.error);
    noticeIsTrouble = true;
  }

  // Where the reading stands, in one sentence under the progress bar.
  let standing: string;
  if (running) standing = "Reading…";
  else if (waiting > 0) {
    standing = firstRound
      ? "Nothing is read until you click."
      : `${emails(waiting)} ${waiting === 1 ? "is" : "are"} still waiting.`;
  } else if (firstRound) standing = "No email is waiting to be read.";
  else if (counts.failed > 0) {
    standing = `${emails(counts.failed)} had a problem. Open "Had a problem" below to try again.`;
  } else standing = "Every email has been read.";

  // The bar's one line: the count, and what "Next" waits for.
  let barNote = `Read ${read} of ${counts.in}`;
  if (waiting > 0) barNote += ` · ${waiting} waiting`;
  barNote += ". Step 4, the candidates, is not built yet.";

  const showButton = unfinished || waiting > 0;

  return (
    <>
      {heading}

      {aiStop ? (
        <div className="mb-4">
          <Banner tone={aiStop === "busy" ? "amber" : "red"} onClose={() => setAiStop(null)}>
            {AI_STOP_SENTENCES[aiStop]}
          </Banner>
        </div>
      ) : null}

      <section
        aria-label="The reading of this job's emails"
        className="rounded-xl border border-brand-navy/15 bg-white p-6"
      >
        <p className="inline-flex items-center gap-1.5 rounded-full bg-brand-purple/10 px-2.5 py-0.5 text-xs font-medium text-brand-purple">
          <AiIcon className="size-3.5" /> Read by AI
        </p>
        <p className="mt-3 text-2xl font-semibold">
          {firstRound
            ? `${emails(waiting)} ${waiting === 1 ? "is" : "are"} waiting to be read`
            : `Read ${read} of ${counts.in}`}
        </p>

        {firstRound ? null : (
          <div
            role="progressbar"
            aria-label="Emails read"
            aria-valuemin={0}
            aria-valuemax={counts.in}
            aria-valuenow={read}
            className="mt-3 h-2 overflow-hidden rounded-full bg-brand-navy/10"
          >
            <div
              // Purple while the AI is at work, navy when it rests.
              className={`h-full rounded-full transition-[width] duration-500 ${running ? "bg-brand-purple" : "bg-brand-navy"}`}
              style={{ width: `${counts.in > 0 ? Math.round((read / counts.in) * 100) : 0}%` }}
            />
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
          {/* `role="status"` makes a screen reader read the lines when they change. */}
          <div role="status" className="min-w-0 text-sm">
            {notice ? (
              <p className={`font-medium ${noticeIsTrouble ? "text-red-700" : ""}`}>{notice}</p>
            ) : null}
            <p className={notice ? "mt-1" : undefined}>{standing}</p>
            {counts.in > reading.roundSize && waiting > 0 ? (
              <p className="mt-1 text-brand-light-navy">
                CVs are read {reading.roundSize} at a time.
                {firstRound ? null : " Nothing more is read until you click."}
              </p>
            ) : null}
          </div>

          {showButton ? (
            <button
              type="button"
              onClick={() => void start()}
              disabled={starting || unfinished || waiting === 0}
              className={`shrink-0 px-4 py-2 ${BUTTON_CLASSES}`}
            >
              {starting
                ? "Starting…"
                : unfinished
                  ? "Reading…"
                  : firstRound
                    ? "Start reading"
                    : `Read the next ${next}`}
            </button>
          ) : null}
        </div>
      </section>

      {/* The tiles show once the job has had a round: before that there is no result to count. */}
      {firstRound ? null : (
        <ReadingResults
          jobId={jobId}
          counts={counts}
          canStart={!starting && !unfinished}
          note={popupNote}
          onTryAgain={tryAgain}
          onReadAnyway={readAnyway}
        />
      )}

      <StepBar step="reading" note={barNote} nextOff />
    </>
  );
}
