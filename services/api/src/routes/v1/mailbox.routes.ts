import { Router, type RequestHandler } from "express";

/** The two sign-in steps run first, then the controller's function. */
export function createMailboxRoutes(deps: {
  requireUser: RequestHandler;
  requireTenant: RequestHandler;
  mailboxController: {
    get: RequestHandler;
    startConnect: RequestHandler;
    finishConnect: RequestHandler;
    check: RequestHandler;
    disconnect: RequestHandler;
  };
}) {
  const router = Router();
  const signedIn = [deps.requireUser, deps.requireTenant];

  router.get("/mailbox", ...signedIn, deps.mailboxController.get);
  router.post("/mailbox/connect/start", ...signedIn, deps.mailboxController.startConnect);
  router.post("/mailbox/connect/finish", ...signedIn, deps.mailboxController.finishConnect);
  router.post("/mailbox/check", ...signedIn, deps.mailboxController.check);
  router.delete("/mailbox", ...signedIn, deps.mailboxController.disconnect);

  return router;
}
