import { Router, type RequestHandler } from "express";

/** The two sign-in steps run first, then the controller's function. */
export function createJobReadingRoutes(deps: {
  requireUser: RequestHandler;
  requireTenant: RequestHandler;
  jobReadingController: {
    get: RequestHandler;
    couldNotRead: RequestHandler;
    start: RequestHandler;
    tryAgain: RequestHandler;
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
    "/jobs/:jobId/reading/could-not-read",
    deps.requireUser,
    deps.requireTenant,
    deps.jobReadingController.couldNotRead,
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

  return router;
}
