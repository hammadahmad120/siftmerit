// What can go wrong when a mailbox is read, as one error with a fixed word.
//
// Three parties can fail: Google (when a pass is made), mailsift, and Gmail
// behind mailsift. Whoever calls the client does not need to know their
// answers. It needs two facts: what happened, and whether asking again later
// can help.

/**
 * What happened, as a short fixed word. Safe to log and to save.
 *
 * - `reconnect_needed`: the mailbox secret no longer works (the password was
 *   changed, our access was removed, the secret ended), or it allows more
 *   than reading. Somebody must click Allow again.
 * - `setup_wrong`: Google refuses our client ID or secret, or mailsift
 *   refuses our server key. Our own settings are wrong.
 * - `pass_refused`: mailsift refused a pass, and then a new pass too.
 * - `slow_down`: Gmail's limit was hit.
 * - `unreachable`: Google or mailsift did not answer, was too slow, or had a
 *   fault of its own.
 * - `bad_request`: our question was wrong, such as a search with no filter.
 * - `not_found`: the thing asked for does not exist.
 * - `bad_answer`: the answer is not in the form we expect.
 */
export type MailboxErrorCode =
  | "reconnect_needed"
  | "setup_wrong"
  | "pass_refused"
  | "slow_down"
  | "unreachable"
  | "bad_request"
  | "not_found"
  | "bad_answer";

/** Who failed: Google, when a pass was made, or mailsift (with Gmail behind it). */
export type MailboxErrorSource = "google" | "mailsift";

/** The words for which asking again later can help. */
const SECOND_TRY_CAN_HELP: ReadonlySet<MailboxErrorCode> = new Set(["pass_refused", "slow_down", "unreachable"]);

/**
 * A mailbox call that did not end with a checked answer.
 *
 * The message is our own wording and holds no mail, no pass and no secret, so
 * it is safe to log. `cause` is the underlying error, for a developer's eyes
 * only; it is never logged.
 *
 * `canRetry` says whether a second try can help. The client itself does not
 * try again (but for one case, a refused pass): a work item's retry does, and
 * a handler stops at once when `canRetry` is false.
 */
export class MailboxError extends Error {
  public readonly canRetry: boolean;

  constructor(
    public readonly code: MailboxErrorCode,
    public readonly source: MailboxErrorSource,
    cause?: unknown,
  ) {
    super(`Reading the mailbox ended with "${code}" (${source})`, { cause });
    this.name = "MailboxError";
    this.canRetry = SECOND_TRY_CAN_HELP.has(code);
  }
}
