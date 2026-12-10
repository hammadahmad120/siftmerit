// The one door to a mailbox. Every question the product asks about mail goes
// through this client, so the rules for mail are kept in one place:
//
//   - mail is read through mailsift only, and mailsift can only read
//   - the pass is made and kept by the pass keeper (pass.ts)
//   - every answer is checked by code before it is passed on
//   - a failure becomes one clear error with "a second try can help: yes or no"
//   - log lines hold IDs only, never a subject, a sender, a pass or a secret
//
// mailsift is a separate small server that speaks MCP, the protocol AI agents
// use to call tools. Our code is not an agent: it knows which tool it wants.
// So it sends one plain web request per question, holding one MCP message,
// "call this tool with these values", and reads the one answer. mailsift keeps
// no session, so a request stands alone and carries its two keys itself.
//
// The client tries again by itself in one case only: mailsift refused the
// pass. Everything else it reports, and a work item's own retry does the rest.
// mailsift already retries Gmail's "slow down" itself, so a retry here too
// would multiply the calls for one failure.

import { z } from "zod";
import type { Logger } from "../logger.js";
import { MailboxError, type MailboxErrorCode } from "./errors.js";
import { createPassKeeper, type GetMailboxSecret, type MailCallContext } from "./pass.js";
import type { MailboxEnv } from "./settings.js";

/**
 * How long mailsift may take for one question. A search page is slow:
 * mailsift reads each email of the page at Gmail to build the list. Fetching
 * one email is slow when its files are large: mailsift downloads each and
 * turns it into text.
 */
export const MAILSIFT_TIMEOUT_MS = 60_000;

// ---------------------------------------------------------------------------
// The answers, as mailsift names their fields. A field we do not list is
// dropped; a listed field that is missing or of the wrong kind refuses the
// whole answer.
// ---------------------------------------------------------------------------

const profileSchema = z.object({
  email_address: z.string().min(1),
  messages_total: z.number(),
  threads_total: z.number(),
  // What Google allows the pass to do.
  scopes: z.array(z.string()),
  // mailsift refuses a pass that can do more than read. An answer that does
  // not say so is not accepted.
  read_only: z.literal(true),
});

const attachmentSchema = z.object({
  // mailsift's `attachment_id` is left out on purpose: Gmail gives a file a
  // new ID on every read of its email, so an ID from a list is soon wrong.
  filename: z.string(),
  mime: z.string(),
  size: z.number(),
});

const listedEmailSchema = z.object({
  message_id: z.string().min(1),
  thread_id: z.string(),
  /** ISO 8601. The time the sender's mail program wrote into the email. It can be wrong. */
  date: z.string(),
  /**
   * ISO 8601. The time Gmail received the email. Gmail sets it and the sender
   * cannot change it, so this is the one to use for "who applied first".
   * Empty when Gmail gave none, which should not happen.
   */
  received_at: z.string(),
  from: z.string(),
  to: z.array(z.string()),
  subject: z.string(),
  /** Gmail's short preview of the text. */
  snippet: z.string(),
  attachments: z.array(attachmentSchema),
  /** Opens the email in Gmail. */
  link: z.string(),
});

const searchSchema = z.object({
  /** Gmail's own guess of how many emails match. Not exact. */
  result_size_estimate: z.number(),
  /** Hand it back as `page_token` to get the next page. Null on the last page. */
  next_page_token: z.string().nullable(),
  items: z.array(listedEmailSchema),
});

const fetchedFileSchema = z.object({
  filename: z.string(),
  mime: z.string(),
  /** The file's size in bytes, as the mailbox gives it. */
  size: z.number(),
  /** The file's text, or null when mailsift could not give one; see `skipped_reason`. */
  text: z.string().nullable(),
  /** The text was cut at mailsift's longest length (100,000 characters). */
  truncated: z.boolean(),
  /**
   * Why there is no text, in mailsift's words:
   *
   * - `NO_TEXT_LAYER`: a PDF with no text in it, such as a scanned page.
   * - `PARSE_FAILED`: the file could not be read as its kind. mailsift says
   *   the same when it could not download the file from Gmail, so this word
   *   alone does not prove that a file is broken.
   * - `ATTACHMENT_UNSUPPORTED`: the file is over mailsift's size limit
   *   (10 MB), or of a kind it does not turn into text.
   */
  skipped_reason: z.enum(["ATTACHMENT_UNSUPPORTED", "PARSE_FAILED", "NO_TEXT_LAYER"]).nullable(),
});

const fetchedEmailSchema = z.object({
  reference: z.object({ message_id: z.string().min(1) }),
  // Every file of the email, a picture in a signature too. The email's own
  // message text is in mailsift's answer as well; it is not listed here, so
  // it is dropped when the answer is checked and never reaches a caller.
  attachments: z.array(fetchedFileSchema),
});

export type MailboxProfile = z.infer<typeof profileSchema>;
export type ListedEmail = z.infer<typeof listedEmailSchema>;
export type MailSearchPage = z.infer<typeof searchSchema>;
export type FetchedEmailFile = z.infer<typeof fetchedFileSchema>;
export type FetchedEmail = z.infer<typeof fetchedEmailSchema>;

/** The file kinds mailsift can filter on. */
export type MailAttachmentType = "pdf" | "docx" | "txt" | "md" | "csv" | "html";

/**
 * What to search for, as mailsift names it. At least one filter must be set,
 * and a date range may span 365 days at most; mailsift refuses otherwise.
 * One call gives one page, newest first.
 */
export type MailSearch = {
  /** Words that must all be in the subject. */
  subject?: string;
  /**
   * Subject phrases of which at least one must match. Inside one phrase all
   * words must be in the subject, in any order. mailsift cleans every phrase
   * itself and joins them into one Gmail search, so several phrases cost one
   * walk through the pages, not one each.
   */
  subject_any?: string[];
  /** `YYYY-MM-DD`. Emails on or after this day. */
  after?: string;
  /** `YYYY-MM-DD`. Emails before this day. */
  before?: string;
  has_attachment?: boolean;
  attachment_types?: MailAttachmentType[];
  /** Gmail's own search words, added to the rest. mailsift does not clean it: the caller must. */
  raw_query?: string;
  /** Emails per page. mailsift's default is 25 and its limit 100. */
  page_size?: number;
  page_token?: string;
};

// ---------------------------------------------------------------------------
// One question to mailsift
// ---------------------------------------------------------------------------

/** The parts of mailsift's reply this client reads. */
const replySchema = z.object({
  error: z.object({ code: z.number().optional() }).optional(),
  result: z
    .object({
      isError: z.boolean().optional(),
      content: z.array(z.object({ type: z.string().optional(), text: z.string().optional() })),
    })
    .optional(),
});

/** mailsift's own refusal words (its `src/errors.ts`), as our words. */
const REFUSALS: Record<string, MailboxErrorCode> = {
  // The pass allows more than reading. A new Allow click with read only is needed.
  AUTH_SCOPE_TOO_BROAD: "reconnect_needed",
  AUTH_SERVER_KEY: "setup_wrong",
  AUTH_MISSING_TOKEN: "bad_request",
  QUERY_EMPTY: "bad_request",
  RANGE_TOO_WIDE: "bad_request",
  NOT_FOUND: "not_found",
  RATE_LIMITED: "slow_down",
  // Gmail had a fault of its own, also after mailsift's own retries.
  PROVIDER_ERROR: "unreachable",
};

/** mailsift's word for "this pass is not valid". The one case the client retries itself. */
const PASS_REFUSED = "AUTH_TOKEN_INVALID";

/** What one request brought back: the data, or mailsift's refusal word. */
type Reply = { data: unknown; refusal: null } | { data: null; refusal: string };

/** Failures that are our own fault or a changed mailsift: somebody must look. */
const OUR_FAULT: ReadonlySet<MailboxErrorCode> = new Set(["setup_wrong", "bad_request", "bad_answer"]);

/**
 * Builds the client. The API and the worker each build one at start.
 *
 * `getSecret` gives a company's mailbox secret. The client does not know
 * where secrets are stored.
 */
export function createMailsiftClient(deps: {
  env: MailboxEnv;
  getSecret: GetMailboxSecret;
  logger: Logger;
  /** Shorter time limits, for trying the client against a stand-in. */
  timeouts?: { googleMs?: number; mailsiftMs?: number };
}) {
  const passes = createPassKeeper({
    env: deps.env,
    getSecret: deps.getSecret,
    logger: deps.logger,
    timeoutMs: deps.timeouts?.googleMs,
  });

  /** Sends one question with one pass. `seen` is given mailsift's request ID as soon as it is known. */
  async function send(
    pass: string,
    tool: string,
    values: Record<string, unknown>,
    seen: { mailsiftRequestId: string | null },
  ): Promise<Reply> {
    let response: Response;
    let body: unknown;
    try {
      response = await fetch(deps.env.MAILSIFT_URL, {
        method: "POST",
        headers: {
          // "We may use this mailsift."
          authorization: `Bearer ${deps.env.MAILSIFT_SERVER_KEY}`,
          // "This mailbox, read only."
          "x-mail-token": pass,
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        // One MCP message. `id` only pairs an answer with its question, and
        // there is one of each per request.
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: tool, arguments: values },
        }),
        signal: AbortSignal.timeout(deps.timeouts?.mailsiftMs ?? MAILSIFT_TIMEOUT_MS),
      });
      seen.mailsiftRequestId = response.headers.get("x-request-id");
      body = await response.json().catch((error: unknown) => {
        // Cut off by the time limit while the answer was still arriving.
        if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) throw error;
        return undefined;
      });
    } catch (error) {
      throw new MailboxError("unreachable", "mailsift", error);
    }

    // mailsift checks the server key before it reads anything else.
    if (response.status === 401) throw new MailboxError("setup_wrong", "mailsift");
    if (response.status >= 500) throw new MailboxError("unreachable", "mailsift");
    if (!response.ok) throw new MailboxError("bad_request", "mailsift");

    const reply = replySchema.safeParse(body);
    if (!reply.success) throw new MailboxError("bad_answer", "mailsift");
    // The MCP layer itself refused the message, before any tool ran.
    if (reply.data.error) throw new MailboxError("bad_request", "mailsift");

    // The data, or a refusal, is JSON inside the first text field.
    const text = reply.data.result?.content[0]?.text;
    if (reply.data.result?.content[0]?.type !== "text" || typeof text !== "string") {
      throw new MailboxError("bad_answer", "mailsift");
    }

    if (reply.data.result.isError) {
      // Values of the wrong kind are refused by mailsift's MCP library in
      // plain words, not as JSON.
      if (text.includes("Input validation error")) throw new MailboxError("bad_request", "mailsift");
      let word: unknown;
      try {
        word = (JSON.parse(text) as { code?: unknown }).code;
      } catch {
        word = undefined;
      }
      if (typeof word !== "string") throw new MailboxError("bad_answer", "mailsift");
      return { data: null, refusal: word };
    }

    try {
      return { data: JSON.parse(text) as unknown, refusal: null };
    } catch {
      throw new MailboxError("bad_answer", "mailsift");
    }
  }

  /**
   * Asks mailsift to run one tool for one company's mailbox and gives back
   * the checked answer, or throws a `MailboxError`. Writes one log line.
   */
  async function ask<Answer>(
    context: MailCallContext,
    tool: string,
    values: Record<string, unknown>,
    schema: z.ZodType<Answer>,
  ): Promise<Answer> {
    const startedAt = Date.now();
    const seen: { mailsiftRequestId: string | null } = { mailsiftRequestId: null };
    let newPassTried = false;

    const facts = (result: string, source: string | null) => ({
      traceId: context.traceId,
      tenantId: context.tenantId,
      tool,
      result,
      source,
      newPassTried,
      mailsiftRequestId: seen.mailsiftRequestId,
      durationMs: Date.now() - startedAt,
    });

    try {
      let pass = await passes.getPass(context);
      let reply = await send(pass, tool, values, seen);

      if (reply.refusal === PASS_REFUSED) {
        // The pass can have been ended early, for example when the mailbox's
        // owner looked at our access. Throw it away and ask once more.
        newPassTried = true;
        passes.forget(context.tenantId, pass);
        pass = await passes.getPass(context);
        reply = await send(pass, tool, values, seen);
        if (reply.refusal === PASS_REFUSED) {
          passes.forget(context.tenantId, pass);
          throw new MailboxError("pass_refused", "mailsift");
        }
      }

      // A refusal word we do not know means mailsift has changed.
      if (reply.refusal !== null) throw new MailboxError(REFUSALS[reply.refusal] ?? "bad_answer", "mailsift");

      const checked = schema.safeParse(reply.data);
      if (!checked.success) throw new MailboxError("bad_answer", "mailsift");

      deps.logger.info("mailsift call", facts("ok", null));
      return checked.data;
    } catch (error) {
      if (error instanceof MailboxError) {
        const line = facts(error.code, error.source);
        if (OUR_FAULT.has(error.code)) deps.logger.error("mailsift call failed", line);
        else deps.logger.warn("mailsift call failed", line);
      } else {
        // Not ours: the secret could not be given, for example.
        deps.logger.error("mailsift call failed", facts("secret_not_given", null));
      }
      throw error;
    }
  }

  /** Which mailbox this is. Also proves the whole chain: secret, pass, mailsift, Gmail. */
  function getProfile(context: MailCallContext): Promise<MailboxProfile> {
    return ask(context, "get_mailbox_profile", {}, profileSchema);
  }

  /**
   * One page of emails that match, newest first: who, when, the subject and
   * the names of the attached files. Never the text of an email.
   */
  function searchMail(context: MailCallContext, search: MailSearch): Promise<MailSearchPage> {
    // Only the fields this client knows are sent on, and only those that are set.
    const values: Record<string, unknown> = {};
    const wanted: MailSearch = {
      subject: search.subject,
      subject_any: search.subject_any,
      after: search.after,
      before: search.before,
      has_attachment: search.has_attachment,
      attachment_types: search.attachment_types,
      raw_query: search.raw_query,
      page_size: search.page_size,
      page_token: search.page_token,
    };
    for (const [name, value] of Object.entries(wanted)) {
      if (value !== undefined) values[name] = value;
    }
    return ask(context, "search_mail", values, searchSchema);
  }

  /**
   * One email with the text of each of its files. `messageId` is the
   * mailbox's own ID of the email, from a search.
   *
   * mailsift reads the email at Gmail, downloads every file of it and turns
   * each into text. A file it cannot turn into text comes with no text and a
   * reason; that is an answer, not a failure. An email that is no longer in
   * the mailbox is a failure with the word `not_found`.
   *
   * The email's own message text is not wanted. mailsift has no way to leave
   * it out, so it is asked for cut to one character, and the check of the
   * answer drops it.
   */
  async function getEmail(context: MailCallContext, messageId: string): Promise<FetchedEmail> {
    const email = await ask(
      context,
      "get_email",
      { message_id: messageId, attachments: "text", max_chars: 1 },
      fetchedEmailSchema,
    );
    // An answer about another email than the one asked for must never be saved under this one.
    if (email.reference.message_id !== messageId) throw new MailboxError("bad_answer", "mailsift");
    return email;
  }

  /** Throws away the pass kept for a company. See `forgetCompany` of the pass keeper. */
  function forgetPass(tenantId: string): void {
    passes.forgetCompany(tenantId);
  }

  return { getProfile, searchMail, getEmail, forgetPass };
}

export type MailsiftClient = ReturnType<typeof createMailsiftClient>;
