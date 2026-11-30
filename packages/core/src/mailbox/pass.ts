// The pass keeper.
//
// Two keys open a mailbox, and they are not the same thing:
//
// - The mailbox secret (Google calls it a refresh token) is the long-lived
//   key to one mailbox. It is stored by us and never leaves our servers but
//   to go to Google.
// - The pass (Google calls it an access token) is made from the secret, lives
//   about one hour, and is what mailsift gets with every question.
//
// Making a pass is a call to Google, so a pass is kept and used again until
// shortly before it ends. It is kept in this program's memory only: never in
// the database, never in Redis, never in a log line. Each running program
// (the API, each worker) has its own pass for a mailbox. That is fine: a
// newer pass does not end an older one (checked with Google on 2026-11-30).

import type { Logger } from "../logger.js";
import { MailboxError } from "./errors.js";
import { GOOGLE_TOKEN_URL, type MailboxEnv } from "./settings.js";

/**
 * Gives the mailbox secret of one company. It is asked only at the moment a
 * new pass is needed, so the secret does not sit in memory in between.
 */
export type GetMailboxSecret = (tenantId: string) => Promise<string>;

/** Who is asking: the company, and the ID of the request or the work item for the logs. */
export type MailCallContext = {
  /** From the sign-in check or a checked work item, never from a request. */
  tenantId: string;
  traceId: string;
};

/**
 * A pass is no longer used this long before Google ends it. A pass used in
 * its last seconds could end in the middle of a mailsift call.
 */
const STOP_USING_BEFORE_END_MS = 5 * 60 * 1000;

/** How long Google may take to make a pass. */
export const GOOGLE_TIMEOUT_MS = 20_000;

type KeptPass = { pass: string; useUntil: number };

/** Turns Google's refusal to make a pass into our own error. */
function readRefusal(status: number, body: Record<string, unknown>): MailboxError {
  // The secret ended, was removed at Google, or the mailbox's password changed.
  if (body.error === "invalid_grant") return new MailboxError("reconnect_needed", "google");
  // Google does not know our client ID, or the client secret is wrong.
  if (body.error === "invalid_client" || body.error === "unauthorized_client") {
    return new MailboxError("setup_wrong", "google");
  }
  if (status === 429) return new MailboxError("slow_down", "google");
  if (status >= 500) return new MailboxError("unreachable", "google");
  return new MailboxError("bad_request", "google");
}

export function createPassKeeper(deps: {
  env: Pick<MailboxEnv, "GOOGLE_CLIENT_ID" | "GOOGLE_CLIENT_SECRET">;
  getSecret: GetMailboxSecret;
  logger: Logger;
  timeoutMs?: number;
}) {
  // One pass per company. The key is the company's ID, never a secret.
  const kept = new Map<string, KeptPass>();
  // The calls to Google that are on their way, one per company at most.
  const beingMade = new Map<string, Promise<string>>();

  /** Swaps the company's mailbox secret at Google for a new pass, and keeps it. */
  async function makePass(context: MailCallContext): Promise<string> {
    const startedAt = Date.now();
    const secret = await deps.getSecret(context.tenantId);

    let response: Response;
    let body: Record<string, unknown>;
    try {
      response = await fetch(GOOGLE_TOKEN_URL, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: secret,
          client_id: deps.env.GOOGLE_CLIENT_ID,
          client_secret: deps.env.GOOGLE_CLIENT_SECRET,
        }),
        signal: AbortSignal.timeout(deps.timeoutMs ?? GOOGLE_TIMEOUT_MS),
      });
      body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    } catch (error) {
      // No answer, or none in time. The error is kept for a developer and
      // never logged: it can name the address that was called.
      throw new MailboxError("unreachable", "google", error);
    }

    if (!response.ok) throw readRefusal(response.status, body);

    const pass = body.access_token;
    const livesSeconds = body.expires_in;
    if (typeof pass !== "string" || pass === "" || typeof livesSeconds !== "number" || !(livesSeconds > 0)) {
      throw new MailboxError("bad_answer", "google");
    }

    kept.set(context.tenantId, {
      pass,
      useUntil: Date.now() + livesSeconds * 1000 - STOP_USING_BEFORE_END_MS,
    });
    deps.logger.info("mailbox pass made", {
      traceId: context.traceId,
      tenantId: context.tenantId,
      livesSeconds,
      durationMs: Date.now() - startedAt,
    });
    return pass;
  }

  /**
   * The company's pass: the kept one while it is good, a new one otherwise.
   * There is no timer. The clock is looked at when a pass is needed, so Google
   * is never called for a mailbox nobody is reading.
   */
  async function getPass(context: MailCallContext): Promise<string> {
    const have = kept.get(context.tenantId);
    if (have && Date.now() < have.useUntil) return have.pass;

    // Several calls can arrive here at the same moment, for example five work
    // items of one company. Only the first calls Google; the others wait for
    // the same answer.
    let making = beingMade.get(context.tenantId);
    if (!making) {
      making = makePass(context).finally(() => beingMade.delete(context.tenantId));
      beingMade.set(context.tenantId, making);
    }
    return making;
  }

  /**
   * Throws a pass away, after mailsift refused it. Only that very pass: if
   * another call has put a newer one in its place meanwhile, the newer one stays.
   */
  function forget(tenantId: string, pass: string): void {
    if (kept.get(tenantId)?.pass === pass) kept.delete(tenantId);
  }

  /**
   * Throws away whatever pass is kept for a company. Called when the
   * company's mailbox was connected anew or disconnected, so the next mail
   * call makes its pass from the secret that is stored now.
   */
  function forgetCompany(tenantId: string): void {
    kept.delete(tenantId);
  }

  return { getPass, forget, forgetCompany };
}

export type PassKeeper = ReturnType<typeof createPassKeeper>;
