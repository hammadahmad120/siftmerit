import type { SupabaseClient } from "@supabase/supabase-js";
import { toDatabaseError } from "./database.js";
import { forTenant } from "./tenant-db.js";

/** What sort of work a run is. A new kind of work adds its name here. */
export type WorkRunKind =
  /** The pretend work of the queue demo. It belongs to no job. */
  | "demo"
  /** The AI drafts a job's requirements from its description. */
  | "requirements_draft"
  /** A job's emails are searched in the company's mailbox and listed. */
  | "mail_search";

export type WorkRunStatus = "waiting" | "running" | "done" | "failed";

/**
 * Why a run failed, as a short fixed word. Never a raw error message, which
 * could repeat personal data. The full error goes to the logs.
 */
export type WorkRunError =
  /** The item could not be put into the queue, because Redis was away. */
  | "queue_unavailable"
  /** The work threw an error on its last try. */
  | "work_failed"
  /** The worker running it died twice, and the queue gave up on it. */
  | "worker_lost"
  /** It did not move for too long and was closed when a new run was started. */
  | "timed_out"
  // --- the requirements draft ---
  /** The AI service did not answer on any try: it was slow, said "slow down" or had an error. */
  | "ai_unavailable"
  /** The AI found no requirement: the text was most likely not a job description. */
  | "no_requirements"
  /** The AI's list could not be used: too many items, an item far too long, or a broken answer. */
  | "bad_draft"
  /** The AI service refused our key. A fault in our own setup. */
  | "ai_setup"
  /** The job's requirements were confirmed already, so the list was not changed. */
  | "job_not_draft"
  // --- the mail search ---
  /** The company has no mailbox connected, or it was disconnected while the search ran. */
  | "mailbox_not_connected"
  /** Google no longer accepts the mailbox secret. Somebody must reconnect the mailbox. */
  | "mailbox_access_ended"
  /** The connected mailbox is not the one this job's list came from. */
  | "mailbox_differs"
  /** Google or mailsift did not answer on any try, or Gmail said "slow down" on every one. */
  | "mailbox_unreachable"
  /** Our own settings or our question were wrong, or mailsift's answer had an unknown form. */
  | "mailbox_setup"
  /** The job is not open: its requirements are not confirmed, or it is closed. */
  | "job_not_open";

/**
 * Something HR should know about a run that ended well, as a short fixed
 * word. Most runs have none.
 */
export type WorkRunNote =
  /** A mail search stopped at its limit of emails: more match than were listed. */
  "list_capped";

/**
 * The company, or the job, already has an unfinished run of this kind, so the
 * database refused a second one. See `insert`.
 */
export class WorkRunAlreadyActiveError extends Error {
  constructor() {
    super("An unfinished run of this kind already exists");
    this.name = "WorkRunAlreadyActiveError";
  }
}

/** The database's code for "this would break a unique rule". */
const UNIQUE_RULE_BROKEN = "23505";

export type WorkRunRow = {
  id: string;
  tenant_id: string;
  /** The job the run is for, or null for work that belongs to no job. */
  job_id: string | null;
  kind: WorkRunKind;
  status: WorkRunStatus;
  /** Which try the run is on. 0 until a worker has started it. */
  attempt: number;
  error: WorkRunError | null;
  /** A word about how a run that ended well ended, or null. */
  note: WorkRunNote | null;
  created_at: string;
  /** When the latest try started. */
  started_at: string | null;
  finished_at: string | null;
  updated_at: string;
};

const COLUMNS =
  "id, tenant_id, job_id, kind, status, attempt, error, note, created_at, started_at, finished_at, updated_at";

/** A run in one of these states can still change. `done` and `failed` are final. */
const UNFINISHED: WorkRunStatus[] = ["waiting", "running"];

/**
 * The status table for background work: one row per piece of work, as HR sees
 * it. The API adds a row before it queues anything, and the worker updates it.
 *
 * Company separation: every function takes the company's ID first and reaches
 * the table only through `forTenant`, which adds the company filter itself.
 * So a run is only ever found inside its own company.
 *
 * The three `mark...` functions change a row only while it is unfinished, and
 * answer whether a row was changed. A run that is done or failed is never
 * touched again, so a late update, for example from a work item that ran
 * twice, cannot undo it.
 */
export class WorkRunRepository {
  constructor(private readonly db: SupabaseClient) {}

  /**
   * Adds a run with the status `waiting`. The database makes its ID.
   *
   * With `jobId` the run belongs to that job, which must be a job of this
   * company: the database refuses any other.
   *
   * Only one unfinished run of a kind is allowed: per job when the run has a
   * job, per company when it has none. That is a rule in the database (a
   * unique index over unfinished rows), not a check made here first: two
   * clicks at the same moment would both pass a check, but the database lets
   * only one row in. The refused one gets a `WorkRunAlreadyActiveError`, and
   * no row and no ID exist for it.
   */
  async insert(tenantId: string, kind: WorkRunKind, jobId?: string): Promise<WorkRunRow> {
    const { data, error } = await forTenant(this.db, tenantId)
      .insert("work_runs", { kind, job_id: jobId ?? null })
      .select(COLUMNS)
      .single();

    if (error?.code === UNIQUE_RULE_BROKEN) throw new WorkRunAlreadyActiveError();
    if (error) throw toDatabaseError("work_runs insert", error);
    return data as WorkRunRow;
  }

  /**
   * Closes a company's unfinished runs of one kind that have not changed for
   * `olderThanMs`: they are marked failed with the error `timed_out`.
   * Answers how many were closed. With `jobId` only that job's runs are
   * looked at.
   *
   * Without this, one run stuck on `running`, for example because a worker
   * died and no worker ever came back, would block the next run for ever,
   * since only one unfinished run is allowed. It is called just before a new
   * run is added.
   */
  async closeStale(
    tenantId: string,
    kind: WorkRunKind,
    olderThanMs: number,
    jobId?: string,
  ): Promise<number> {
    const cutoff = new Date(Date.now() - olderThanMs).toISOString();
    let stale = forTenant(this.db, tenantId)
      .update("work_runs", {
        status: "failed",
        error: "timed_out",
        finished_at: new Date().toISOString(),
      })
      .eq("kind", kind)
      .in("status", UNFINISHED)
      .lt("updated_at", cutoff);
    if (jobId) stale = stale.eq("job_id", jobId);

    const { data, error } = await stale.select("id");

    if (error) throw toDatabaseError("work_runs close stale", error);
    return (data ?? []).length;
  }

  /** A company's newest runs of one kind, newest first. */
  async listRecent(tenantId: string, kind: WorkRunKind, limit: number): Promise<WorkRunRow[]> {
    const { data, error } = await forTenant(this.db, tenantId)
      .select("work_runs", COLUMNS)
      .eq("kind", kind)
      .order("created_at", { ascending: false })
      .limit(limit);

    if (error) throw toDatabaseError("work_runs list recent", error);
    return (data ?? []) as WorkRunRow[];
  }

  /**
   * A job's newest run of one kind, or null when it never had one. `jobId`
   * must have the form of an ID.
   */
  async findNewestForJob(
    tenantId: string,
    jobId: string,
    kind: WorkRunKind,
  ): Promise<WorkRunRow | null> {
    const { data, error } = await forTenant(this.db, tenantId)
      .select("work_runs", COLUMNS)
      .eq("job_id", jobId)
      .eq("kind", kind)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) throw toDatabaseError("work_runs find newest for job", error);
    return data as WorkRunRow | null;
  }

  /**
   * A worker has started a try. Answers false when the run is finished or
   * gone, or when a later try has already started: an older try can never
   * write over a newer one.
   */
  async markRunning(tenantId: string, runId: string, attempt: number): Promise<boolean> {
    const { data, error } = await forTenant(this.db, tenantId)
      .update("work_runs", { status: "running", attempt, started_at: new Date().toISOString() })
      .eq("id", runId)
      .in("status", UNFINISHED)
      .lte("attempt", attempt)
      .select("id");

    if (error) throw toDatabaseError("work_runs mark running", error);
    return (data ?? []).length > 0;
  }

  /**
   * A work item of a run that is made of several items, one after the other,
   * has started a try: a page of a mail search. Answers false when the run
   * is finished or gone, and the item must then do nothing.
   *
   * Unlike `markRunning` it does not compare try numbers. Each item counts
   * its own tries from 1, so the first try of page 2 would look "older" than
   * a second try of page 1. `attempt` is the try of the item running now.
   *
   * Every call changes the row, so its `updated_at` moves on. That is how a
   * search that is still working is told from one that is stuck.
   */
  async markItemRunning(tenantId: string, runId: string, attempt: number): Promise<boolean> {
    return this.updateUnfinished("work_runs mark item running", tenantId, runId, {
      status: "running",
      attempt,
      started_at: new Date().toISOString(),
    });
  }

  /**
   * An item of a run with several items has finished its part, and the next
   * item is about to be queued. The run goes back to `waiting` until a
   * worker takes that item. Answers false when the run is finished or gone.
   */
  async markWaitingForNextItem(tenantId: string, runId: string): Promise<boolean> {
    return this.updateUnfinished("work_runs mark waiting for next item", tenantId, runId, {
      status: "waiting",
    });
  }

  /**
   * A try failed and another one will follow after a wait. The run goes back
   * to `waiting` and keeps its try number, so the page can say which try it
   * was. Answers false when the run is finished or gone.
   */
  async markWaitingForRetry(tenantId: string, runId: string): Promise<boolean> {
    return this.updateUnfinished("work_runs mark waiting for retry", tenantId, runId, {
      status: "waiting",
    });
  }

  /**
   * The work finished well. `note` is a word for something HR should know
   * about how it ended. Answers false when the run was already finished or
   * is gone.
   */
  async markDone(tenantId: string, runId: string, note?: WorkRunNote): Promise<boolean> {
    return this.updateUnfinished("work_runs mark done", tenantId, runId, {
      status: "done",
      error: null,
      note: note ?? null,
      finished_at: new Date().toISOString(),
    });
  }

  /** The work failed for good. Answers false when the run was already finished or is gone. */
  async markFailed(tenantId: string, runId: string, reason: WorkRunError): Promise<boolean> {
    return this.updateUnfinished("work_runs mark failed", tenantId, runId, {
      status: "failed",
      error: reason,
      finished_at: new Date().toISOString(),
    });
  }

  /** Changes one run of one company, and only while it is unfinished. */
  private async updateUnfinished(
    operation: string,
    tenantId: string,
    runId: string,
    changes: Partial<
      Pick<WorkRunRow, "status" | "attempt" | "error" | "note" | "started_at" | "finished_at">
    >,
  ): Promise<boolean> {
    const { data, error } = await forTenant(this.db, tenantId)
      .update("work_runs", changes)
      .eq("id", runId)
      .in("status", UNFINISHED)
      .select("id");

    if (error) throw toDatabaseError(operation, error);
    return (data ?? []).length > 0;
  }
}
