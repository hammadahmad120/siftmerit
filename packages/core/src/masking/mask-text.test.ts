// Run from the repo root: npm test
//
// Masking decides what an AI model sees of a CV. A mistake gives no sign:
// a phone number let through, or a job's dates hidden so that the model can
// no longer count years of experience. So every rule has a case below, and
// above all the dates that must stay. Every name, address and number is
// made up.

import assert from "node:assert/strict";
import { test } from "node:test";
import { maskText } from "./mask-text.js";

/** The masked form of a text. */
const masked = (text: string): string => maskText(text).text;

/** Asserts that masking leaves the text exactly as it is. */
function stays(text: string): void {
  assert.equal(maskText(text).text, text);
}

// Email addresses

test("an email address is hidden and given back in small letters", () => {
  const result = maskText("Email: Ali.Khan@Example.com");
  assert.equal(result.text, "Email: [EMAIL]");
  assert.deepEqual(result.emails, ["ali.khan@example.com"]);
});

test("two addresses in one line are both hidden", () => {
  const result = maskText("ali@example.com | sara_k+jobs@mail.example.org");
  assert.equal(result.text, "[EMAIL] | [EMAIL]");
  assert.deepEqual(result.emails, ["ali@example.com", "sara_k+jobs@mail.example.org"]);
});

test("the same address twice is hidden twice and given back once", () => {
  const result = maskText("ali@example.com\nContact: ALI@example.com");
  assert.equal(result.text, "[EMAIL]\nContact: [EMAIL]");
  assert.deepEqual(result.emails, ["ali@example.com"]);
});

test("the dot that ends a sentence is not part of the address", () => {
  assert.equal(masked("Write to ali@example.com."), "Write to [EMAIL].");
});

test('an "@" that is no address stays', () => {
  stays("GitHub: @alikhan");
  stays("Python developer @ Acme Corp");
  stays("Built with react@18 and vue@3");
  stays("Pinned to lodash@4.17.21");
});

test("digits inside an address are not hidden a second time", () => {
  assert.equal(masked("ali1234567890@example.com"), "[EMAIL]");
});

// Phone numbers

test("the phone shapes of the saved CVs are hidden", () => {
  assert.equal(masked("+92 300 0000201"), "[NUMBER]");
  assert.equal(masked("+92 300 000 0201"), "[NUMBER]");
  assert.equal(masked("+92-300-0000201"), "[NUMBER]");
  assert.equal(masked("+971 50 000 0201"), "[NUMBER]");
  assert.equal(masked("0300 000 0201"), "[NUMBER]");
  assert.equal(masked("415-555-0142"), "[NUMBER]");
});

test("brackets, dots, a slash and no signs at all are phone shapes too", () => {
  assert.equal(masked("+92 (300) 0000201"), "[NUMBER]");
  assert.equal(masked("300.555.0142"), "[NUMBER]");
  assert.equal(masked("0171/5550142"), "[NUMBER]");
  assert.equal(masked("03000000201"), "[NUMBER]");
  assert.equal(masked("0300 - 0000201"), "[NUMBER]");
});

test("a bracket in front of a number stays outside", () => {
  assert.equal(masked("Call me (0300 0000201) any time"), "Call me ([NUMBER]) any time");
  assert.equal(masked("(415) 555-0142"), "([NUMBER]");
});

test("the words around a number stay", () => {
  const result = maskText("Phone: +92 300 0000201 | Lahore, Pakistan");
  assert.equal(result.text, "Phone: [NUMBER] | Lahore, Pakistan");
  assert.deepEqual(result.phones, ["+92 300 0000201"]);
});

test("a number of fewer than nine digits stays, whatever stands in front", () => {
  // A range of years has eight digits, so eight is never hidden.
  stays("Tel: 555 0142");
  stays("Ticket 555 0142 was closed");
  stays("Served 12000000 users");
});

test("small numbers stay", () => {
  stays("5 years of Python, a team of 12, 99.9% uptime");
  stays("Cut the cost by 1,250,000 USD in 18 months");
  stays("Python 3.11, Node 20.10.1");
});

// ID numbers

test("an ID number is hidden, with its word left in front", () => {
  assert.equal(masked("CNIC: 35202-0000000-1"), "CNIC: [NUMBER]");
  assert.equal(masked("Emirates ID 784-1990-0000000-1"), "Emirates ID [NUMBER]");
  assert.equal(masked("Aadhaar: 2000 0000 0001"), "Aadhaar: [NUMBER]");
  assert.equal(masked("SSN 000-00-0001"), "SSN [NUMBER]");
});

test("an ID number with no word in front is hidden too", () => {
  assert.equal(masked("35202-0000000-1"), "[NUMBER]");
});

test("an ID number that starts with no plus and no zero is not given back as a phone", () => {
  assert.deepEqual(maskText("CNIC: 35202-0000000-1").phones, []);
  assert.deepEqual(maskText("Emirates ID 784-1990-0000000-1").phones, []);
  assert.deepEqual(maskText("Aadhaar: 2000 0000 0001").phones, []);
});

// Passport numbers

test("a passport number is hidden by its word", () => {
  assert.equal(masked("Passport No: AB0000001"), "Passport No: [NUMBER]");
  assert.equal(masked("Passport Number AB0000001"), "Passport Number [NUMBER]");
  assert.equal(masked("passport: ab0000001"), "passport: [NUMBER]");
  assert.equal(masked("Passport # 000000001"), "Passport # [NUMBER]");
  assert.deepEqual(maskText("Passport No: 000000001").phones, []);
});

test('the word "passport" with no number behind it changes nothing', () => {
  stays("Passport holder, free to travel");
  stays("Passport valid until 2031");
});

// Dates: never hidden

test("a range of months and years stays", () => {
  // The two shapes found in the saved CVs. Each holds 12 digits.
  stays("AI Engineer, Acme Corp, 03/2021 - 08/2023");
  stays("AI Engineer, Acme Corp, 03/2021 – 08/2023");
  stays("03/2021-08/2023");
  stays("03.2021 - 08.2023");
  stays("03-2021 to 08-2023");
});

test("a range of years stays", () => {
  stays("2019 - 2023");
  stays("2019 – 2023");
  stays("2019-2023");
  stays("2019-2021 2021-2023");
  stays("2015 2017 2019 2021 2023");
});

test("a range of full dates stays, with long and with short years", () => {
  stays("12.03.2019-15.08.2023");
  stays("12.03.2019 - 15.08.2023");
  stays("12/03/2019 - 15/08/2023");
  stays("03/15/2019 - 08/31/2023");
  stays("01.03.19-01.08.23");
  stays("1-3-2019 - 15-8-2023");
});

test("a range that starts with the year stays", () => {
  stays("2021-03 - 2023-08");
  stays("2021-03-15 - 2023-08-01");
  stays("2021/03 2023/08");
  stays("Sessions 2019/20 2020/21 2021/22");
});

test("a date with words or a line break between it and a phone number stays", () => {
  assert.equal(masked("2019 - 2023, 0300 0000201"), "2019 - 2023, [NUMBER]");
  assert.equal(masked("03/2021 - 08/2023 | +92 300 0000201"), "03/2021 - 08/2023 | [NUMBER]");
});

test("a year with only a space between it and a phone number is hidden with it", () => {
  // The known cost of keeping the rule simple. Not seen in a real CV so far.
  assert.equal(masked("2019 0300 0000201"), "[NUMBER]");
});

test("a number that only holds a piece of a date is still hidden", () => {
  assert.equal(masked("0300-12-2015-77"), "[NUMBER]");
  assert.equal(masked("+92 300 2019 2021"), "[NUMBER]");
  assert.equal(masked("784-1990-0000000-1"), "[NUMBER]");
});

test("a phone number in pairs of digits is not taken for dates", () => {
  assert.equal(masked("06 12 34 56 78"), "[NUMBER]");
  assert.equal(masked("06.12.34.56.78"), "[NUMBER]");
});

// The phone for a candidate's card

test("a hidden number that starts with a plus or a zero is given back as a phone", () => {
  assert.deepEqual(maskText("+92 300 0000201").phones, ["+92 300 0000201"]);
  assert.deepEqual(maskText("0300 0000201").phones, ["0300 0000201"]);
});

test("a hidden number with another start is given back nowhere", () => {
  const result = maskText("Cell # 415-555-0142");
  assert.equal(result.text, "Cell # [NUMBER]");
  assert.deepEqual(result.phones, []);
});

test("the same phone twice is given back once", () => {
  const result = maskText("+92 300 0000201\nMobile: +92 300 0000201");
  assert.equal(result.text, "[NUMBER]\nMobile: [NUMBER]");
  assert.deepEqual(result.phones, ["+92 300 0000201"]);
});

// The text as a whole

test("a number never runs over a line break", () => {
  stays("Projects: 2019\n2023 0300\n12345");
  assert.equal(masked("0300 0000201\n2019 - 2023"), "[NUMBER]\n2019 - 2023");
});

test("a whole CV header and a job are masked as one text", () => {
  const cv = [
    "Bilal Ahmed",
    "AI Engineer | Lahore, Pakistan",
    "bilal.ahmed@example.com | +92 300 0000201 | linkedin.com/in/bilal-ahmed-ai",
    "CNIC: 35202-0000000-1",
    "",
    "Experience",
    "Senior AI Engineer, Acme Corp, 03/2021 - 08/2023",
    "Built a retrieval system for 2,000,000 documents with Python 3.11.",
  ].join("\n");

  const result = maskText(cv);
  assert.equal(
    result.text,
    [
      "Bilal Ahmed",
      "AI Engineer | Lahore, Pakistan",
      "[EMAIL] | [NUMBER] | linkedin.com/in/bilal-ahmed-ai",
      "CNIC: [NUMBER]",
      "",
      "Experience",
      "Senior AI Engineer, Acme Corp, 03/2021 - 08/2023",
      "Built a retrieval system for 2,000,000 documents with Python 3.11.",
    ].join("\n"),
  );
  assert.deepEqual(result.emails, ["bilal.ahmed@example.com"]);
  assert.deepEqual(result.phones, ["+92 300 0000201"]);
});

test("a text with nothing to hide comes back unchanged", () => {
  stays("");
  stays("Sara Khan\nUI/UX Designer\nFigma, user research, design systems");
});

test("masking a masked text changes nothing more", () => {
  const once = maskText("ali@example.com, +92 300 0000201, Passport No: AB0000001, 03/2021 - 08/2023");
  assert.equal(maskText(once.text).text, once.text);
});

test("a text made to slow the search down is still done at once", () => {
  const started = Date.now();
  maskText("a".repeat(100_000));
  maskText("2019-12-".repeat(12_000) + "99999");
  maskText("2019-12-2019-12-2019-12-2019-12-2019-12-2019-12-2019-12-2019-12-2019-12-9999\n".repeat(1_000));
  maskText("a.b@c.".repeat(15_000));
  assert.ok(Date.now() - started < 2_000);
});
