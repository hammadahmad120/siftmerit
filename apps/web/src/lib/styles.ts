// Looks that more than one screen uses, written once so they cannot drift
// apart. Each is a list of Tailwind classes to put in a `className`.

/**
 * The look of a form field: white, with a thin navy border. A field in use
 * gets a navy outline.
 */
export const FIELD_CLASSES =
  "mt-1 w-full rounded-lg border border-brand-navy/30 bg-white px-3 py-2 font-normal text-brand-navy focus:outline-2 focus:outline-brand-navy";

/**
 * The look of every button: navy with a cream label.
 *
 * - Under the mouse the navy turns a little lighter. A button that is switched
 *   off does not react.
 * - A button reached with the Tab key gets a navy ring around it, so a person
 *   who uses the keyboard can see where they are. A mouse click does not show it.
 *
 * The size is left out on purpose: each button adds its own padding and width.
 */
export const BUTTON_CLASSES =
  "rounded-lg bg-brand-navy text-sm font-medium text-brand-cream enabled:hover:bg-brand-light-navy focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-navy disabled:opacity-60";

/**
 * The look of a quiet button or link: an outline and no fill. For a second
 * action that stands beside the main one, such as "Back" or "Search again".
 */
export const QUIET_BUTTON_CLASSES =
  "inline-block rounded-lg border border-brand-navy/30 px-4 py-2 text-sm font-medium hover:border-brand-navy focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-navy disabled:opacity-60";

/**
 * The look of a button that removes something or cuts something off, such as
 * "Disconnect": red, as people know it from other products. Two forms.
 *
 * - The outlined one stands on a page, beside other things: quiet until the
 *   mouse is over it.
 * - The filled one is the "yes" of a popup that has already asked "are you
 *   sure?".
 */
export const DANGER_OUTLINE_BUTTON_CLASSES =
  "rounded-lg border border-red-300 bg-white text-sm font-medium text-red-700 enabled:hover:border-red-700 enabled:hover:bg-red-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700 disabled:opacity-60";

export const DANGER_BUTTON_CLASSES =
  "rounded-lg bg-red-700 text-sm font-medium text-white enabled:hover:bg-red-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700 disabled:opacity-60";

/**
 * The same look for a link that takes the user to another page, such as "New
 * job". The lighter navy under the mouse is written out here, because
 * `enabled:` above only matches a real button, never a link.
 */
export const LINK_BUTTON_CLASSES = `inline-block hover:bg-brand-light-navy ${BUTTON_CLASSES}`;
