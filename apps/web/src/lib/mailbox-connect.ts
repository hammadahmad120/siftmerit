// The check value of "Connect mailbox", kept in the browser while HR is away
// at Google.
//
// Why it exists: after the Allow click Google sends the browser back to our
// return page with a one-time code in the address. Anybody can make a link to
// that page with a code of their own in it. If the page finished whatever it
// was handed, a person could send HR such a link and the company would end up
// connected to that person's mailbox.
//
// So when HR clicks "Connect mailbox", a random value is put into the Google
// link and remembered here. Google hands the value back unchanged. The return
// page goes on only when the value that came back is the one this browser
// remembered. Somebody else's link carries a value this browser never stored.
//
// It is kept in local storage, where the sign-in session is too: only pages
// of our own site can read or write it, and every tab of the site sees it.
// Local storage never clears itself, so the value carries its time, is good
// for ten minutes, and is removed the moment it is looked at.

const STORAGE_KEY = "siftmerit.mailbox-connect";

/** How long a started connection may take: the sign-in at Google and the Allow click. */
const GOOD_FOR_MS = 10 * 60 * 1000;

type Started = {
  /** The check value that went into the Google link. */
  state: string;
  /** The company that was signed in when "Connect mailbox" was clicked. */
  tenantId: string;
  startedAt: number;
};

/** Remembers a started connection. Called just before the browser leaves for Google. */
export function rememberConnectStart(state: string, tenantId: string): void {
  const started: Started = { state, tenantId, startedAt: Date.now() };
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(started));
}

/**
 * Why an answer from Google is not accepted.
 *
 * - `not_started`: this browser remembers no started connection. The link was
 *   used before, or the connection was not started here.
 * - `too_old`: more than ten minutes passed since "Connect mailbox".
 * - `not_ours`: the check value in the address is not the remembered one.
 * - `other_company`: another company is signed in than the one that started.
 */
export type ConnectReturnProblem = "not_started" | "too_old" | "not_ours" | "other_company";

/**
 * Checks an answer from Google against the remembered start, and forgets the
 * start whatever the result: one start finishes one connection at most.
 * Returns null when the answer may be used.
 */
export function checkConnectReturn(state: string | null, tenantId: string): ConnectReturnProblem | null {
  const raw = window.localStorage.getItem(STORAGE_KEY);
  window.localStorage.removeItem(STORAGE_KEY);
  if (!raw) return "not_started";

  let started: Partial<Started>;
  try {
    started = JSON.parse(raw) as Partial<Started>;
  } catch {
    return "not_started";
  }
  if (typeof started.state !== "string" || typeof started.startedAt !== "number") return "not_started";

  if (Date.now() - started.startedAt > GOOD_FOR_MS) return "too_old";
  if (state === null || state !== started.state) return "not_ours";
  if (started.tenantId !== tenantId) return "other_company";
  return null;
}
