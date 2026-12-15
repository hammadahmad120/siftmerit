import type { NextFunction, Request, Response } from "express";
import { UnauthorizedError } from "../lib/errors.js";
import {
  readAnywayRequestSchema,
  readingListQuerySchema,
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
 * The answers hold counts and a round's state, never an email's subject or
 * text. One address, the lists of the step, answers with senders and file
 * names, as the job's email list does. Log lines hold IDs and counts only.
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
     * `GET /v1/jobs/:jobId/reading/emails?list=...`: one list of the step,
     * the job's emails that are in and ended that way: `not_a_cv`,
     * `duplicates`, `could_not_read` or `failed`. Oldest first, 50 a call,
     * each with its sender, its files' names, when it was received, a link
     * that opens it in Gmail and, where the list has one, the reason as a
     * short word. `&offset=50` gives the next ones; the answer's
     * `nextOffset` says whether there are any. It only reads. Another word
     * for `list`: 400. A job that is not the company's: 404.
     */
    emails: async (req: Request, res: Response, next: NextFunction) => {
      try {
        if (!req.tenantId) {
          throw new UnauthorizedError();
        }

        const { list, offset } = readingListQuerySchema.parse(req.query);
        const emails = await jobReadingService.listEmails(
          req.tenantId,
          routeParam(req.params.jobId),
          list,
          offset,
        );
        res.json(emails);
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

    /**
     * `POST /v1/jobs/:jobId/reading/read-anyway`: "Read it anyway". Starts
     * a round of one email that the AI called "not a CV", with HR's word
     * that it holds one. The body holds `emailId`. An email that is not a
     * "not a CV" email of the job starts nothing. It costs one AI call. The
     * same refusals as `start`.
     */
    readAnyway: async (req: Request, res: Response, next: NextFunction) => {
      try {
        if (!req.userId || !req.tenantId) {
          throw new UnauthorizedError();
        }

        const jobId = routeParam(req.params.jobId);
        const request = readAnywayRequestSchema.parse(req.body ?? {});
        answerStart(
          req,
          res,
          jobId,
          await jobReadingService.readAnyway(
            req.tenantId,
            req.userId,
            req.requestId,
            jobId,
            request.emailId,
          ),
        );
      } catch (error) {
        next(error);
      }
    },
  };
}
