// The three things the API asks of Google when HR connects or disconnects a
// mailbox. Making a pass from a stored secret is not here: that is in core
// (mailbox/pass.ts), because the worker does it too.
//
// How a mailbox gets connected ("OAuth", Google's sign-in for apps):
//
//   1. We send HR's browser to Google with a link that names our app, the one
//      permission we ask for (read mail, nothing else) and the page of ours
//      to come back to.
//   2. HR signs in to the mailbox at Google and clicks Allow.
//   3. Google sends the browser back to our page with a one-time code.
//   4. We swap the code at Google, together with our app's own password, for
//      the mailbox secret. Only our server ever sees the secret.
//
// No function here logs or returns anything Google said in its own words: a
// refusal becomes a short fixed word.

import { GOOGLE_TOKEN_URL } from "@siftmerit/core";

const GOOGLE_ALLOW_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_CANCEL_URL = "https://oauth2.googleapis.com/revoke";

/** The only permission we ask for. mailsift refuses a pass that allows more. */
const READ_ONLY_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";

/** How long Google may take to answer. */
const GOOGLE_TIMEOUT_MS = 20_000;

export type GoogleAppSettings = {
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
};

/**
 * The link that opens Google's sign-in and Allow screen.
 *
 * - `redirectUri`: the page of ours Google sends the browser back to. It must
 *   be registered on our client at Google, letter for letter.
 * - `state`: a random value that Google hands back unchanged. The page that
 *   started the connection compares it, so a link made by somebody else is
 *   not accepted.
 * - `addressHint`: the mailbox already connected, when there is one. Google
 *   then offers that account first.
 */
export function buildAllowLink(input: {
  clientId: string;
  redirectUri: string;
  state: string;
  addressHint?: string;
}): string {
  const link = new URL(GOOGLE_ALLOW_URL);
  link.searchParams.set("client_id", input.clientId);
  link.searchParams.set("redirect_uri", input.redirectUri);
  link.searchParams.set("response_type", "code");
  link.searchParams.set("scope", READ_ONLY_SCOPE);
  // "offline" asks for a mailbox secret, so mail can be read when HR is away.
  link.searchParams.set("access_type", "offline");
  // Always show the Allow screen. Google hands out a secret only then; on a
  // quiet second sign-in it would give none.
  link.searchParams.set("prompt", "consent");
  link.searchParams.set("state", input.state);
  if (input.addressHint) link.searchParams.set("login_hint", input.addressHint);
  return link.toString();
}

/**
 * Why a code could not be swapped for a secret.
 *
 * - `code_refused`: Google does not accept the code. It was used before, is
 *   older than a few minutes, or was made for another return address.
 * - `setup_wrong`: Google does not accept our client ID, client secret or
 *   return address. Our own settings are wrong.
 * - `unreachable`: Google did not answer, or had a fault of its own.
 * - `no_secret`: Google accepted the code and sent no mailbox secret, or not
 *   the read permission.
 */
export type GoogleConnectProblem = "code_refused" | "setup_wrong" | "unreachable" | "no_secret";

export class GoogleConnectError extends Error {
  constructor(
    public readonly problem: GoogleConnectProblem,
    cause?: unknown,
  ) {
    super(`Google did not give a mailbox secret: ${problem}`, { cause });
    this.name = "GoogleConnectError";
  }
}

/** Swaps the one-time code at Google for the mailbox secret. Throws a `GoogleConnectError`. */
export async function swapCodeForSecret(input: {
  settings: GoogleAppSettings;
  code: string;
  /** The same return address the Allow link named. Google compares the two. */
  redirectUri: string;
}): Promise<string> {
  let response: Response;
  let body: Record<string, unknown>;
  try {
    response = await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: input.code,
        client_id: input.settings.GOOGLE_CLIENT_ID,
        client_secret: input.settings.GOOGLE_CLIENT_SECRET,
        redirect_uri: input.redirectUri,
      }),
      signal: AbortSignal.timeout(GOOGLE_TIMEOUT_MS),
    });
    body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  } catch (error) {
    throw new GoogleConnectError("unreachable", error);
  }

  if (!response.ok) {
    if (body.error === "invalid_grant") throw new GoogleConnectError("code_refused");
    if (response.status === 429 || response.status >= 500) throw new GoogleConnectError("unreachable");
    // invalid_client, unauthorized_client, redirect_uri_mismatch, invalid_request.
    throw new GoogleConnectError("setup_wrong");
  }

  const secret = body.refresh_token;
  const allowed = typeof body.scope === "string" ? body.scope.split(/\s+/) : [];
  if (typeof secret !== "string" || secret === "" || !allowed.includes(READ_ONLY_SCOPE)) {
    throw new GoogleConnectError("no_secret");
  }
  return secret;
}

/**
 * Tells Google to cancel a mailbox secret, so our app no longer has access
 * and disappears from the apps listed in the mailbox owner's Google account.
 *
 * It never throws, because whoever calls it goes on either way:
 * - `cancelled`: done.
 * - `already_gone`: Google says the secret is not valid: it was cancelled
 *   before, or has ended. That is the state we wanted.
 * - `unreachable`: Google did not answer. The secret may still be valid there.
 */
export async function cancelSecret(secret: string): Promise<"cancelled" | "already_gone" | "unreachable"> {
  try {
    const response = await fetch(GOOGLE_CANCEL_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: secret }),
      signal: AbortSignal.timeout(GOOGLE_TIMEOUT_MS),
    });
    if (response.ok) return "cancelled";
    if (response.status === 400) return "already_gone";
    return "unreachable";
  } catch {
    return "unreachable";
  }
}
