// Encrypts a secret before it is saved in the database, and decrypts it when
// it is needed. Copied from InstantBot's `credentials-crypto.ts`. Two things
// changed: the names, and the tie to an owner (see `owner` below).
//
// Why: the database holds each company's mailbox secret, the long-lived key
// to its mail. Encrypted, a copy of the database is useless without a second
// thing, the key, which is a setting of our servers and never in the database.
//
// The method is AES-256-GCM. Besides hiding the text it seals it: a text that
// was changed, or is opened with another key or for another owner, does not
// decrypt at all.
//
// The key: 32 random bytes, written in base64. Make one with
//   openssl rand -base64 32
//
// The stored text: v1:{iv}:{seal}:{encrypted text}, each part in base64.
// `iv` is a random value made fresh for every encryption, so the same secret
// encrypted twice gives two different texts.

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const VERSION = "v1";
const IV_BYTES = 12;
const KEY_BYTES = 32;

/** Whether the text is a usable key: 32 bytes in base64. For the settings check. */
export function isSecretKey(keyBase64: string): boolean {
  return Buffer.from(keyBase64, "base64").length === KEY_BYTES;
}

function parseKey(keyBase64: string): Buffer {
  const key = Buffer.from(keyBase64, "base64");
  if (key.length !== KEY_BYTES) {
    throw new Error("The encryption key must be 32 bytes, base64-encoded (openssl rand -base64 32)");
  }
  return key;
}

/**
 * The stored text could not be decrypted: it was changed, the key is not the
 * one it was encrypted with, or it belongs to another owner. The message
 * holds none of the three.
 */
export class SecretUnreadableError extends Error {
  constructor(options?: { cause?: unknown }) {
    super("A stored secret could not be decrypted", options);
    this.name = "SecretUnreadableError";
  }
}

/**
 * Encrypts one secret.
 *
 * `owner` ties the result to whoever the secret belongs to, for a mailbox
 * secret the company's ID. It is not stored in the text: it must be given
 * again to decrypt. So a secret that ends up in another company's row, by a
 * bug or a hand edit, cannot be opened there.
 */
export function encryptSecret(plaintext: string, keyBase64: string, owner: string): string {
  const key = parseKey(keyBase64);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(owner, "utf8"));
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const seal = cipher.getAuthTag();
  return [VERSION, iv.toString("base64"), seal.toString("base64"), encrypted.toString("base64")].join(":");
}

/** Decrypts one secret, for the owner it was encrypted for. Throws a `SecretUnreadableError` otherwise. */
export function decryptSecret(stored: string, keyBase64: string, owner: string): string {
  const key = parseKey(keyBase64);
  const parts = stored.split(":");
  if (parts.length !== 4 || parts[0] !== VERSION) throw new SecretUnreadableError();

  const [, ivB64, sealB64, dataB64] = parts;
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivB64, "base64"));
    decipher.setAAD(Buffer.from(owner, "utf8"));
    decipher.setAuthTag(Buffer.from(sealB64, "base64"));
    const decrypted = Buffer.concat([decipher.update(Buffer.from(dataB64, "base64")), decipher.final()]);
    return decrypted.toString("utf8");
  } catch (error) {
    throw new SecretUnreadableError({ cause: error });
  }
}
