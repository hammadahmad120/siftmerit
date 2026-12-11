// Masking: hiding contact details in a CV's text before an AI model reads it.
//
// Three things are hidden, by code and with no AI:
//
//   an email address          ali.khan@example.com     ->  [EMAIL]
//   a phone or an ID number   +92 300 0000201          ->  [NUMBER]
//   a passport number         Passport No: AB1234567   ->  Passport No: [NUMBER]
//
// A phone number and an ID number get the same word. Code cannot know what a
// long number means, and the model has no use for either.
//
// Everything else stays: names, links, addresses, and above all dates. The
// model counts years of experience from the dates of each job, so a date is
// never hidden.
//
// It is four patterns and a replace, kept simple on purpose. The same text
// always gives the same masked text. Nothing masked is saved: the original
// stays in the database as the one copy, and the masking is done again at
// the moment of each AI call.
//
// The rules were decided on 2026-12-11 (docs/decisions.md, task 28).

/** What stands in the masked text in place of an email address. */
export const MASK_EMAIL = "[EMAIL]";

/** What stands in the masked text in place of a phone, an ID or a passport number. */
export const MASK_NUMBER = "[NUMBER]";

/** A run of digits is hidden from this many digits on. A range of years has eight. */
export const MASK_NUMBER_MIN_DIGITS = 9;

/** No country's phone number has more digits than this. */
const PHONE_MAX_DIGITS = 15;

/** A candidate's passport number has at least this many digits among its letters. */
const PASSPORT_MIN_DIGITS = 4;

/**
 * A run is checked for dates only up to this length. A range of dates is
 * short; a longer run is no such thing, and is hidden.
 */
const DATES_MAX_LENGTH = 80;

/** The result of masking one text. */
export type MaskedText = {
  /** The text with every email address, long number and passport number replaced. */
  text: string;
  /** The email addresses found, in small letters, in the order of the text, each one once. */
  emails: string[];
  /**
   * The hidden numbers that start with "+" or "0", as they were written, in
   * the order of the text, each one once: what a phone number looks like.
   */
  phones: string[];
};

/**
 * An email address: letters or digits, "@", a name, a dot and an ending of
 * letters, with no space. An "@" alone is nothing: "@alikhan", "Python @
 * Acme" and "react@18" do not have this form. Every part has a longest
 * length, as real addresses have.
 */
const EMAIL =
  /[A-Za-z0-9][A-Za-z0-9._%+-]{0,63}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63})*\.[A-Za-z]{2,24}/g;

/**
 * A passport number has letters in it, so the number pattern does not see
 * it. It is found by its word: "Passport", then "No", "Number" or "#" if
 * they are there, then one word of 6 to 12 letters and digits.
 */
const PASSPORT =
  /(\bpassport[^\S\n]*(?:(?:no\.?|number|num\.?|#)[^\S\n]*)?[:#-]?[^\S\n]*)([A-Za-z0-9]{6,12})\b/gi;

/** The signs that may stand between the digits of one number: a space, a bracket, a dot, a slash, a dash. */
const SIGNS = "[ \\u00A0().\\/\\-\\u2010-\\u2015]";

/**
 * A run of digits on one line, with at most three signs between two digits,
 * and a "+" in front if there is one. A line break always ends a run.
 */
const NUMBER = new RegExp(`\\+?\\d(?:${SIGNS}{0,3}\\d)*`, "g");

// The forms a date is written in. A day or a month is 1 to 31, a year is
// 1900 to 2099, and a dot, a slash or a dash joins the parts:
//
//   a day, a month and a year    12.03.2019, 12/03/19
//   a month and a year           03/2021
//   a year, alone or in front    2021, 2021-03, 2021-03-15, 2019/20
const YEAR = "(?:19|20)\\d{2}";
const DAY = "(?:0?[1-9]|[12]\\d|3[01])";
const JOIN = " ?[.\\/\\-\\u2010\\u2011] ?";
const DATE = `(?:${DAY}${JOIN}${DAY}${JOIN}(?:${YEAR}|\\d{2})|${DAY}${JOIN}${YEAR}|${YEAR}(?:${JOIN}\\d{1,2}){0,2})`;

/** A run that is dates from its start to its end: one date, or several with signs between. */
const DATES = new RegExp(`^${DATE}(?:${SIGNS}{1,3}${DATE})*$`);

const countDigits = (text: string): number => text.replace(/\D/g, "").length;

/**
 * Hides the email addresses, the phone and ID numbers and the passport
 * numbers of a text, and gives back the masked text with the addresses and
 * phones it found.
 *
 * It is pure code: no AI, no database, and the same text always gives the
 * same result. Masking a masked text changes nothing more.
 */
export function maskText(original: string): MaskedText {
  const emails = new Set<string>();
  const phones = new Set<string>();

  const text = original
    .replace(EMAIL, (address: string) => {
      emails.add(address.toLowerCase());
      return MASK_EMAIL;
    })
    .replace(PASSPORT, (found: string, word: string, value: string) =>
      countDigits(value) >= PASSPORT_MIN_DIGITS ? word + MASK_NUMBER : found,
    )
    .replace(NUMBER, (run: string) => {
      const digits = countDigits(run);
      if (digits < MASK_NUMBER_MIN_DIGITS) return run;
      // The date guard: a run that is written as dates stays as it is.
      if (run.length <= DATES_MAX_LENGTH && DATES.test(run)) return run;
      if (digits <= PHONE_MAX_DIGITS && /^[+0]/.test(run)) phones.add(run);
      return MASK_NUMBER;
    });

  return { text, emails: [...emails], phones: [...phones] };
}
