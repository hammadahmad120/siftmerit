/** The colours of a state label. The meaning of each is in `globals.css`. */
const LABEL_TONES = {
  green: "border-green-600/30 bg-green-50 text-green-800",
  amber: "border-amber-600/30 bg-amber-50 text-amber-800",
  red: "border-red-600/30 bg-red-50 text-red-700",
  // Nothing is known yet, or nothing is wrong or right: the page's own navy.
  plain: "border-brand-navy/30 bg-white text-brand-light-navy",
} as const;

const DOT_TONES = {
  green: "bg-green-600",
  amber: "bg-amber-500",
  red: "bg-red-600",
  plain: "bg-brand-light-navy/50",
} as const;

export type StateTone = keyof typeof LABEL_TONES;

/**
 * The small label that says how something stands, with a dot of the same
 * colour: a mailbox ("Connected"), a mail search ("Searched"). The colour
 * never stands alone: the words say the same.
 */
export function StateLabel({ tone, children }: { tone: StateTone; children: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${LABEL_TONES[tone]}`}
    >
      <span aria-hidden="true" className={`size-1.5 rounded-full ${DOT_TONES[tone]}`} />
      {children}
    </span>
  );
}
