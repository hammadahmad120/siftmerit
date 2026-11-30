import type { NextFunction, Request, Response } from "express";
import { UnauthorizedError } from "../lib/errors.js";
import {
  finishConnectRequestSchema,
  type MailboxCaller,
  type MailboxService,
} from "../services/mailbox.service.js";

/** Who is asking, from the two sign-in steps that ran before. */
function callerOf(req: Request): MailboxCaller {
  if (!req.userId || !req.tenantId) {
    throw new UnauthorizedError();
  }
  return { tenantId: req.tenantId, userId: req.userId, requestId: req.requestId, log: req.log };
}

/**
 * The addresses of a company's mailbox connection. It gives back a group of
 * functions, one per address.
 *
 * All need a signed-in user, and every user of the company may use them. The
 * company is never read from the request. No answer and no log line holds
 * the mailbox secret; log lines do not hold the mailbox's address either.
 */
export function createMailboxController(mailboxService: MailboxService) {
  return {
    /** `GET /v1/mailbox`: the company's mailbox, or `{ mailbox: null }` when none is connected. */
    get: async (req: Request, res: Response, next: NextFunction) => {
      try {
        const caller = callerOf(req);
        const mailbox = await mailboxService.get(caller.tenantId);
        res.json({ mailbox });
      } catch (error) {
        next(error);
      }
    },

    /**
     * `POST /v1/mailbox/connect/start`: the Google link to send the browser
     * to, and the check value the browser keeps until Google sends it back.
     */
    startConnect: async (req: Request, res: Response, next: NextFunction) => {
      try {
        const caller = callerOf(req);
        const answer = await mailboxService.startConnect(caller.tenantId);
        req.log.info("mailbox connect started");
        res.json(answer);
      } catch (error) {
        next(error);
      }
    },

    /**
     * `POST /v1/mailbox/connect/finish`: the body holds the one-time code
     * Google gave the return page. The answer is the connected mailbox.
     * A code Google refuses: 400. Another address than the one connected: 409.
     * Google or mailsift not reachable: 503. After any of them HR starts again.
     */
    finishConnect: async (req: Request, res: Response, next: NextFunction) => {
      try {
        const caller = callerOf(req);
        const request = finishConnectRequestSchema.parse(req.body ?? {});
        const mailbox = await mailboxService.finishConnect(caller, request.code);
        req.log.info("mailbox connected");
        res.json({ mailbox });
      } catch (error) {
        next(error);
      }
    },

    /**
     * `POST /v1/mailbox/check`: the live test of the connection, asked by the
     * Settings screen each time it opens. The answer says what the test found
     * and what the mailbox's status is afterwards. It is always 200: "could
     * not check" is an answer, not a failure of the request.
     */
    check: async (req: Request, res: Response, next: NextFunction) => {
      try {
        const caller = callerOf(req);
        const answer = await mailboxService.check(caller);
        req.log.info("mailbox checked", { check: answer.check });
        res.json(answer);
      } catch (error) {
        next(error);
      }
    },

    /**
     * `DELETE /v1/mailbox`: makes sure no mailbox is connected. The answer is
     * `{ mailbox: null }`, also when none was connected: one call or two end
     * the same way.
     */
    disconnect: async (req: Request, res: Response, next: NextFunction) => {
      try {
        const caller = callerOf(req);
        await mailboxService.disconnect(caller);
        res.json({ mailbox: null });
      } catch (error) {
        next(error);
      }
    },
  };
}
