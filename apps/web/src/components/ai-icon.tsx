/**
 * The mark of AI at work: a small smiling robot. It stands wherever the
 * product says that the AI did something, does it now, or will do it on a
 * click: "Drafted by AI", "Read by AI".
 *
 * It is our own drawing, a few lines, so it stays clear at the size of a
 * letter. It takes the colour of the text around it, which is the brand
 * purple in every place it is used, and it is hidden from a screen reader:
 * the words beside it say the same.
 *
 * `className` sets the size, as in `size-4`.
 */
export function AiIcon({ className = "size-4" }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`shrink-0 ${className}`}
    >
      {/* The antenna. */}
      <circle cx="12" cy="3" r="1.2" />
      <path d="M12 4.2v2.3" />
      {/* The head, with an ear on each side. */}
      <rect x="4.5" y="6.5" width="15" height="11.5" rx="4" />
      <path d="M2.3 10.8v3M21.7 10.8v3" />
      {/* Two eyes and a smile. */}
      <circle cx="9.3" cy="11.2" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="14.7" cy="11.2" r="0.9" fill="currentColor" stroke="none" />
      <path d="M9.4 14.3q2.6 1.7 5.2 0" />
      {/* The neck. */}
      <path d="M9 21h6" />
    </svg>
  );
}
