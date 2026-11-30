import { randomBytes } from "node:crypto";
import {
  decryptSecret,
  encryptSecret,
  MailboxError,
  MailboxNotConnectedError,
  SecretUnreadableError,
  type CompanyMailboxes,
  type Logger,
  type MailboxConnectionRepository,
  type MailboxConnectionRow,
  type MailboxStatus,
} from "@siftmerit/core";
import { z } from "zod";
import { AppError, ConflictError, ServiceUnavailableError } from "../lib/errors.js";
import {
  buildAllowLink,
  cancelSecret,
  GoogleConnectError,
  swapCodeForSecret,
  type GoogleAppSettings,
} from "../lib/google-oauth.js";

/** The page of the web app Google sends the browser back to, after the web app's own address. */
const RETURN_PATH = "/settings/mailbox/callback";

/** A company's mailbox as the Settings screen gets it. It never holds the secret. */
export type MailboxView = {
  emailAddress: string;
  status: MailboxStatus;
  /** When access was found ended. Null while connected. */
  accessEndedAt: string | null;
  /** The email of the user who clicked Allow last. Null when that account is gone. */
  connectedByEmail: string | null;
  connectedAt: string;
};

/**
 * What the live test of a connection found.
 *
 * - `working`: mailsift read the mailbox just now.
 * - `access_ended`: Google no longer accepts the secret. The row says so now.
 * - `could_not_check`: Google or mailsift could not be asked, or something is
 *   wrong on our side. Nothing is known about the mailbox, so nothing changed.
 * - `not_connected`: the company has no mailbox.
 */
export type MailboxCheck = "working" | "access_ended" | "could_not_check" | "not_connected";

/** The answer of the live test: what it found, and what the row says afterwards. */
export type MailboxCheckAnswer = {
  check: MailboxCheck;
  /** Null when no mailbox is connected. */
  status: MailboxStatus | null;
  accessEndedAt: string | null;
};

/** What the return page sends: the one-time code Google put into its address. */
export const finishConnectRequestSchema = z.object({
  code: z.string().trim().min(1).max(2000),
});

/**
 * Who is asking. All of it comes from the sign-in check and the request's own
 * ID, never from the request's body or address.
 */
export type MailboxCaller = {
  tenantId: string;
  userId: string;
  requestId: string;
  log: Logger;
};

export type MailboxServiceSettings = GoogleAppSettings & {
  /** The web app's address. Google sends the browser back to a page of it. */
  CORS_ORIGIN: string;
  MAILBOX_SECRET_KEY: string;
};

const OUR_SIDE = "The mailbox could not be connected because of a problem on our side.";

/**
 * The rules for a company's mailbox connection. A company has one mailbox;
 * every user of the company may connect it.
 */
export class MailboxService {
  private readonly redirectUri: string;

  constructor(
    private readonly connections: MailboxConnectionRepository,
    private readonly mailboxes: CompanyMailboxes,
    private readonly settings: MailboxServiceSettings,
    /** Looks a user's email up at the sign-in service. Null when it cannot be found. */
    private readonly findUserEmail: (userId: string) => Promise<string | null>,
  ) {
    this.redirectUri = `${settings.CORS_ORIGIN.replace(/\/$/, "")}${RETURN_PATH}`;
  }

  /** The company's mailbox, or null when none is connected. Reads our table only. */
  async get(tenantId: string): Promise<MailboxView | null> {
    const row = await this.connections.find(tenantId);
    return row ? this.toView(row) : null;
  }

  /**
   * Step 1 of connecting: the Google link, and the check value that is in it.
   *
   * The check value (`state`) is made here and kept by the browser, not by
   * us. Google hands it back unchanged, and the return page accepts an answer
   * only when it carries the value that page's own browser stored. So a link
   * holding somebody else's one-time code is refused before it reaches us.
   *
   * When the company already has a mailbox, its address goes into the link as
   * a hint, so Google offers that account first.
   */
  async startConnect(tenantId: string): Promise<{ url: string; state: string }> {
    const existing = await this.connections.find(tenantId);
    const state = randomBytes(32).toString("base64url");
    const url = buildAllowLink({
      clientId: this.settings.GOOGLE_CLIENT_ID,
      redirectUri: this.redirectUri,
      state,
      addressHint: existing?.email_address,
    });
    return { url, state };
  }

  /**
   * Step 2 of connecting, after the Allow click: turns the one-time code into
   * a saved, working connection.
   *
   *   1. Swap the code at Google for the mailbox secret.
   *   2. Try the secret: make a pass and ask mailsift which mailbox it opens.
   *      Only a secret that works, and can only read, goes on.
   *   3. If the company already has a mailbox, the address must be the same.
   *      A mailbox never changes by accident; to change it, it is
   *      disconnected first.
   *   4. Encrypt the secret, tied to the company, and save it.
   *
   * When a step after 1 refuses, the new secret is cancelled at Google again,
   * so no unused access is left behind in somebody's Google account. Google's
   * code works once, so after any failure HR starts again from Settings.
   */
  async finishConnect(caller: MailboxCaller, code: string): Promise<MailboxView> {
    const secret = await this.swapCode(caller, code);

    try {
      const profile = await this.tryNewSecret(caller, secret);

      const existing = await this.connections.find(caller.tenantId);
      if (existing && existing.email_address.toLowerCase() !== profile.email_address.toLowerCase()) {
        // The message names the company's own mailbox, to its own user. The
        // log line of a refused request holds the code only.
        throw new ConflictError(
          `This company is connected to ${existing.email_address}. Sign in at Google with that address.`,
          "mailbox_address_differs",
        );
      }

      const row = await this.connections.save(caller.tenantId, {
        emailAddress: profile.email_address,
        secretEncrypted: encryptSecret(secret, this.settings.MAILBOX_SECRET_KEY, caller.tenantId),
        connectedBy: caller.userId,
      });
      // A pass made from the earlier secret is not used any more.
      this.mailboxes.forget(caller.tenantId);
      return await this.toView(row);
    } catch (error) {
      const cancelled = await cancelSecret(secret);
      caller.log.warn("mailbox connect: the new secret was not kept", { cancelledAtGoogle: cancelled });
      throw error;
    }
  }

  /**
   * The live test, run each time the Settings screen opens: asks mailsift
   * "which mailbox is this?" with the company's stored secret.
   *
   * Only one finding changes the row: Google says the secret has ended. When
   * Google or mailsift cannot be reached, that is our trouble and says nothing
   * about the mailbox, so the row stays as it was and HR is not told to
   * reconnect. A row that says "ended" while the secret works is put right.
   */
  async check(caller: MailboxCaller): Promise<MailboxCheckAnswer> {
    let check: MailboxCheck;
    try {
      await this.mailboxes.getProfile({ tenantId: caller.tenantId, traceId: caller.requestId });
      check = "working";
    } catch (error) {
      if (error instanceof MailboxNotConnectedError) {
        check = "not_connected";
      } else if (error instanceof MailboxError) {
        // `reconnect_needed` was noted on the row where the call was made
        // (core's company mailboxes). Every other word was logged there.
        check = error.code === "reconnect_needed" ? "access_ended" : "could_not_check";
      } else if (error instanceof SecretUnreadableError) {
        // Our key does not open the stored secret. That is a fault of our
        // setup, not of the mailbox, and must not ask a company to reconnect.
        caller.log.error("mailbox check: the stored secret could not be decrypted");
        check = "could_not_check";
      } else {
        throw error;
      }
    }

    const row = await this.connections.find(caller.tenantId);
    if (!row) return { check: "not_connected", status: null, accessEndedAt: null };

    if (check === "working" && row.status === "reconnect_needed") {
      await this.connections.markWorking(caller.tenantId);
      return { check, status: "connected", accessEndedAt: null };
    }
    return { check, status: row.status, accessEndedAt: row.access_ended_at };
  }

  /**
   * Makes sure no mailbox is connected: cancels the secret at Google, so our
   * app loses its access there too, and removes the company's row.
   *
   * Safe to call twice. A second call finds no row and does nothing, and it
   * ends like the first. Google saying "this secret is already cancelled or
   * has ended" is not an error either: that is the state that was wanted.
   *
   * The order matters. Google comes first: if removing the row failed after
   * that, a second "Disconnect" would repair it. The other way round, a
   * failed call to Google would leave a secret there that nobody holds any
   * more. When Google cannot be reached at all, the row is removed all the
   * same: we can then no longer read the mailbox, and only the entry in the
   * owner's Google account stays until they remove it.
   */
  async disconnect(caller: MailboxCaller): Promise<void> {
    const stored = await this.connections.findSecret(caller.tenantId);
    if (!stored) return;

    let atGoogle: "cancelled" | "already_gone" | "unreachable" | "secret_unreadable";
    try {
      const secret = decryptSecret(stored.secret_encrypted, this.settings.MAILBOX_SECRET_KEY, caller.tenantId);
      atGoogle = await cancelSecret(secret);
    } catch (error) {
      if (!(error instanceof SecretUnreadableError)) throw error;
      // A secret we cannot read cannot be cancelled. The row still goes.
      atGoogle = "secret_unreadable";
    }

    await this.connections.remove(caller.tenantId);
    this.mailboxes.forget(caller.tenantId);

    const line = { atGoogle };
    if (atGoogle === "cancelled" || atGoogle === "already_gone") caller.log.info("mailbox disconnected", line);
    else caller.log.warn("mailbox disconnected, but the secret was not cancelled at Google", line);
  }

  /** Step 1 of `finishConnect`, with Google's refusals turned into our answers. */
  private async swapCode(caller: MailboxCaller, code: string): Promise<string> {
    try {
      return await swapCodeForSecret({ settings: this.settings, code, redirectUri: this.redirectUri });
    } catch (error) {
      if (!(error instanceof GoogleConnectError)) throw error;
      if (error.problem === "code_refused") {
        throw new AppError(400, "Google did not accept this sign-in. Please connect again.", "connect_code_refused");
      }
      if (error.problem === "unreachable") {
        throw new ServiceUnavailableError(
          "Google could not be reached. Please connect again in a moment.",
          "google_unreachable",
        );
      }
      // Our client ID, client secret or return address is wrong, or Google
      // gave no secret although we asked for one.
      caller.log.error("mailbox connect: Google did not give a secret", { problem: error.problem });
      throw new AppError(500, OUR_SIDE, "connect_setup_wrong");
    }
  }

  /** Step 2 of `finishConnect`, with the client's errors turned into our answers. */
  private async tryNewSecret(caller: MailboxCaller, secret: string) {
    try {
      return await this.mailboxes.tryNewSecret({ tenantId: caller.tenantId, traceId: caller.requestId }, secret);
    } catch (error) {
      if (!(error instanceof MailboxError)) throw error;
      if (error.code === "reconnect_needed") {
        // mailsift says the secret allows more than reading mail.
        throw new AppError(
          400,
          "This mailbox could not be connected with read-only access. Please connect again.",
          "connect_not_read_only",
        );
      }
      if (error.canRetry) {
        throw new ServiceUnavailableError(
          "The mailbox could not be checked right now. Please connect again in a moment.",
          "mailbox_unreachable",
        );
      }
      // Already logged by the client, with the reason.
      throw new AppError(500, OUR_SIDE, "connect_setup_wrong");
    }
  }

  private async toView(row: MailboxConnectionRow): Promise<MailboxView> {
    return {
      emailAddress: row.email_address,
      status: row.status,
      accessEndedAt: row.access_ended_at,
      connectedByEmail: row.connected_by ? await this.findUserEmail(row.connected_by) : null,
      connectedAt: row.connected_at,
    };
  }
}
