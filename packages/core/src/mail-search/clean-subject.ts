// The cleaned subject of a listed email.
//
// The Applications page folds a job's emails by subject: twenty emails that
// all say "Application for AI Engineer" show as one line with a count. Two
// emails are one line when their cleaned subjects are the same, and this
// file is the one place that says what "cleaned" means. The mail search
// saves the result beside each email, and the database counts by it.
//
// The rule looks at one email alone, its subject and its sender, never at
// the other emails. So an email's line never changes when new mail arrives.
//
// When this rule changes, every stored row must be cleaned again once: the
// rows keep what the rule gave on the day they were saved.

/** "Re:", "Fwd:" or "Fw:" at the front of a subject, in any capitals. */
const FRONT_MARK = /^\s*(?:re|fwd|fw)\s*:\s*/i;

/** A word: letters and digits in a row, in any script. */
const WORD = /[\p{L}\p{N}]+/gu;

const HAS_LETTER = /\p{L}/u;

/**
 * The marks a subject is split at for the name cut: "-" and ":", and the two
 * long dashes a phone often writes in place of " - ".
 */
const SPLIT_MARKS = ["-", ":", "–", "—"];

/** Split marks and spaces left hanging at the end after a cut. */
const HANGING_END = /[\s\-:–—]+$/u;

/**
 * The most words the last part of a subject may have to be cut as a name. A
 * longer part that happens to hold one word of the sender's name is a
 * sentence, not a name.
 */
export const NAME_PART_MAX_WORDS = 4;

/**
 * A word of the sender's name counts from this many characters. A single
 * letter, such as the "S" in "Farhan S.", is an initial and not a word.
 */
const NAME_WORD_MIN_LENGTH = 2;

/** The words of a text, in small letters. */
function wordsOf(text: string): string[] {
  return text.toLowerCase().match(WORD) ?? [];
}

/**
 * The name in a sender as the mailbox gives it, or null when it has none.
 *
 *   Farhan Sheikh <farhan@example.com>    -> Farhan Sheikh
 *   "Sheikh, Farhan" <farhan@example.com> -> Sheikh, Farhan
 *   farhan@example.com                    -> null
 *
 * A "name" that is itself an address is no name: its words would be the
 * parts of the address.
 */
export function senderName(sender: string): string | null {
  const open = sender.lastIndexOf("<");
  if (open <= 0) return null;

  const name = sender
    .slice(0, open)
    .trim()
    .replace(/^["']+|["']+$/g, "")
    .trim();
  if (name === "" || name.includes("@")) return null;
  return name;
}

/**
 * The address in a sender as the mailbox gives it, or null when it holds
 * none.
 *
 *   Farhan Sheikh <farhan@example.com> -> farhan@example.com
 *   farhan@example.com                 -> farhan@example.com
 */
export function senderAddress(sender: string): string | null {
  const open = sender.lastIndexOf("<");
  const close = sender.lastIndexOf(">");
  const address = (open >= 0 && close > open ? sender.slice(open + 1, close) : sender).trim();
  return address.includes("@") && !/\s/.test(address) ? address : null;
}

/**
 * The name cut. Many applicants add their own name to the subject:
 * "Application for AI Engineer - Farhan Sheikh". Without this step each of
 * them would be a line of their own.
 *
 * Only the part after the last "-" or ":" is looked at. It is cut when it
 * has `NAME_PART_MAX_WORDS` words or fewer and one of them is a whole word
 * of the sender's name. One word is enough: the sender "Hammad Shahid" and
 * the part "Muhammad Hammad Ahmad" match on "Hammad".
 *
 * Whole words only. With letters, "Ali" would match inside "Specialist",
 * and "job" would match the sender "Hireline Jobs Billing".
 *
 * What it does not do, on purpose or by its limits:
 * - The sender is someone else (an agency, a friend's address, a job
 *   portal): nothing matches, nothing is cut.
 * - The name stands in front, in brackets, or with no "-" or ":" before it:
 *   not cut.
 * - The name itself holds a dash ("Ahmed Al-Mansoori"): the split falls
 *   inside the name, so only "Mansoori" is cut and "ahmed al" stays.
 * - A split inside a word ("Full-Stack Developer") does no harm: "stack
 *   developer" matches no name, so nothing is cut.
 *
 * `text` is a subject after the first cleaning steps, in small letters.
 */
function cutNamePart(text: string, sender: string): string {
  const name = senderName(sender);
  if (name === null) return text;

  const nameWords = new Set(
    wordsOf(name).filter((word) => word.length >= NAME_WORD_MIN_LENGTH && HAS_LETTER.test(word)),
  );
  if (nameWords.size === 0) return text;

  const at = Math.max(...SPLIT_MARKS.map((mark) => text.lastIndexOf(mark)));
  if (at < 0) return text;

  const partWords = wordsOf(text.slice(at + 1));
  if (partWords.length === 0 || partWords.length > NAME_PART_MAX_WORDS) return text;
  if (!partWords.some((word) => nameWords.has(word))) return text;

  const rest = text.slice(0, at).replace(HANGING_END, "");
  // A subject that is nothing but the name keeps it: an empty cleaned
  // subject would fold it with every email that has no subject.
  return rest === "" ? text : rest;
}

/**
 * The cleaned subject of one email. Emails of a job with the same cleaned
 * subject are shown as one line.
 *
 * 1. "Re:", "Fwd:" and "Fw:" at the front are cut, also when they stand
 *    there more than once.
 * 2. Capital letters do not count, several spaces count as one, and spaces
 *    at the ends are cut.
 * 3. The name cut: see `cutNamePart`.
 *
 * `sender` is the sender as the mailbox gives it, for example
 * `Ali Khan <ali@example.com>`. The result is never longer than `subject`.
 */
export function cleanSubject(subject: string, sender: string): string {
  let text = subject;
  for (;;) {
    const cut = text.replace(FRONT_MARK, "");
    if (cut === text) break;
    text = cut;
  }

  text = text.toLowerCase().replace(/\s+/g, " ").trim();

  return cutNamePart(text, sender);
}
