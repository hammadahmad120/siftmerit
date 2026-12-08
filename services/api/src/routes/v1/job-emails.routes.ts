import { Router, type RequestHandler } from "express";

/** The two sign-in steps run first, then the controller's function. */
export function createJobEmailsRoutes(deps: {
  requireUser: RequestHandler;
  requireTenant: RequestHandler;
  jobEmailsController: {
    get: RequestHandler;
    startSearch: RequestHandler;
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

  return router;
}
