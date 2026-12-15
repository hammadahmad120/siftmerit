import type { ReactNode } from "react";

/** The colours of a banner: the same reds and ambers as a state label. */
const BANNER_TONES = {
  amber: "border-amber-600/30 bg-amber-50 text-amber-800",
  red: "border-red-600/30 bg-red-50 text-red-700",
} as const;

/**
 * A message across the top of a page for something HR must not miss, such
 * as work that stopped. It stays until it is closed: it never goes away by
 * itself, so somebody who looked elsewhere still finds it. The page that
 * shows it decides when else it is taken away.
 *
 * `role="alert"` makes a screen reader read it when it appears.
 */
export function Banner({
  tone,
  onClose,
  children,
}: {
  tone: keyof typeof BANNER_TONES;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div
      role="alert"
      className={`flex items-start justify-between gap-3 rounded-lg border px-4 py-3 text-sm font-medium ${BANNER_TONES[tone]}`}
    >
      <p>{children}</p>
      <button
        type="button"
        onClick={onClose}
        aria-label="Close this message"
        className="-my-0.5 cursor-pointer rounded px-1.5 text-lg leading-none hover:bg-black/5"
      >
        ×
      </button>
    </div>
  );
}
