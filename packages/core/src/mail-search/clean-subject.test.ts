// Run from the repo root: npm test
//
// The cleaned subject decides which emails of a job are shown as one line.
// A mistake here folds emails wrongly and gives no sign, so every rule and
// every limit of the cleaning has a case below. The names are made up.

import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanSubject, senderAddress, senderName } from "./clean-subject.js";

const BILAL = "Bilal Ahmed <bilal@example.com>";
const FARHAN = "Farhan Sheikh <farhan@example.com>";

test("capital letters and extra spaces do not count", () => {
  assert.equal(cleanSubject("Application for AI Engineer", BILAL), "application for ai engineer");
  assert.equal(
    cleanSubject("  APPLICATION  for AI   Engineer ", BILAL),
    "application for ai engineer",
  );
});

test('"Re:", "Fwd:" and "Fw:" at the front are cut, also when repeated', () => {
  assert.equal(cleanSubject("Re: Application for AI Engineer", BILAL), "application for ai engineer");
  assert.equal(
    cleanSubject("RE: Fwd: FW : Application for AI Engineer", BILAL),
    "application for ai engineer",
  );
});

test('a word that only starts with "Re" stays', () => {
  assert.equal(cleanSubject("Regarding AI Engineer", BILAL), "regarding ai engineer");
  assert.equal(cleanSubject("Resume for AI Engineer", BILAL), "resume for ai engineer");
});

test("the sender's name after the last dash is cut", () => {
  assert.equal(
    cleanSubject("Application for AI Engineer - Farhan Sheikh", FARHAN),
    "application for ai engineer",
  );
});

test("one word of the sender's name is enough", () => {
  // The example the rule was agreed on.
  assert.equal(
    cleanSubject("Senior AI Engineer - Muhammad Hammad Ahmad", "Hammad Shahid <hs@example.com>"),
    "senior ai engineer",
  );
  assert.equal(
    cleanSubject("AI Engineer - Farhan Sheikh", "Farhan S. <farhan@example.com>"),
    "ai engineer",
  );
});

test("a colon splits like a dash", () => {
  assert.equal(
    cleanSubject("Application for AI Engineer: Farhan Sheikh", FARHAN),
    "application for ai engineer",
  );
});

test("a long dash splits like a dash", () => {
  assert.equal(cleanSubject("AI Engineer – Farhan Sheikh", FARHAN), "ai engineer");
  assert.equal(cleanSubject("AI Engineer — Farhan Sheikh", FARHAN), "ai engineer");
});

test("a dash needs no space beside it", () => {
  assert.equal(cleanSubject("AI Engineer-Farhan Sheikh", FARHAN), "ai engineer");
});

test("with several dashes only the last part is looked at", () => {
  assert.equal(
    cleanSubject("Application for AI Engineer - Lahore - Farhan Sheikh", FARHAN),
    "application for ai engineer - lahore",
  );
  // The name is not in the last part, so nothing is cut.
  assert.equal(
    cleanSubject("Application for AI Engineer - Farhan Sheikh - Lahore", FARHAN),
    "application for ai engineer - farhan sheikh - lahore",
  );
});

test("a name in front is not cut", () => {
  assert.equal(
    cleanSubject("Farhan Sheikh - Application for AI Engineer", FARHAN),
    "farhan sheikh - application for ai engineer",
  );
});

test("only whole words match", () => {
  // "ali" stands inside "specialist".
  assert.equal(
    cleanSubject("Vacancy - HR Specialist", "Ali Khan <ali@example.com>"),
    "vacancy - hr specialist",
  );
  // "job" is not "jobs". This invoice is in the test set.
  assert.equal(
    cleanSubject(
      "Invoice 2026-1187: AI Engineer job advert",
      "Hireline Jobs Billing <billing@example.com>",
    ),
    "invoice 2026-1187: ai engineer job advert",
  );
});

test("a last part of four words is cut, one of five is not", () => {
  assert.equal(
    cleanSubject("AI Engineer - Syed Muhammad Farhan Sheikh", FARHAN),
    "ai engineer",
  );
  assert.equal(
    cleanSubject("AI Engineer - CV of Mr Farhan Sheikh", FARHAN),
    "ai engineer - cv of mr farhan sheikh",
  );
});

test("a split inside a word does no harm", () => {
  assert.equal(
    cleanSubject("Application for Full-Stack Developer", FARHAN),
    "application for full-stack developer",
  );
});

test("a name with a dash in it is cut only in half", () => {
  // Known limit: the split falls inside the name.
  assert.equal(
    cleanSubject(
      "Application for AI Engineer - Ahmed Al-Mansoori",
      "Ahmed Al-Mansoori <ahmed@example.com>",
    ),
    "application for ai engineer - ahmed al",
  );
});

test("another sender's name cuts nothing", () => {
  assert.equal(
    cleanSubject("Application for AI Engineer - Farhan Sheikh", "TalentHub Agency <cv@example.com>"),
    "application for ai engineer - farhan sheikh",
  );
});

test("a sender with no name cuts nothing", () => {
  assert.equal(
    cleanSubject("AI Engineer - Farhan Sheikh", "farhan@example.com"),
    "ai engineer - farhan sheikh",
  );
  assert.equal(
    cleanSubject("AI Engineer - Farhan Sheikh", "<farhan@example.com>"),
    "ai engineer - farhan sheikh",
  );
  // A "name" that is the address itself is no name.
  assert.equal(
    cleanSubject("AI Engineer - Farhan Sheikh", "farhan.sheikh@example.com <farhan.sheikh@example.com>"),
    "ai engineer - farhan sheikh",
  );
});

test("an initial is not a word of the name", () => {
  assert.equal(
    cleanSubject("AI Engineer - Grade S", "Farhan S <farhan@example.com>"),
    "ai engineer - grade s",
  );
});

test("a number after a colon is not a name", () => {
  assert.equal(cleanSubject("Interview at 10:30", "Farhan 30 <farhan@example.com>"), "interview at 10:30");
});

test("a cut that would leave nothing is not made", () => {
  assert.equal(cleanSubject("- Farhan Sheikh", FARHAN), "- farhan sheikh");
});

test("a subject with nothing in it stays empty", () => {
  assert.equal(cleanSubject("", BILAL), "");
  assert.equal(cleanSubject("Re:  ", BILAL), "");
});

test("the name is read out of a sender", () => {
  assert.equal(senderName("Farhan Sheikh <farhan@example.com>"), "Farhan Sheikh");
  assert.equal(senderName('"Sheikh, Farhan" <farhan@example.com>'), "Sheikh, Farhan");
  assert.equal(senderName("farhan@example.com"), null);
  assert.equal(senderName("<farhan@example.com>"), null);
  assert.equal(senderName("farhan@example.com <farhan@example.com>"), null);
});

test("the address is read out of a sender", () => {
  assert.equal(senderAddress("Farhan Sheikh <farhan@example.com>"), "farhan@example.com");
  assert.equal(senderAddress("farhan@example.com"), "farhan@example.com");
  assert.equal(senderAddress("<farhan@example.com>"), "farhan@example.com");
  assert.equal(senderAddress("Farhan Sheikh"), null);
  assert.equal(senderAddress(""), null);
});

test("a name in quotes with a comma still matches", () => {
  assert.equal(
    cleanSubject("AI Engineer - Farhan Sheikh", '"Sheikh, Farhan" <farhan@example.com>'),
    "ai engineer",
  );
});
