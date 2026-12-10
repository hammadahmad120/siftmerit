"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { useJob } from "@/components/job-frame";
import { StepBar, type StepAction } from "@/components/step-bar";
import { JOB_STEPS, stepJobOpensOn, stepPath, stepStates, type StepKey } from "@/lib/job-steps";
import { LINK_BUTTON_CLASSES } from "@/lib/styles";

/**
 * The page of a step that has no screen of its own yet. It says what will
 * happen in the step, and one of two things:
 *
 * - The step is locked: what must be finished first, with a link to the step
 *   the job is at. HR can reach a locked step only by typing its address;
 *   the row of steps does not link to it.
 * - The step is open: that it is not built yet.
 *
 * The task that builds a step replaces this with the step's real content.
 *
 * A step that is built in part hands in three things for when it is open:
 * `openText`, which says what works already; `bar`, the note and the action
 * of the bar at the bottom; and `children`, the pieces of the step's real
 * page that exist already, shown under the text. A locked step shows none.
 */
export function StepPlaceholder({
  step,
  openText,
  bar,
  children,
}: {
  step: StepKey;
  openText?: string;
  bar?: { note?: ReactNode; action?: StepAction };
  children?: ReactNode;
}) {
  const { job } = useJob();
  const details = JOB_STEPS.find((item) => item.key === step);
  if (!details) return null;

  const locked = stepStates(job)[step] === "locked";
  // Where HR can go on with the job: the step it opens on.
  const at = JOB_STEPS.find((item) => item.key === stepJobOpensOn(job));

  return (
    <div className="max-w-3xl">
      <h2 className="text-lg font-semibold">
        {details.number ? (
          <span className="font-normal text-brand-light-navy">Step {details.number}: </span>
        ) : null}
        {details.title}
      </h2>
      <p className="mt-1 text-sm text-brand-light-navy">{details.who}</p>

      <div className="mt-5 rounded-xl border border-dashed border-brand-navy/25 p-5">
        <p className="text-sm">{details.what}</p>
        {locked ? (
          <>
            <p className="mt-3 text-sm font-medium">This step is locked. {details.unlocks}</p>
            {at ? (
              <Link
                href={stepPath(job.id, at.key)}
                className={`mt-4 px-4 py-2 ${LINK_BUTTON_CLASSES}`}
              >
                Go to {at.title}
              </Link>
            ) : null}
          </>
        ) : (
          <p className="mt-3 text-sm font-medium">
            {openText ?? "This step is open, and it is not built yet."}
          </p>
        )}
      </div>

      {locked ? null : children}

      <StepBar step={step} note={locked ? undefined : bar?.note} action={locked ? undefined : bar?.action} />
    </div>
  );
}
