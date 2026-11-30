// The settings for reading a mailbox. A part of the product adds them to its
// own settings when it first reads mail:
//
//   sharedEnvSchema.extend({ ...databaseEnvShape, ...mailboxEnvShape })
//
// Until then that part starts without any Google or mailsift setting.

import { z } from "zod";
import { isSecretKey } from "../secret-encryption.js";

/** Where Google swaps a one-time code or a mailbox secret for a pass. */
export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";

/** A setting that must be present and not empty. `help` says where to get it. */
function required(help: string) {
  return z.string({ error: `is missing. ${help}` }).min(1, `is empty. ${help}`);
}

export const mailboxEnvShape = {
  // The app's own name and password at Google. They identify Siftmerit, not
  // any mailbox. The secret is a secret: with a mailbox secret it makes passes.
  GOOGLE_CLIENT_ID: required("Copy client_id from the JSON file Google gave you."),
  GOOGLE_CLIENT_SECRET: required("Copy client_secret from the JSON file Google gave you."),
  // mailsift listens on 127.0.0.1 only, so the default does not say "localhost".
  MAILSIFT_URL: z.url().default("http://127.0.0.1:3000/mcp"),
  // Proves to mailsift that we may use it. A secret.
  MAILSIFT_SERVER_KEY: required("Copy one key from MCP_SERVER_KEYS in mailsift's .env file."),
  // The key the mailbox secrets are encrypted with before they are saved in
  // the database (secret-encryption.ts). A secret, and the one thing that
  // must never be in the database. If it is lost, every company connects its
  // mailbox once more; nothing else is lost.
  MAILBOX_SECRET_KEY: required("Make one with: openssl rand -base64 32").refine(isSecretKey, {
    error: "must be 32 bytes in base64. Make one with: openssl rand -base64 32",
  }),
};

export type MailboxEnv = {
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  MAILSIFT_URL: string;
  MAILSIFT_SERVER_KEY: string;
  MAILBOX_SECRET_KEY: string;
};
