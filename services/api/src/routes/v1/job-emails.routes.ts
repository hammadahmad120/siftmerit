import { Router, type RequestHandler } from "express";

/** The two sign-in steps run first, then the controller's function. */
export function createJobEmailsRoutes(deps: {
  requireUser: RequestHandler;
  requireTenant: RequestHandler;
  jobEmailsController: {
    get: RequestHandler;
    startSearch: RequestHandler;
    listLines: RequestHandler;
    listGroupEmails: RequestHandler;
    leaveOut: RequestHandler;
    putBack: RequestHandler;
  };
}) {
  const router = Router();

  router.get(
    "/jobs/:jobId/emails",
    deps.requireUser,
    deps.requireTenant,
    deps.jobEmailsController.get,
  );
  router.post(
    "/jobs/:jobId/emails/search",
    deps.requireUser,
    deps.requireTenant,
    deps.jobEmailsController.startSearch,
  );
  // Both only read. They are POST because what they are asked with (a search
  // word, a subject) can hold a person's name and must stay out of the web
  // address.
  router.post(
    "/jobs/:jobId/emails/groups",
    deps.requireUser,
    deps.requireTenant,
    deps.jobEmailsController.listLines,
  );
  router.post(
    "/jobs/:jobId/emails/groups/emails",
    deps.requireUser,
    deps.requireTenant,
    deps.jobEmailsController.listGroupEmails,
  );
  router.post(
    "/jobs/:jobId/emails/leave-out",
    deps.requireUser,
    deps.requireTenant,
    deps.jobEmailsController.leaveOut,
  );
  router.post(
    "/jobs/:jobId/emails/put-back",
    deps.requireUser,
    deps.requireTenant,
    deps.jobEmailsController.putBack,
  );

  return router;
}
