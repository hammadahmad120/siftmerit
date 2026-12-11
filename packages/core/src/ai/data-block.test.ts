// Run from the repo root: npm test
//
// Every text for an AI model passes through `buildDataBlocks`. This checks
// the one thing that must never fail without a sign: a text that asks for
// masking leaves with its contact details hidden. The details are made up.

import assert from "node:assert/strict";
import { test } from "node:test";
import { buildDataBlocks } from "./data-block.js";

const CV = "Bilal Ahmed\nbilal.ahmed@example.com | +92 300 0000201\nAcme Corp, 03/2021 - 08/2023";

test("a text that asks for masking is sent masked", () => {
  const blocks = buildDataBlocks([{ label: "cv", text: CV, mask: true }]);

  assert.ok(!blocks.text.includes("bilal.ahmed@example.com"));
  assert.ok(!blocks.text.includes("0000201"));
  assert.ok(blocks.text.includes("[EMAIL] | [NUMBER]"));
  // The name and the dates of the job stay.
  assert.ok(blocks.text.includes("Bilal Ahmed"));
  assert.ok(blocks.text.includes("03/2021 - 08/2023"));
});

test("a text that does not ask for masking is sent as it is", () => {
  const advert = "Send your CV to jobs@example.com or call 0300 0000201.";
  const blocks = buildDataBlocks([{ label: "job_description", text: advert, mask: false }]);

  assert.ok(blocks.text.includes(advert));
  assert.deepEqual(blocks.sent, [advert]);
});

test("the texts as sent are given back in the order they came in", () => {
  const blocks = buildDataBlocks([
    { label: "job_title", text: "AI Engineer", mask: false },
    { label: "cv", text: CV, mask: true },
  ]);

  assert.equal(blocks.sent.length, 2);
  assert.equal(blocks.sent[0], "AI Engineer");
  assert.equal(
    blocks.sent[1],
    "Bilal Ahmed\n[EMAIL] | [NUMBER]\nAcme Corp, 03/2021 - 08/2023",
  );
});
