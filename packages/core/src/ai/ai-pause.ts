// The pause of the AI calls.
//
// Every company's AI calls go out under one key, so the AI service counts
// them together. When it answers one call with "slow down", every other call
// of the next seconds would get the same answer, and a refused call can
// still count against the limit of the minute. So the first "slow down"
// starts a pause for all of them: a note in Redis that says "no AI call for
// this long". The wrapper (`call.ts`) reads the note before every call and
// writes it when a call is told to slow down.
//
// The note is one key that Redis deletes by itself when the pause is over,
// so nothing has to end a pause. It is in Redis and not in the program's
// memory, because every worker program must see the same pause. It holds a
// time and nothing else.

import { Redis } from "ioredis";

/** The one key of the pause. */
const KEY = "siftmerit:ai-pause";

/** The shortest and the longest pause, whatever the AI service names. */
const PAUSE_MIN_MS = 1_000;
const PAUSE_MAX_MS = 2 * 60 * 1000;

/** The pause when the AI service names no wait: its limits count per minute. */
export const AI_PAUSE_DEFAULT_MS = 60 * 1000;

/**
 * How long to pause after a "slow down", from the headers of that answer.
 * The AI service names the wait in `Retry-After`, in whole seconds. Without
 * a usable number the pause is a full minute.
 */
export function aiPauseMsFrom(headers: Record<string, string> | undefined): number {
  const seconds = Number(headers?.["retry-after"]);
  if (!Number.isFinite(seconds) || seconds <= 0) return AI_PAUSE_DEFAULT_MS;
  return Math.min(Math.max(seconds * 1000, PAUSE_MIN_MS), PAUSE_MAX_MS);
}

/**
 * Builds the keeper of the pause. A program that makes AI calls through the
 * queue builds one at start, hands it to `createAiCaller` and closes it when
 * it stops.
 *
 * `onTrouble` is called for every connection error: pass
 * `createQueueTroubleLogger`. While Redis cannot be reached both functions
 * throw; the wrapper then goes on as if there were no pause.
 */
export function createAiPause(options: { redisUrl: string; onTrouble: (error: Error) => void }) {
  const redis = new Redis(options.redisUrl, {
    // A command is not held back while Redis is away: the caller hears at once.
    enableOfflineQueue: false,
    // Never give up connecting. Without this the library stops after 20 tries.
    maxRetriesPerRequest: null,
  });
  // Without a listener, an error event would stop the whole program.
  redis.on("error", options.onTrouble);

  /** How long the pause still lasts, in milliseconds. 0 when there is none. */
  async function leftMs(): Promise<number> {
    // The key's own time to live is the rest of the pause. Redis answers a
    // number below zero when the key is gone.
    return Math.max(await redis.pttl(KEY), 0);
  }

  return {
    leftMs,

    /**
     * Starts a pause of `waitMs`. A pause that is on and lasts longer stays
     * as it is: several calls are often refused in the same moment, and the
     * longest wait named is the safe one.
     */
    async start(waitMs: number): Promise<void> {
      if ((await leftMs()) >= waitMs) return;
      await redis.set(KEY, "1", "PX", Math.ceil(waitMs));
    },

    /** Ends the connection. Answers when Redis has taken the last command. */
    async close(): Promise<void> {
      await redis.quit().catch(() => redis.disconnect());
    },
  };
}

export type AiPause = ReturnType<typeof createAiPause>;
