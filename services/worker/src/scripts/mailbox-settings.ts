import { GOOGLE_TOKEN_URL, loadSettings, mailboxEnvShape, sharedEnvSchema } from "@siftmerit/core";
import { z } from "zod";

// Settings for the three mailbox scripts in this folder. They are kept apart
// from the worker's own settings (config/env.ts), so `npm run dev:worker`
// still starts without any Google or mailsift setting.
//
// The Google and mailsift settings themselves are written once, in core
// (`mailboxEnvShape`), because the product's mailsift client needs the same.

/** Where Google swaps a one-time code or a mailbox secret for a pass. */
export { GOOGLE_TOKEN_URL };

/** A setting that must be present and not empty. `help` says where to get it. */
function required(help: string) {
  return z.string({ error: `is missing. ${help}` }).min(1, `is empty. ${help}`);
}

// The connect script talks to Google only, so it does not ask for mailsift's settings.
const connectSchema = sharedEnvSchema.extend({
  GOOGLE_CLIENT_ID: mailboxEnvShape.GOOGLE_CLIENT_ID,
  GOOGLE_CLIENT_SECRET: mailboxEnvShape.GOOGLE_CLIENT_SECRET,
});

const checkSchema = sharedEnvSchema.extend({
  ...mailboxEnvShape,
  // The test mailbox's long-lived secret (refresh token). Development only:
  // the product keeps each company's secret encrypted in the database.
  DEV_MAILBOX_REFRESH_TOKEN: required("Run `npm run mailbox:connect` to get it."),
});

// For `npm run test-set:send`. It needs no Google project and no mailsift: it
// signs in to Gmail's sending service as an ordinary person would.
const sendSchema = sharedEnvSchema.extend({
  // The Gmail account the test emails are sent from.
  TEST_SET_SENDER_EMAIL: z.email({ error: "must be the Gmail address the test emails are sent from." }),
  // An "app password" of that account: 16 letters from
  // myaccount.google.com/apppasswords. Google shows it in four groups; the
  // spaces between them are removed here.
  TEST_SET_SENDER_APP_PASSWORD: required("Create one at myaccount.google.com/apppasswords.").transform((value) =>
    value.replace(/\s+/g, ""),
  ),
  // The test mailbox: the address the test emails are sent to.
  TEST_SET_MAILBOX_EMAIL: z.email({ error: "must be the address of the test mailbox." }),
});

export type ConnectSettings = z.infer<typeof connectSchema>;
export type CheckSettings = z.infer<typeof checkSchema>;
export type SendSettings = z.infer<typeof sendSchema>;

/** Settings for `npm run mailbox:connect`. Throws an error that names each bad setting. */
export function loadConnectSettings(): ConnectSettings {
  return loadSettings("mailbox:connect", connectSchema);
}

/** Settings for `npm run mailbox:check`. Throws an error that names each bad setting. */
export function loadCheckSettings(): CheckSettings {
  return loadSettings("mailbox:check", checkSchema);
}

/** Settings for `npm run test-set:send -- --send`. Throws an error that names each bad setting. */
export function loadSendSettings(): SendSettings {
  return loadSettings("test-set:send", sendSchema);
}
