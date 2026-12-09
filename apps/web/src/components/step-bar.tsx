"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { useJob } from "@/components/job-frame";
import { JOB_STEPS, stepPath, stepStates, type StepKey } from "@/lib/job-steps";
import { BUTTON_CLASSES, LINK_BUTTON_CLASSES, QUIET_BUTTON_CLASSES } from "@/lib/styles";

/**
 * The step's own action, on the right of the bar: the thing that finishes
 * the step. Its label says what it does ("Confirm requirements"), never just
 * "Next", because it changes the job and does not only turn a page.
 */
export type StepAction = {
  label: string;
  /** The words on the button while it is being carried out. */
  busyLabel: string;
  busy: boolean;
  /** Something is missing. The bar's note says what. */
  disabled: boolean;
  onClick: () => void;
};

/**
 * The bar at the bottom of a step. It stays at the bottom of the window, so
 * the way forward is in reach however long the step's content is.
 *
 * - Left: "Back", to the step before. It only looks: going back never undoes
 *   a step.
 * - Middle: `note`, one line. A count, or the reason the button is off.
 * - Right: the step's own `action`. A step without one (it is finished, and
 *   HR is only looking at it) gets "Next" to the step after, if that step is
 *   not locked. `secondary` is a quiet button beside it, for example "Edit
 *   requirements".
 * - `nextOff`: for a step that has no action of its own and is left with a
 *   plain "Next", such as Applications. "Next" is then always drawn, and it
 *   is switched off while the way on is not open; the `note` says why. So HR
 *   sees where the step leads before it can be clicked.
 *
 * Every step puts this bar at the end of its own content and says what its
 * action is. The bar works out "Back" and "Next" itself from the list of
 * steps.
 */
export function StepBar(props: {
  step: StepKey;
  note?: ReactNode;
  action?: StepAction;
  secondary?: { label: string; onClick: () => void };
  nextOff?: boolean;
}) {
  const { step, note, action, secondary, nextOff } = props;
  const { job } = useJob();

  const index = JOB_STEPS.findIndex((item) => item.key === step);
  const before = index > 0 ? JOB_STEPS[index - 1] : null;
  const after = index < JOB_STEPS.length - 1 ? JOB_STEPS[index + 1] : null;
  const afterIsOpen = after ? stepStates(job)[after.key] !== "locked" : false;

  return (
    <div className="fixed inset-x-0 bottom-0 z-10 border-t border-brand-navy/15 bg-white/95 backdrop-blur">
      <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-x-4 gap-y-2 px-6 py-3">
        {before ? (
          <Link href={stepPath(job.id, before.key)} className={QUIET_BUTTON_CLASSES}>
            <span aria-hidden="true">← </span>Back
          </Link>
        ) : null}

        {/* `role="status"` makes a screen reader read the line when it changes. */}
        <div role="status" className="min-w-0 flex-1 text-sm text-brand-light-navy">
          {note}
        </div>

        {secondary ? (
          <button type="button" onClick={secondary.onClick} className={QUIET_BUTTON_CLASSES}>
            {secondary.label}
          </button>
        ) : null}

        {action ? (
          <button
            type="button"
            onClick={action.onClick}
            disabled={action.disabled || action.busy}
            className={`px-4 py-2 ${BUTTON_CLASSES}`}
          >
            {action.busy ? action.busyLabel : action.label}
            {action.busy ? null : <span aria-hidden="true"> →</span>}
          </button>
        ) : after && (nextOff === true || (nextOff === false && !afterIsOpen)) ? (
          // A link cannot be switched off, so the "Next" that is off is a button.
          <button type="button" disabled className={`px-4 py-2 ${BUTTON_CLASSES}`}>
            Next<span aria-hidden="true"> →</span>
          </button>
        ) : after && afterIsOpen ? (
          <Link href={stepPath(job.id, after.key)} className={`px-4 py-2 ${LINK_BUTTON_CLASSES}`}>
            Next<span aria-hidden="true"> →</span>
          </Link>
        ) : null}
      </div>
    </div>
  );
}
