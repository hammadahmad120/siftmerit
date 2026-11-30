// The mailboxes of the companies: the mailsift client (mailsift-client.ts),
// with the place the secrets come from plugged in.
//
// The client itself starts at "give me the secret of company X" and does not
// know where secrets are stored. Here that question gets its answer: the
// company's row in `mailbox_connections`, decrypted with our key. The API and
// the worker build this once at start and ask it everything about mail.
//
// One more thing is done here, once for every caller: when a mail call fails
// because Google no longer accepts the company's secret, the company's row is
// marked "reconnect needed", so the Settings screen can say so.

import type { Logger } from "../logger.js";
import type { MailboxConnectionRepository } from "../mailbox-connections.repository.js";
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

  /** Runs one question, and notes it on the company's row when access has ended. */
  async function watched<Answer>(context: MailCallContext, question: () => Promise<Answer>): Promise<Answer> {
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

    /** One page of the company's emails that match. See `searchMail` of the client. */
    searchMail: (context: MailCallContext, search: MailSearch) =>
      watched(context, () => client.searchMail(context, search)),

    /**
     * To be called when a company's mailbox was connected anew or
     * disconnected. The pass made from the earlier secret is thrown away, so
     * this program does not go on reading with it.
     *
     * It reaches this program's memory only. Another running program (a
     * second API, a worker) keeps its own pass until that ends, an hour at
     * most; cancelling the secret at Google ends such a pass sooner.
     */
    forget: (tenantId: string) => client.forgetPass(tenantId),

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
