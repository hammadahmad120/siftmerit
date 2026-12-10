import type { NextFunction, Request, Response } from "express";
import { UnauthorizedError } from "../lib/errors.js";
import {
  tryAgainRequestSchema,
  type JobReadingService,
  type StartReadingAnswer,
} from "../services/job-reading.service.js";
import { routeParam } from "./jobs.controller.js";

/**
 * The addresses for reading a job's emails. It gives back a group of
 * functions, one per address.
 *
 * All need a signed-in user: `req.tenantId` is set by the two sign-in steps
 * that run before. The company is never read from the request.
 *
 * The answers hold counts and a round's state, never an email's subject,
 * sender or text. Log lines hold IDs and counts only.
 */
export function createJobReadingController(jobReadingService: JobReadingService) {
  /**
   * 202, "accepted", when a round was started: its row is saved and its work
   * items are in the queue, but no email is read yet. 200 when nothing was
   * started, with the reason (`round_running`, `round_stopped` or
   * `nothing_to_read`) and the state as it is.
   */
  const answerStart = (req: Request, res: Response, jobId: string, answer: StartReadingAnswer) => {
    if (answer.started) {
      req.log.info("reading round queued", {
        jobId,
        workRunId: answer.reading.round?.id,
        emails: answer.emails,
      });
    } else {
      req.log.info("reading round not started", { jobId, reason: answer.reason });
    }
    res.status(answer.started ? 202 : 200).json(answer);
  };

  return {
    /**
     * `GET /v1/jobs/:jobId/reading`: how the reading of the job's emails
     * stands. The counts of the emails that are in, by how far each got, and
     * the job's newest round (or null). A job that is not the company's: 404.
     */
    get: async (req: Request, res: Response, next: NextFunction) => {
      try {
        if (!req.tenantId) {
          throw new UnauthorizedError();
        }

        const reading = await jobReadingService.get(req.tenantId, routeParam(req.params.jobId));
        res.json({ reading });
      } catch (error) {
        next(error);
      }
    },

    /**
     * `POST /v1/jobs/:jobId/reading/start`: starts a round of the oldest
     * emails that wait, 50 at most. No body.
     *
     * 409 when the job is not open, no mailbox is connected, its access has
     * ended or it is another mailbox than the job's; 503 when the queue
     * cannot be reached.
     */
    start: async (req: Request, res: Response, next: NextFunction) => {
      try {
        if (!req.tenantId) {
          throw new UnauthorizedError();
        }

        const jobId = routeParam(req.params.jobId);
        answerStart(req, res, jobId, await jobReadingService.start(req.tenantId, req.requestId, jobId));
      } catch (error) {
        next(error);
      }
    },

    /**
     * `POST /v1/jobs/:jobId/reading/try-again`: starts a round of emails
     * that failed. The body holds `emailId` for one of them, or nothing for
     * all, 50 at most. An email that is not a failed email of the job starts
     * nothing. The same refusals as `start`.
     */
    tryAgain: async (req: Request, res: Response, next: NextFunction) => {
      try {
        if (!req.tenantId) {
          throw new UnauthorizedError();
        }

        const jobId = routeParam(req.params.jobId);
        // `req.body` is undefined when the request has no JSON body.
        const request = tryAgainRequestSchema.parse(req.body ?? {});
        answerStart(
          req,
          res,
          jobId,
          await jobReadingService.tryAgain(
            req.tenantId,
            req.requestId,
            jobId,
            request.emailId ?? null,
          ),
        );
      } catch (error) {
        next(error);
      }
    },
  };
}
