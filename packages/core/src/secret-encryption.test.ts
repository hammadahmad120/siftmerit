// Run from the repo root: npm test
//
// The first two tests came with the code from InstantBot. The others cover
// what was added here: the tie to an owner.

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { decryptSecret, encryptSecret, isSecretKey, SecretUnreadableError } from "./secret-encryption.js";

const key = randomBytes(32).toString("base64");
const ACME = "11111111-1111-1111-1111-111111111111";
const BETA = "22222222-2222-2222-2222-222222222222";

test("a secret comes back as it went in", () => {
  const plaintext = JSON.stringify({ accessToken: "secret-token", appSecret: "app-secret" });
  const stored = encryptSecret(plaintext, key, ACME);
  assert.notEqual(stored, plaintext);
  assert.equal(decryptSecret(stored, key, ACME), plaintext);
});

test("another key does not open it", () => {
  const stored = encryptSecret("secret", key, ACME);
  const wrongKey = randomBytes(32).toString("base64");
  assert.throws(() => decryptSecret(stored, wrongKey, ACME), SecretUnreadableError);
});

test("another company does not open it", () => {
  const stored = encryptSecret("secret", key, ACME);
  assert.throws(() => decryptSecret(stored, key, BETA), SecretUnreadableError);
});

test("a changed text does not open", () => {
  const parts = encryptSecret("secret", key, ACME).split(":");
  parts[3] = Buffer.from("something else").toString("base64");
  assert.throws(() => decryptSecret(parts.join(":"), key, ACME), SecretUnreadableError);
  assert.throws(() => decryptSecret("not the stored form", key, ACME), SecretUnreadableError);
});

test("the same secret encrypted twice gives two texts, and neither shows it", () => {
  const first = encryptSecret("1//the-mailbox-secret", key, ACME);
  const second = encryptSecret("1//the-mailbox-secret", key, ACME);
  assert.notEqual(first, second);
  assert.ok(first.startsWith("v1:"));
  assert.ok(!first.includes("the-mailbox-secret"));
});

test("a key must be 32 bytes", () => {
  assert.equal(isSecretKey(key), true);
  assert.equal(isSecretKey(randomBytes(16).toString("base64")), false);
  assert.equal(isSecretKey(""), false);
  assert.throws(() => encryptSecret("secret", "too-short", ACME));
});
