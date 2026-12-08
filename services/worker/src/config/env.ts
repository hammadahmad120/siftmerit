import {
  aiEnvShape,
  databaseEnvShape,
  loadSettings,
  mailboxEnvShape,
  sharedEnvSchema,
} from "@siftmerit/core";
import { z } from "zod";

// The shared settings (NODE_ENV, LOG_LEVEL, REDIS_URL) come from core. The
// worker adds three groups, and does not start without any of them:
//
// - the two database settings: it updates the status of every run in
//   Postgres;
// - the AI settings: it makes the AI calls, the first being the requirements
//   draft. Of these only `OPENAI_API_KEY` has no default;
// - the mailbox settings: it reads the companies' mailboxes through mailsift,
//   the first reader being the search that lists a job's emails. They are
//   the same five the API has, and only mailsift's address has a default.
//
// A setting is added here by the task that first uses it.
const envSchema = sharedEnvSchema.extend({
  ...databaseEnvShape,
  ...aiEnvShape,
  ...mailboxEnvShape,
});

export type Env = z.infer<typeof envSchema>;

/** Reads and checks the settings. Throws an error that names each bad setting. */
export function loadEnv(): Env {
  return loadSettings("Worker", envSchema);
}
