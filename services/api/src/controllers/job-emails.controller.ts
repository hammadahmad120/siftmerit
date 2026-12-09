import type { NextFunction, Request, Response } from "express";
import { UnauthorizedError } from "../lib/errors.js";
import {
  leaveOutRequestSchema,
  listGroupEmailsRequestSchema,
  listLinesRequestSchema,
  startSearchRequestSchema,
  type JobEmailService,
} from "../services/job-email.service.js";
import { routeParam } from "./jobs.controller.js";

/**
 * The addresses for a job's email list. It gives back a group of functions,
 * one per address.
 *
 * All need a signed-in user: `req.tenantId` is set by the two sign-in steps
 * that run before. The company is never read from the request.
 *
 * The two list addresses answer with subjects and senders, for the signed-in
 * company's own user. Nothing of that is logged, and neither is the word HR
 * searched for: it can be a person's name. Log lines hold IDs only.
 */
export function createJobEmailsController(jobEmailService: JobEmailService) {
  /**
   * `POST /v1/jobs/:jobId/emails/leave-out` and `.../put-back` do the same
   * with one word turned round, so they share this.
   *
   * The body holds `emailId`, for one email, or `key` for a line, with
   * `search` when a word is in the search box. 200 with how many emails
   * changed, whether the line's subject is left out for later mail now, and
   * the job's two counts. A job or an email that is not the company's: 404.
   * A job that is not open: 409 `job_not_open`.
   */
  const setLeftOut =
    (leftOut: boolean) => async (req: Request, res: Response, next: NextFunction) => {
      try {
        if (!req.tenantId || !req.userId) {
          throw new UnauthorizedError();
        }

        const jobId = routeParam(req.params.jobId);
        const request = leaveOutRequestSchema.parse(req.body ?? {});
        const answer = await jobEmailService.setLeftOut(
          req.tenantId,
          req.userId,
          jobId,
          request,
          leftOut,
        );
        // IDs and counts only. A line's key is a subject and is not logged.
        req.log.info(leftOut ? "emails left out" : "emails put back", {
          jobId,
          emailId: "emailId" in request ? request.emailId : undefined,
          wholeLine: !("emailId" in request),
          changed: answer.changed,
        });
        res.json(answer);
      } catch (error) {
        next(error);
      }
    };

  return {
    leaveOut: setLeftOut(true),
    putBack: setLeftOut(false),

    /**
     * `GET /v1/jobs/:jobId/emails`: where the company's mailbox stands, the
     * job's newest mail search (or null) and how many emails are listed. A
     * job that is not the company's: 404.
     */
    get: async (req: Request, res: Response, next: NextFunction) => {
      try {
        if (!req.tenantId) {
          throw new UnauthorizedError();
        }

        const emails = await jobEmailService.get(req.tenantId, routeParam(req.params.jobId));
        res.json({ emails });
      } catch (error) {
        next(error);
      }
    },

    /**
     * `POST /v1/jobs/:jobId/emails/search`: starts a mail search for the job.
     * The body holds `seenRunId`: the ID of the search the page was showing,
     * or null when the job was never searched.
     *
     * 202, "accepted", when a search was started: the run is saved and its
     * first work item is in the queue, but no email is listed yet. 200 when
     * nothing was started because the page was not showing the newest search
     * or a search is already running; the answer then holds the state as it
     * is. 409 when the job is not open, no mailbox is connected, its access
     * has ended or it is another mailbox than the job's; 503 when the queue
     * cannot be reached.
     */
    startSearch: async (req: Request, res: Response, next: NextFunction) => {
      try {
        if (!req.tenantId) {
          throw new UnauthorizedError();
        }

        const jobId = routeParam(req.params.jobId);
        // `req.body` is undefined when the request has no JSON body.
        const request = startSearchRequestSchema.parse(req.body ?? {});

        const answer = await jobEmailService.startSearch(
          req.tenantId,
          req.requestId,
          jobId,
          request.seenRunId ?? null,
        );
        // IDs only. `jobId` is the job's own ID here: the service found the job with it.
        if (answer.started) {
          req.log.info("mail search queued", { jobId, workRunId: answer.emails.run?.id });
        } else {
          req.log.info("mail search not started: the page was not showing the newest search", {
            jobId,
          });
        }
        res.status(answer.started ? 202 : 200).json(answer);
      } catch (error) {
        next(error);
      }
    },

    /**
     * `POST /v1/jobs/:jobId/emails/groups`: the lines of the job's email
     * list. Emails with the same subject are one line with a count; the
     * biggest line comes first and the single emails last, newest first.
     *
     * It only reads, and is still a POST: the body holds `search`, a word HR
     * typed, and `cursor`, the `nextCursor` of the answer before. Both can
     * hold a person's name, and a web address is written to logs along the
     * way, so they travel in the body. Both may be left out.
     *
     * 200 with `lines` and `nextCursor` (null after the last lines). A job
     * that is not the company's: 404. A cursor that is not one of ours: 400.
     */
    listLines: async (req: Request, res: Response, next: NextFunction) => {
      try {
        if (!req.tenantId) {
          throw new UnauthorizedError();
        }

        const request = listLinesRequestSchema.parse(req.body ?? {});
        const answer = await jobEmailService.listLines(
          req.tenantId,
          routeParam(req.params.jobId),
          request,
        );
        res.json(answer);
      } catch (error) {
        next(error);
      }
    },

    /**
     * `POST /v1/jobs/:jobId/emails/groups/emails`: the emails of one line,
     * newest first. The body holds `key`, the line's key as the list of
     * lines gave it, and `search` and `cursor` as above.
     *
     * 200 with `emails` and `nextCursor`. A key no line has gives an empty
     * list, not an error: the line may have left the list a moment ago.
     */
    listGroupEmails: async (req: Request, res: Response, next: NextFunction) => {
      try {
        if (!req.tenantId) {
          throw new UnauthorizedError();
        }

        const request = listGroupEmailsRequestSchema.parse(req.body ?? {});
        const answer = await jobEmailService.listGroupEmails(
          req.tenantId,
          routeParam(req.params.jobId),
          request,
        );
        res.json(answer);
      } catch (error) {
        next(error);
      }
    },
  };
}
