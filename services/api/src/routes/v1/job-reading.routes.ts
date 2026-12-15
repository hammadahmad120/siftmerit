import { Router, type RequestHandler } from "express";

/** The two sign-in steps run first, then the controller's function. */
export function createJobReadingRoutes(deps: {
  requireUser: RequestHandler;
  requireTenant: RequestHandler;
  jobReadingController: {
    get: RequestHandler;
    emails: RequestHandler;
    start: RequestHandler;
    tryAgain: RequestHandler;
    readAnyway: RequestHandler;
  };
}) {
  const router = Router();

  router.get(
    "/jobs/:jobId/reading",
    deps.requireUser,
    deps.requireTenant,
    deps.jobReadingController.get,
  );
  router.get(
    "/jobs/:jobId/reading/emails",
    deps.requireUser,
    deps.requireTenant,
    deps.jobReadingController.emails,
  );
  router.post(
    "/jobs/:jobId/reading/start",
    deps.requireUser,
    deps.requireTenant,
    deps.jobReadingController.start,
  );
  router.post(
    "/jobs/:jobId/reading/try-again",
    deps.requireUser,
    deps.requireTenant,
    deps.jobReadingController.tryAgain,
  );
  router.post(
    "/jobs/:jobId/reading/read-anyway",
    deps.requireUser,
    deps.requireTenant,
    deps.jobReadingController.readAnyway,
  );

  return router;
}
