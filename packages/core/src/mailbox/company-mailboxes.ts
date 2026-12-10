// The mailboxes of the companies: the mailsift client (mailsift-client.ts),
// with the place the secrets come from plugged in.
//
// The client itself starts at "give me the secret of company X" and does not
// know where secrets are stored. Here that question gets its answer: the
// company's row in `mailbox_connections`, decrypted with our key. The API and
// the worker build this once at start and ask it everything about mail.
//
// Two more things are done here, once for every caller.
//
// - Before every mail call the company's row is read. With no row the call
//   stops: "Disconnect" is a promise to stop reading, and it must hold at
//   once in every running program, also in one that still keeps a pass from
//   before the disconnect. A row that was connected anew since the kept pass
//   was made throws that pass away too.
// - When a mail call fails because Google no longer accepts the company's
//   secret, the company's row is marked "reconnect needed", so the Settings
//   screen can say so.

import type { Logger } from "../logger.js";
import type {
  MailboxConnectionRepository,
  MailboxConnectionRow,
} from "../mailbox-connections.repository.js";
import { decryptSecret } from "../secret-encryption.js";
import { MailboxError } from "./errors.js";
import { createMailsiftClient, type MailboxProfile, type MailSearch } from "./mailsift-client.js";
import type { MailCallContext } from "./pass.js";
import type { MailboxEnv } from "./settings.js";

/** The company has no mailbox connected, so there is no secret to read mail with. */
export class MailboxNotConnectedError extends Error {
  constructor() {
    super("No mailbox is connected for this company");
    this.name = "MailboxNotConnectedError";
  }
}

/**
 * The mailbox that is connected is not the one the caller expected. A job's
 * list of emails belongs to the mailbox it was first read from, and a search
 * for that job must not read another one.
 */
export class MailboxChangedError extends Error {
  constructor() {
    super("The connected mailbox is not the expected one");
    this.name = "MailboxChangedError";
  }
}

/** Whether two mailbox addresses are the same. Capital letters and spaces around do not count. */
export function sameMailboxAddress(one: string, other: string): boolean {
  return one.trim().toLowerCase() === other.trim().toLowerCase();
}

export function createCompanyMailboxes(deps: {
  connections: MailboxConnectionRepository;
  env: MailboxEnv;
  logger: Logger;
}) {
  const client = createMailsiftClient({
    env: deps.env,
    logger: deps.logger,
    // Asked by the client only when it needs a new pass, about once an hour
    // per company. The plain secret is not kept anywhere after that.
    getSecret: async (tenantId) => {
      const row = await deps.connections.findSecret(tenantId);
      if (!row) throw new MailboxNotConnectedError();
      // Tied to the company: a secret from another company's row does not decrypt.
      return decryptSecret(row.secret_encrypted, deps.env.MAILBOX_SECRET_KEY, tenantId);
    },
  });

  // For each company, the connection its kept pass belongs to: the time
  // Allow was clicked last. Kept in this program's memory, like the pass.
  const passMadeFor = new Map<string, string>();

  /**
   * The company's mailbox as it is connected at this moment. Asked before
   * every mail call, so no call reads a mailbox on the strength of a pass
   * alone: a pass lives up to an hour, and this program does not hear of a
   * "Disconnect" or a new connect that another program handled.
   *
   * - No row: the kept pass is thrown away and the call stops.
   * - A row that is newer than the kept pass: the pass is thrown away, and
   *   the call makes a new one from the secret that is stored now.
   *
   * It costs one small read in our own database beside a call to mailsift
   * that takes seconds.
   */
  async function connectedNow(context: MailCallContext): Promise<MailboxConnectionRow> {
    const row = await deps.connections.find(context.tenantId);
    if (!row) {
      client.forgetPass(context.tenantId);
      passMadeFor.delete(context.tenantId);
      throw new MailboxNotConnectedError();
    }
    if (passMadeFor.get(context.tenantId) !== row.connected_at) {
      client.forgetPass(context.tenantId);
      passMadeFor.set(context.tenantId, row.connected_at);
    }
    return row;
  }

  /**
   * Runs one question for the company's mailbox as it is connected now, and
   * notes it on the company's row when access has ended. With
   * `expectedAddress` the question is asked only of that mailbox.
   */
  async function watched<Answer>(
    context: MailCallContext,
    question: () => Promise<Answer>,
    expectedAddress?: string,
  ): Promise<Answer> {
    const row = await connectedNow(context);
    if (expectedAddress !== undefined && !sameMailboxAddress(row.email_address, expectedAddress)) {
      throw new MailboxChangedError();
    }

    try {
      return await question();
    } catch (error) {
      if (error instanceof MailboxError && error.code === "reconnect_needed") {
        try {
          await deps.connections.markAccessEnded(context.tenantId);
        } catch {
          // The caller still gets the real reason. The row is marked by the
          // next call that fails the same way.
          deps.logger.error("mailbox: ended access could not be saved", {
            traceId: context.traceId,
            tenantId: context.tenantId,
          });
        }
      }
      throw error;
    }
  }

  return {
    /** Which mailbox the company has connected. Also proves the whole chain works. */
    getProfile: (context: MailCallContext) => watched(context, () => client.getProfile(context)),

    /**
     * One page of the company's emails that match. See `searchMail` of the
     * client. With `expect.mailboxAddress` the search runs only when the
     * connected mailbox has that address, and throws a `MailboxChangedError`
     * otherwise: a job's list never mixes two mailboxes.
     */
    searchMail: (context: MailCallContext, search: MailSearch, expect?: { mailboxAddress: string }) =>
      watched(context, () => client.searchMail(context, search), expect?.mailboxAddress),

    /**
     * One of the company's emails with the text of its files. See `getEmail`
     * of the client. With `expect.mailboxAddress` the email is fetched only
     * when the connected mailbox has that address, and a
     * `MailboxChangedError` is thrown otherwise: an email's ID exists only
     * in the mailbox it was listed from.
     */
    getEmail: (context: MailCallContext, messageId: string, expect?: { mailboxAddress: string }) =>
      watched(context, () => client.getEmail(context, messageId), expect?.mailboxAddress),

    /**
     * To be called when a company's mailbox was connected anew or
     * disconnected. The pass made from the earlier secret is thrown away, so
     * this program does not go on reading with it.
     *
     * It reaches this program's memory only. Another running program (a
     * second API, a worker) still has its own pass in memory, but does not
     * read with it: it looks at the company's row before every mail call
     * (`connectedNow` above).
     */
    forget: (tenantId: string) => {
      client.forgetPass(tenantId);
      passMadeFor.delete(tenantId);
    },

    /**
     * Tries a secret that is not saved yet: makes a pass from it and asks
     * mailsift which mailbox it opens. Used at the moment a mailbox is
     * connected, so that only a secret that works, and can only read, is ever
     * saved. It uses a client of its own, so the pass made here is not kept
     * for the company.
     */
    tryNewSecret: (context: MailCallContext, secret: string): Promise<MailboxProfile> =>
      createMailsiftClient({
        env: deps.env,
        logger: deps.logger,
        getSecret: async () => secret,
      }).getProfile(context),
  };
}

export type CompanyMailboxes = ReturnType<typeof createCompanyMailboxes>;
