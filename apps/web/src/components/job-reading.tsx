"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useJob } from "@/components/job-frame";
import { ReadingCouldNotRead } from "@/components/reading-could-not-read";
import { StepPlaceholder } from "@/components/step-placeholder";
import {
  ApiError,
  apiFailureMessage,
  getJobReading,
  startJobReading,
  type JobReading,
  type StartReadingAnswer,
} from "@/lib/api";
import { stepStates } from "@/lib/job-steps";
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

/** Why a round was stopped as a whole, in words for HR. */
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
 * The counts as one line: "Read 23 of 23 · 20 candidates · 1 not a CV ·
 * 1 duplicate · 1 could not be read". An email counts as read once the
 * product is finished with it, whatever the result.
 */
function countsLine(reading: JobReading): string {
  const { counts } = reading;
  const read =
    counts.candidates + counts.notACv + counts.duplicates + counts.couldNotRead + counts.notInMailbox;
  const waiting = waitingToRead(reading);

  const parts = [`Read ${read} of ${counts.in}`];
  if (counts.candidates > 0) {
    parts.push(`${counts.candidates} ${counts.candidates === 1 ? "candidate" : "candidates"}`);
  }
  if (counts.notACv > 0) parts.push(`${counts.notACv} not a CV`);
  if (counts.duplicates > 0) {
    parts.push(`${counts.duplicates} ${counts.duplicates === 1 ? "duplicate" : "duplicates"}`);
  }
  if (counts.couldNotRead > 0) parts.push(`${counts.couldNotRead} could not be read`);
  if (counts.failed > 0) parts.push(`${counts.failed} had a problem`);
  if (counts.notInMailbox > 0) parts.push(`${counts.notInMailbox} no longer in the mailbox`);
  if (waiting > 0) parts.push(`${waiting} waiting`);
  return parts.join(" · ");
}

/**
 * Step 3 of a job, as far as it is built: the button that starts a round of
 * reading, one line that says how the reading stands, and the first tile of
 * the step's page, "Could not be read". The step's main card and its other
 * tiles come with later tasks; until then the page keeps its placeholder
 * text.
 *
 * What a round does today: the worker fetches each email from the mailbox
 * and saves the text of its PDF and Word files. An email with no file that
 * has text is counted as "could not be read". Every other email is read by
 * AI: it becomes a candidate with a fact sheet, or is counted as "not a CV"
 * or as a duplicate. The candidates themselves are shown by a later task.
 *
 * The click only asks the API to start a round, and the API answers at
 * once. The work happens in the worker, so while a round runs the page asks
 * the API for the state every few seconds. That asking always ends:
 *
 * - the round is done, or was stopped as a whole;
 * - the API says the round has stopped moving: the line says so, and
 *   nothing more is asked;
 * - the page is left, the sign-in has ended, or the job is gone;
 * - ten minutes have passed: the line says to reload.
 *
 * In a tab that is in the background nothing is asked. `useAskWhile` holds
 * these cases.
 */
export function JobReadingStep() {
  const { job } = useJob();
  const jobId = job.id;
  const open = stepStates(job).reading !== "locked";

  const [reading, setReading] = useState<JobReading | null>(null);
  // The first call failed, or the job is gone: nothing can be started.
  const [loadProblem, setLoadProblem] = useState<string | null>(null);
  // A later call failed while a round runs. The asking goes on.
  const [cannotReach, setCannotReach] = useState(false);
  // The click's own call to the API is on its way.
  const [starting, setStarting] = useState(false);
  // What the last click brought, when it was not a started round.
  const [clickNote, setClickNote] = useState<string | null>(null);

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
      setReading(loaded.reading);
      setCannotReach(false);
      return true;
    }
    if (loaded.kind === "signed_out") return false;
    if (loaded.kind === "missing") {
      setLoadProblem("This job does not exist any more.");
      return false;
    }
    if (first) {
      setLoadProblem(loaded.message);
      return false;
    }
    setCannotReach(true);
    return true;
  }, []);

  // Asked once when the step appears, also after a reload in the middle of
  // a round: the answer says whether a round is running, and only then does
  // the asking below start. A locked step asks nothing.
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
  }, [jobId, open, show]);

  /** One later call, while a round runs. */
  const askAgain = useCallback(async (): Promise<boolean> => {
    const loaded = await loadReading(jobId);
    if (!shownRef.current) return false;
    return show(loaded, false);
  }, [jobId, show]);

  const round = reading?.round ?? null;
  // Only a round that is moving is asked about. One the API calls stopped
  // is not: the line says so, and a reload shows whether it went on.
  const running = round?.status === "running";

  const { gaveUp, restart } = useAskWhile({
    active: open && running,
    ask: askAgain,
    everyMs: ASK_EVERY_MS,
    giveUpAfterMs: STOP_ASKING_AFTER_MS,
  });

  /** HR's click on the button. The API decides whether a round starts. */
  async function start() {
    setStarting(true);
    setClickNote(null);
    // A new round of asking, so an earlier stop is taken back.
    restart();
    try {
      const answer: StartReadingAnswer = await startJobReading(jobId);
      if (!shownRef.current) return;
      // Started or not, the answer holds the state as it stands now.
      setReading(answer.reading);
      setCannotReach(false);
      if (!answer.started) {
        if (answer.reason === "round_running") setClickNote("A round is already running.");
        else if (answer.reason === "nothing_to_read") setClickNote("No email is waiting to be read.");
        // `round_stopped` needs no note of its own: the state says it.
      }
    } catch (error) {
      if (!shownRef.current) return;
      // A 401 has signed the user out already; the page guard takes over.
      if (!(error instanceof ApiError && error.status === 401)) {
        setClickNote(apiFailureMessage(error));
      }
    } finally {
      if (shownRef.current) setStarting(false);
    }
  }

  // The one line of the bar.
  let note: ReactNode = "Loading…";
  if (loadProblem) note = loadProblem;
  else if (reading) {
    if (round?.status === "stopped") note = STOPPED;
    else if (running && gaveUp) {
      note = `${countsLine(reading)}. This page stopped checking. Reload it to see the latest.`;
    } else if (running) {
      note = `Reading… ${countsLine(reading)}${cannotReach ? " (the API cannot be reached, still trying)" : ""}`;
    } else if (clickNote) note = clickNote;
    else if (round?.status === "failed") {
      note = (
        <>
          {whyRoundFailed(round.error)} {countsLine(reading)}.
        </>
      );
    } else if (round === null) note = `${emails(waitingToRead(reading))} waiting to be read.`;
    else note = `${countsLine(reading)}.`;
  }

  const waiting = reading ? waitingToRead(reading) : 0;
  const next = Math.min(waiting, reading?.roundSize ?? waiting);
  const unfinished = reading !== null && roundUnfinished(reading);

  return (
    <StepPlaceholder
      step="reading"
      openText="This step is open, and its first parts are built: a round fetches each email, and AI reads its CV into a candidate with a fact sheet. The candidates are shown with a later task."
      bar={{
        note,
        action: {
          // The first round has no number: HR has not seen a count yet.
          label: round === null || waiting === 0 ? "Start reading" : `Read the next ${next}`,
          busyLabel: "Starting…",
          busy: starting,
          disabled: reading === null || loadProblem !== null || waiting === 0 || unfinished,
          onClick: () => void start(),
        },
      }}
    >
      {/* A tile shows once the job has had a round: before that there is no result to count. */}
      {reading && round !== null ? (
        <ReadingCouldNotRead jobId={jobId} count={reading.counts.couldNotRead} />
      ) : null}
    </StepPlaceholder>
  );
}
