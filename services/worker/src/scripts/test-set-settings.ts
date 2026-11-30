import { loadSettings, sharedEnvSchema } from "@siftmerit/core";
import { z } from "zod";

// Settings for `npm run test-set:send`. They are kept apart from the worker's
// own settings (config/env.ts), so `npm run dev:worker` starts without them.
// The script needs no Google project and no mailsift: it signs in to Gmail's
// sending service as an ordinary person would.

/** A setting that must be present and not empty. `help` says where to get it. */
function required(help: string) {
  return z.string({ error: `is missing. ${help}` }).min(1, `is empty. ${help}`);
}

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

export type SendSettings = z.infer<typeof sendSchema>;

/** Settings for `npm run test-set:send -- --send`. Throws an error that names each bad setting. */
export function loadSendSettings(): SendSettings {
  return loadSettings("test-set:send", sendSchema);
}
