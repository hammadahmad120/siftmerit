// The speed guard for a company's mailbox: a counter in Redis that keeps our
// reading of one mailbox under Gmail's limit.
//
// Gmail gives every mailbox an allowance of 6,000 "units" a minute. Every
// question costs units: listing emails 5, reading one email in full 60,
// downloading one file 20. Over the allowance Gmail refuses the call, and
// mailsift reports that refusal with the same word as a pass that is not
// valid, so HR would see a wrong reason. So we count ourselves, and wait
// before we would go over.
//
// The count is kept in Redis, and not in a program's memory, because every
// program that reads mail must see the same number: each worker, and the
// search and the reading inside one worker.
//
// How it counts. Think of a notebook per company, with one line for every
// second in which a mail call was made: "at 10:00:30, 4,800 units". A second
// with no call has no line. Before a mail call, the caller asks for the
// units the call will cost. The guard adds up the lines of the last minute
// and throws older lines away. If the sum and the new call fit under the
// budget, the units are written on the line of this second and the call may
// go. If not, nothing is written and the caller waits.
//
// So whichever 60 seconds are picked, the mailbox never got more than the
// budget in them. A number per clock minute cannot promise that: a burst
// late in one minute and another early in the next fit two budgets into
// less than 60 seconds (tried on 2026-12-10).
//
// The look and the writing are one small script that Redis runs as a whole,
// so two programs asking at the same moment cannot both take the last room.
//
// In Redis the notebook is one hash per company, named by the company's ID.
// It holds seconds and numbers, nothing of a mailbox, and is forgotten two
// minutes after its last line was written.

import { Redis } from "ioredis";

/** Gmail's allowance for one mailbox, in units a minute. Read on Google's page on 2026-12-09. */
export const GMAIL_UNITS_PER_MINUTE = 6000;

/**
 * How much of the allowance we use: 80%. The rest is room for what is not
 * counted exactly: a call that is repeated, a file more than expected, the
 * check on the Settings screen. A starting value.
 */
export const MAIL_UNITS_BUDGET = 4800;

/** What Gmail charges, as its page lists it. */
const UNITS_LIST = 5;
const UNITS_EMAIL_IN_FULL = 60;
const UNITS_FILE = 20;

/**
 * The files an email is expected to have when its fetch is counted before
 * the call: the CV, and one more such as a picture in a signature. The count
 * is put right after the call, when the real number is known.
 */
const FILES_EXPECTED = 2;

/** The units taken before one email is fetched with its files. */
export const MAIL_UNITS_FETCH_EMAIL = UNITS_EMAIL_IN_FULL + FILES_EXPECTED * UNITS_FILE;

/** What the fetch of one email really cost, once the number of its files is known. */
export function mailUnitsForEmail(files: number): number {
  return UNITS_EMAIL_IN_FULL + Math.max(0, files) * UNITS_FILE;
}

/**
 * The units of one page of a mail search with `emails` emails on it:
 * mailsift lists the page and then reads each of its emails in full.
 */
export function mailUnitsForSearchPage(emails: number): number {
  return UNITS_LIST + Math.max(0, emails) * UNITS_EMAIL_IN_FULL;
}

/** How long a caller waits before it asks again, and the most that is added at random. */
const WAIT_MS = 4000;
const WAIT_SPREAD_MS = 3000;

/**
 * How many lines are added up: the line of this second and the 60 before
 * it. One more than 60, because a line stands for a whole second: a call
 * late in one second and a call early in the second 60 later are less than
 * 60 seconds apart, and both must be counted.
 */
const WINDOW_SECONDS = 61;

/** The notebook is kept this long after its last line was written. */
const KEEP_SECONDS = 120;

/**
 * KEYS[1] the company's notebook: a hash of second -> units.
 * ARGV[1] the units wanted, ARGV[2] the budget, ARGV[3] this second,
 * ARGV[4] how many seconds are added up, ARGV[5] seconds to keep the notebook.
 * Answers {1, used after} when the units were written, {0, used now} when not.
 */
const TAKE_SCRIPT = `
local now = tonumber(ARGV[3])
local oldest = now - tonumber(ARGV[4])
local used = 0
local lines = redis.call('HGETALL', KEYS[1])
for i = 1, #lines, 2 do
  if tonumber(lines[i]) <= oldest then
    redis.call('HDEL', KEYS[1], lines[i])
  else
    used = used + tonumber(lines[i + 1])
  end
end
local wanted = tonumber(ARGV[1])
if used + wanted > tonumber(ARGV[2]) then
  return {0, used}
end
redis.call('HINCRBY', KEYS[1], ARGV[3], wanted)
redis.call('EXPIRE', KEYS[1], tonumber(ARGV[5]))
return {1, used + wanted}
`;

/**
 * KEYS[1] the company's notebook. ARGV[1] the second whose line is changed,
 * ARGV[2] the units to add, which can be less than zero. A line that is
 * gone is left gone, and a line never goes below zero.
 */
const CORRECT_SCRIPT = `
if redis.call('HEXISTS', KEYS[1], ARGV[1]) == 1 then
  if redis.call('HINCRBY', KEYS[1], ARGV[1], tonumber(ARGV[2])) < 0 then
    redis.call('HSET', KEYS[1], ARGV[1], 0)
  end
end
return 1
`;

/** The name of a company's notebook in Redis. */
function keyFor(tenantId: string): string {
  return `siftmerit:mail-units:${tenantId}`;
}

/**
 * Whether the units were taken. When they were, `at` names the line they
 * were written on, for `correct`. When not, `waitMs` is how long to wait
 * before asking again.
 */
export type MailRoom = { ok: true; at: number } | { ok: false; waitMs: number };

/**
 * Builds the guard. A program that reads mail builds one at start and closes
 * it when it stops.
 *
 * `onTrouble` is called for every connection error: pass
 * `createQueueTroubleLogger`. While Redis cannot be reached, `take` and
 * `correct` throw; the work item that called fails that try, and the queue,
 * which needs the same Redis, repeats it later.
 */
export function createMailSpeedGuard(options: {
  redisUrl: string;
  onTrouble: (error: Error) => void;
  /** Another budget than `MAIL_UNITS_BUDGET`, for trying the guard out. */
  budget?: number;
  /** Another clock, for trying the guard out. */
  now?: () => number;
}) {
  const redis = new Redis(options.redisUrl, {
    // A command is not held back while Redis is away: the caller hears at once.
    enableOfflineQueue: false,
    // Never give up connecting. Without this the library stops after 20 tries.
    maxRetriesPerRequest: null,
  });
  // Without a listener, an error event would stop the whole program.
  redis.on("error", options.onTrouble);

  const budget = options.budget ?? MAIL_UNITS_BUDGET;
  const clock = options.now ?? Date.now;

  return {
    /**
     * Asks for `units` of the company's mailbox before a mail call. `ok`
     * means they are counted and the call may go. Otherwise nothing is
     * counted, and the caller steps aside for `waitMs` and asks again.
     *
     * The wait is a few seconds with a random part, so items that were
     * turned away together do not all come back in the same moment.
     */
    async take(tenantId: string, units: number): Promise<MailRoom> {
      const second = Math.floor(clock() / 1000);
      // A call that costs more than the whole budget could never go. It is
      // counted as the whole budget, so it goes when the last minute is free.
      const wanted = Math.min(Math.ceil(units), budget);

      const answer = (await redis.eval(
        TAKE_SCRIPT,
        1,
        keyFor(tenantId),
        wanted,
        budget,
        second,
        WINDOW_SECONDS,
        KEEP_SECONDS,
      )) as [number, number];

      if (answer[0] === 1) return { ok: true, at: second };
      return { ok: false, waitMs: WAIT_MS + Math.floor(Math.random() * WAIT_SPREAD_MS) };
    },

    /**
     * Puts the count right after a call: `units` more on the line the call
     * was written on, or fewer when the number is below zero. `at` is the
     * `at` that `take` answered. A fetch is counted for two files before
     * the call and has one or five; a search page is counted as full and
     * has 23 emails.
     */
    async correct(tenantId: string, at: number, units: number): Promise<void> {
      const change = Math.round(units);
      if (change === 0) return;
      await redis.eval(CORRECT_SCRIPT, 1, keyFor(tenantId), at, change);
    },

    /** Ends the connection. Answers when Redis has taken the last command. */
    async close(): Promise<void> {
      await redis.quit().catch(() => redis.disconnect());
    },
  };
}

export type MailSpeedGuard = ReturnType<typeof createMailSpeedGuard>;
