// The one helper every screen uses to call the API. It started as a copy of
// InstantBot's `platformFetch` and `PlatformApiError`. Three things changed:
// the error keeps the request ID, the helper gets the sign-in token by
// itself, and it deals in one place with a session the API no longer accepts.

import { getAccessToken, signOutHere } from "@/lib/supabase";

/** An error answer from the API. `requestId` finds the matching line in the API logs. */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code?: string,
    public readonly requestId?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/** The API's address, without a slash at the end. */
export function apiBaseUrl(): string {
  const url = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4100";
  return url.replace(/\/$/, "");
}

// Every error answer from the API has the shape
//   { error: { code, message, requestId } }
async function parseError(res: Response): Promise<ApiError> {
  let message = res.statusText;
  let code: string | undefined;
  let requestId: string | undefined;
  try {
    const body = (await res.json()) as {
      error?: { message?: string; code?: string; requestId?: string };
    };
    message = body.error?.message ?? message;
    code = body.error?.code;
    requestId = body.error?.requestId;
  } catch {
    // The answer was not JSON. Keep the status text.
  }
  return new ApiError(res.status, message, code, requestId);
}

/**
 * One call to the API with the token the caller hands in. This is the inner
 * step. Screens use `apiFetch` below; only the sign-in form calls this one
 * directly, because it asks the API before the user is let in.
 *
 * - An error answer from the API is thrown as an `ApiError`.
 * - If the API cannot be reached at all (it is stopped, or the browser blocked
 *   the call), `fetch` itself throws, and that error is passed on unchanged.
 */
async function apiFetchWithToken<T>(
  path: string,
  accessToken: string | null,
  init?: RequestInit,
): Promise<T> {
  const res = await fetch(`${apiBaseUrl()}${path}`, {
    ...init,
    headers: {
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      ...(init?.headers ?? {}),
    },
  });

  if (!res.ok) {
    throw await parseError(res);
  }

  return (await res.json()) as T;
}

/**
 * Calls the API as the signed-in user and returns the JSON answer. Every
 * screen uses this, and no screen ever handles a token.
 *
 * The token is asked from the Supabase library on every call and never kept
 * here: it lives about an hour, and the library swaps it for a new one. Asking
 * is cheap. The library answers from memory and goes to the network only when
 * the token has run out.
 *
 * When the API says the session is no longer good, the user is signed out
 * here, in one place: a 401 (the token is not accepted) or the code
 * `no_company` (the user's company is gone). The guard around the page then
 * goes to the sign-in page. The error is still thrown, so the screen stops
 * what it was doing.
 */
export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const accessToken = await getAccessToken();

  try {
    return await apiFetchWithToken<T>(path, accessToken, init);
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      await signOutHere();
    } else if (error instanceof ApiError && error.code === "no_company") {
      await signOutHere("no_company");
    }
    throw error;
  }
}

/**
 * The line a screen shows when a call to the API failed. An error answer
 * gives the API's own message with its request ID. Anything else means no
 * answer came at all: the API is stopped, or the browser blocked the call.
 */
export function apiFailureMessage(error: unknown): string {
  if (error instanceof ApiError) {
    const id = error.requestId ? ` (request ID ${error.requestId})` : "";
    return `${error.message}${id}`;
  }
  return "The API cannot be reached";
}

/** The answer of `GET /v1/me`. Code says "tenant"; screens say "company". */
export type Me = {
  user: { id: string; role: "owner" | "member" };
  tenant: { id: string; name: string; slug: string };
};

/** Who the signed-in user is and which company they belong to. */
export function getMe(): Promise<Me> {
  return apiFetch<Me>("/v1/me");
}

/** Where a job stands. A new job is a draft. */
export type JobStatus = "draft" | "open" | "closed";

/** A job in the list: the short fields only, without the description. */
export type JobSummary = {
  id: string;
  /** The job's short name on our screens. */
  title: string;
  /** The phrases looked for in email subjects. */
  subjectWords: string[];
  status: JobStatus;
  /** A plain date, `YYYY-MM-DD`. Mail from this day onward is looked at. */
  postingDate: string;
  createdAt: string;
};

/** One job in full. */
export type Job = JobSummary & {
  description: string;
  /** When HR confirmed the requirements. Null while the job is a draft. */
  requirementsConfirmedAt: string | null;
  /**
   * How many of the job's listed emails are in: listed and not left out.
   * These are the emails whose CVs will be read. Step 3 opens with the first.
   */
  emailsIn: number;
};

/** The two fields of a job that confirming its requirements, or going back, changes. */
export type JobState = Pick<Job, "status" | "requirementsConfirmedAt">;

/** What the form sends to create a job. */
export type NewJob = {
  title: string;
  description: string;
  subjectWords: string[];
  /** Left out: the API uses 7 days back. */
  postingDate?: string;
  /**
   * A random key the form makes once. The API never saves a second job under
   * the same key: it answers with the first one. So sending the same form
   * twice is safe.
   */
  createKey: string;
};

/** Saves a new job for the user's company and gives it back. */
export function createJob(job: NewJob): Promise<{ job: Job }> {
  return apiFetch<{ job: Job }>("/v1/jobs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(job),
  });
}

/** The company's newest jobs, newest first. */
export function listJobs(): Promise<{ jobs: JobSummary[] }> {
  return apiFetch<{ jobs: JobSummary[] }>("/v1/jobs");
}

/**
 * One job of the user's company. An ID that does not exist, or that belongs
 * to another company, gets an `ApiError` with status 404 and the code
 * `job_not_found`.
 */
export function getJob(jobId: string): Promise<{ job: Job }> {
  return apiFetch<{ job: Job }>(`/v1/jobs/${encodeURIComponent(jobId)}`);
}

/**
 * How much a requirement counts: `must` is a must-have (a candidate who
 * misses it is dropped), `preferred` is strongly wanted, `nice` is an extra.
 */
export type RequirementKind = "must" | "preferred" | "nice";

/**
 * What a CV that says nothing about a requirement means: `ask` the candidate
 * (a city, a language, a soft skill) or count it as `missing` (a skill, the
 * years, a degree).
 */
export type IfSilent = "ask" | "missing";

/** One requirement of a job. */
export type Requirement = {
  id: string;
  text: string;
  kind: RequirementKind;
  ifSilent: IfSilent;
  /** Its place in the list, starting at 1. */
  position: number;
};

/**
 * One run of "draft this job's requirements", as the API reports it from
 * Postgres. The AI call is made by the worker, so a run is `waiting`, then
 * `running`, then `done` or `failed`.
 */
export type DraftRun = {
  id: string;
  status: "waiting" | "running" | "done" | "failed";
  /** Which try the run is on. 0 until a worker has started it. */
  attempt: number;
  /** A short fixed word for why it failed, or null. */
  error: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
};

/** A job's requirements, and its newest draft run or null when it never had one. */
export type JobRequirementsAnswer = {
  requirements: Requirement[];
  draft: DraftRun | null;
};

/**
 * A job's requirements in the order of the list, with its newest draft run.
 * A job that has no list yet gives an empty one. A job that is not the
 * company's gets an `ApiError` with status 404 and the code `job_not_found`.
 */
export function getRequirements(jobId: string): Promise<JobRequirementsAnswer> {
  return apiFetch<JobRequirementsAnswer>(`/v1/jobs/${encodeURIComponent(jobId)}/requirements`);
}

/**
 * Starts a draft of a job's requirements. The API answers at once with the
 * run, which is `waiting`; the list follows when the worker has made the AI
 * call. An `ApiError` with status 409 means the job is not a draft any more
 * (code `job_not_draft`) or a draft is already running (`already_drafting`).
 */
export function startRequirementsDraft(jobId: string): Promise<{ draft: DraftRun }> {
  return apiFetch<{ draft: DraftRun }>(
    `/v1/jobs/${encodeURIComponent(jobId)}/requirements/draft`,
    { method: "POST" },
  );
}

/** What HR may set on a requirement she adds. */
export type NewRequirement = {
  text: string;
  kind: RequirementKind;
  ifSilent: IfSilent;
};

/** What HR may change on a requirement. Only the fields that change are sent. */
export type RequirementChange = Partial<NewRequirement>;

/**
 * Adds one requirement to a job's list, at the end. An `ApiError` with status
 * 409 means the text is already in the list (code `duplicate_requirement`),
 * the list is full (`too_many_requirements`) or the job is not a draft any
 * more (`job_not_draft`). Its message is a plain sentence for HR.
 */
export function addRequirement(
  jobId: string,
  requirement: NewRequirement,
): Promise<{ requirement: Requirement }> {
  return apiFetch<{ requirement: Requirement }>(
    `/v1/jobs/${encodeURIComponent(jobId)}/requirements`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(requirement),
    },
  );
}

/** Changes the text, the kind or the "silent CV" mark of one requirement, and gives it back. */
export function changeRequirement(
  jobId: string,
  requirementId: string,
  change: RequirementChange,
): Promise<{ requirement: Requirement }> {
  return apiFetch<{ requirement: Requirement }>(
    `/v1/jobs/${encodeURIComponent(jobId)}/requirements/${encodeURIComponent(requirementId)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(change),
    },
  );
}

/** Removes one requirement from a job's list. */
export function removeRequirement(
  jobId: string,
  requirementId: string,
): Promise<{ removed: string }> {
  return apiFetch<{ removed: string }>(
    `/v1/jobs/${encodeURIComponent(jobId)}/requirements/${encodeURIComponent(requirementId)}`,
    { method: "DELETE" },
  );
}

/**
 * Confirms a job's requirements. The job becomes `open`, which unlocks the
 * next step. It costs no AI money. An `ApiError` with status 409 and the code
 * `no_must_have` means the list has no must-have; its message is a plain
 * sentence for HR.
 */
export function confirmRequirements(jobId: string): Promise<{ job: JobState }> {
  return apiFetch<{ job: JobState }>(
    `/v1/jobs/${encodeURIComponent(jobId)}/requirements/confirm`,
    { method: "POST" },
  );
}

/** Takes a confirmed job back to `draft`, so its requirements can be edited again. */
export function reopenRequirements(jobId: string): Promise<{ job: JobState }> {
  return apiFetch<{ job: JobState }>(
    `/v1/jobs/${encodeURIComponent(jobId)}/requirements/reopen`,
    { method: "POST" },
  );
}

/**
 * Where the company's mailbox stands, as the Applications page of a job is
 * told. It is the saved state; the live test is made on the Settings screen.
 */
export type JobMailboxState = "connected" | "access_ended" | "not_connected";

/**
 * One mail search of a job, as the API reports it from Postgres. The worker
 * does the search, page by page, so a run is `waiting` or `running` until it
 * is `done` or `failed`.
 */
export type MailSearchRun = {
  id: string;
  status: "waiting" | "running" | "done" | "failed";
  /** Which try the page that runs now is on. */
  attempt: number;
  /** A short fixed word for why it failed, or null. */
  error: string | null;
  /** `list_capped` when the search stopped at its limit of emails, or null. */
  note: string | null;
  /** The run is unfinished and has not moved for too long. The API decides this. */
  stuck: boolean;
  createdAt: string;
  finishedAt: string | null;
};

/** A job's email list as the Applications page shows it. */
export type JobEmails = {
  mailbox: { state: JobMailboxState; emailAddress: string | null };
  search: {
    /** The mailbox this job's list came from, or null while the job has no list. */
    listedFrom: string | null;
    /** The job has a list, and the mailbox connected now is another one. */
    mailboxDiffers: boolean;
    /** The posting date is so far back that mail older than about a year is left out. */
    olderLeftOut: boolean;
    /** The most emails one search lists. */
    maxEmails: number;
  };
  /** The job's newest search, or null when it was never searched. */
  run: MailSearchRun | null;
  /** How many emails the job has listed. */
  total: number;
  /** How many of them are left out. The rest will be read. */
  leftOut: number;
  /**
   * How many emails the newest search saved already left out, because their
   * subject is one HR left out.
   */
  leftOutBySubject: number;
};

/**
 * Where a job's email list stands: the mailbox, the newest search and the
 * total. A job that is not the company's gets an `ApiError` with status 404
 * and the code `job_not_found`.
 */
export function getJobEmails(jobId: string): Promise<{ emails: JobEmails }> {
  return apiFetch<{ emails: JobEmails }>(`/v1/jobs/${encodeURIComponent(jobId)}/emails`);
}

/**
 * Starts a search of the company's mailbox for a job. `seenRunId` is the
 * search the page is showing, or null when the job was never searched: the
 * API starts a new search only when that is still the job's newest one.
 *
 * The answer always holds the list as it stands. `started` is false when
 * nothing was started, because the page was behind or a search is already
 * running. An `ApiError` with status 409 means the job is not open
 * (`job_not_open`), no mailbox is connected (`mailbox_not_connected`), its
 * access has ended (`mailbox_access_ended`) or it is another mailbox than
 * the job's (`mailbox_differs`).
 */
export function startMailSearch(
  jobId: string,
  seenRunId: string | null,
): Promise<{ started: boolean; emails: JobEmails }> {
  return apiFetch<{ started: boolean; emails: JobEmails }>(
    `/v1/jobs/${encodeURIComponent(jobId)}/emails/search`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ seenRunId }),
    },
  );
}

/** What a row shows of one email, beside its subject and its time. */
export type EmailDetails = {
  /** The sender's name, or the address when there is no name. */
  senderName: string;
  /** The sender's address. Null when it already stands in place of the name. */
  senderAddress: string | null;
  /** The names of the email's PDF and Word files. */
  fileNames: string[];
  /** Opens the email in Gmail. Null when no link can be made. */
  link: string | null;
};

/**
 * One line of a job's email list. Emails with the same subject are one line
 * with a count; an email whose subject no other email has is a line of one.
 */
export type EmailLine = {
  /** Names the line. Handed back to get the line's emails. */
  key: string;
  /** The subject as most of the line's emails spell it. Empty for no subject. */
  subject: string;
  /** How many emails the line holds. Under a search: how many of them match. */
  count: number;
  /** How many of them were added by the job's newest search. */
  newCount: number;
  /** When the newest of them was received. */
  newestReceivedAt: string;
  /** How many of them are left out. Equal to `count`: the whole line is left out. */
  leftOutCount: number;
  /** The line's subject is a left-out subject: later mail with it is left out too. */
  subjectLeftOut: boolean;
  /** For a line of one email: that email's ID and details. Null for a line of several. */
  email: ({ id: string } & EmailDetails) | null;
};

/** One email of an opened line. */
export type GroupEmail = {
  id: string;
  subject: string;
  receivedAt: string;
  /** Added by the job's newest search. */
  isNew: boolean;
  /** HR left it out, or it was saved left out because of its subject. */
  leftOut: boolean;
} & EmailDetails;

/** What narrows or continues a list: a word HR typed, and the place to go on from. */
type ListRequest = {
  /** Only emails whose subject or sender holds this word. Empty or null: all. */
  search?: string | null;
  /** The `nextCursor` of the answer before, to get what comes after it. */
  cursor?: string | null;
};

/**
 * The lines of a job's email list, 50 at a time: the biggest line first, the
 * single emails last, newest first. `nextCursor` is null after the last
 * lines; otherwise hand it back to get the next 50.
 *
 * It only reads, and is still sent as a POST: the search word can be a
 * person's name, and a web address ends up in logs along the way.
 */
export function getJobEmailLines(
  jobId: string,
  request: ListRequest = {},
): Promise<{ lines: EmailLine[]; nextCursor: string | null }> {
  return apiFetch<{ lines: EmailLine[]; nextCursor: string | null }>(
    `/v1/jobs/${encodeURIComponent(jobId)}/emails/groups`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request),
    },
  );
}

/** The emails of one line, newest first, 50 at a time. `key` is the line's `key`. */
export function getGroupEmails(
  jobId: string,
  key: string,
  request: ListRequest = {},
): Promise<{ emails: GroupEmail[]; nextCursor: string | null }> {
  return apiFetch<{ emails: GroupEmail[]; nextCursor: string | null }>(
    `/v1/jobs/${encodeURIComponent(jobId)}/emails/groups/emails`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key, ...request }),
    },
  );
}

/**
 * What a "Leave out" or a "Put back" acts on. One of two:
 *
 * - one email, by its ID. It says nothing about later mail.
 * - a line, by its `key`, with the word in the search box. The click acts on
 *   the line's emails that match the word, which are the ones the page
 *   shows. When that leaves none of the line's emails in, later mail with
 *   the same subject is left out too.
 */
export type LeaveOutTarget = { emailId: string } | { key: string; search: string | null };

/** How a "Leave out" or a "Put back" ended. */
export type LeaveOutAnswer = {
  /** How many emails changed. 0 when they already were as asked. */
  changed: number;
  /** The subject is a left-out subject now: later mail with it is left out too. */
  subjectLeftOut: boolean;
  /** The job's emails, and how many of them are left out, after the click. */
  total: number;
  leftOut: number;
};

/**
 * Leaves emails out of a job's list (`leftOut` true) or puts them back
 * (false). It is a mark: nothing is deleted, and a left-out email is never
 * opened or read.
 *
 * An `ApiError` with status 409 and the code `job_not_open` means the job is
 * no longer open; 404 with `email_not_found` that the email is not in the
 * job's list.
 */
export function setEmailsLeftOut(
  jobId: string,
  target: LeaveOutTarget,
  leftOut: boolean,
): Promise<LeaveOutAnswer> {
  return apiFetch<LeaveOutAnswer>(
    `/v1/jobs/${encodeURIComponent(jobId)}/emails/${leftOut ? "leave-out" : "put-back"}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(target),
    },
  );
}

/**
 * Where a job's newest reading round stands.
 *
 *   running  its emails are being read
 *   stopped  it has not moved for five minutes: the worker is away. It goes
 *            on by itself when the worker is back
 *   done     every email of it has its result, or has failed alone
 *   failed   it was stopped as a whole; `error` says why
 */
export type ReadingRound = {
  id: string;
  status: "running" | "stopped" | "done" | "failed";
  /** Why the round was stopped as a whole, as a short fixed word. Null unless it failed. */
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
};

/** How the reading of a job's emails stands. Left-out emails are not counted. */
export type JobReading = {
  counts: {
    /** All emails that are in. */
    in: number;
    /** Not read yet. */
    waiting: number;
    /** Picked by the round that is running. */
    queued: number;
    /**
     * The text of their files is saved, and the AI has not read them yet.
     * In work while a round runs; outside a round, taken by the next one.
     */
    fetched: number;
    /** Failed on every try. */
    failed: number;
    /** No longer in the mailbox. */
    notInMailbox: number;
    /** Fetched, and none of their files has text. Final: HR reads them in the mailbox. */
    couldNotRead: number;
    /** Read by the AI as a CV: each is a candidate. */
    candidates: number;
    /** Read by the AI, and no CV. */
    notACv: number;
    /** An older CV of an applicant whose newer CV was read. */
    duplicates: number;
  };
  /** The job's newest round, or null when none was ever started. */
  round: ReadingRound | null;
  /** The most emails one round takes. */
  roundSize: number;
};

/**
 * The lists of the CV reading step: the job's emails that ended one way.
 *
 *   not_a_cv        the AI read its files and none is a CV
 *   duplicates      an older email of an applicant whose newer CV was read
 *   could_not_read  none of its files has text, or it is gone from the mailbox
 *   failed          it was tried three times and failed each time
 */
export type ReadingList = "not_a_cv" | "duplicates" | "could_not_read" | "failed";

/** One email of a list of the CV reading step. */
export type ReadingEmail = {
  id: string;
  receivedAt: string;
  /**
   * Why, as a short fixed word. Null on "Not a CV" and "Duplicates".
   *
   * Could not be read: `no_text` (no text in its file, such as a scanned
   * page), `broken` (its file could not be opened), `too_big` (its file is
   * over 10 MB), `no_file` (it has no PDF and no Word file),
   * `not_in_mailbox` (it is no longer in the mailbox).
   *
   * Had a problem: the email's failure word, such as `ai_failed`.
   */
  reason: string | null;
} & EmailDetails;

export type ReadingEmails = {
  emails: ReadingEmail[];
  /** Hand it back to get the next emails. Null when these were the last. */
  nextOffset: number | null;
};

/**
 * One list of the CV reading step, oldest first, 50 a call. `offset` is how
 * many the page shows already. It only reads.
 */
export function listReadingEmails(
  jobId: string,
  list: ReadingList,
  offset: number,
): Promise<ReadingEmails> {
  return apiFetch<ReadingEmails>(
    `/v1/jobs/${encodeURIComponent(jobId)}/reading/emails?list=${list}&offset=${offset}`,
  );
}

/** What a click on "Start reading" brought. `started: false` comes with the reason. */
export type StartReadingAnswer =
  | { started: true; emails: number; reading: JobReading }
  | {
      started: false;
      reason: "round_running" | "round_stopped" | "nothing_to_read";
      reading: JobReading;
    };

/**
 * How the reading of a job's emails stands: the counts and the newest round.
 * A job that is not the company's gets an `ApiError` with status 404 and the
 * code `job_not_found`.
 */
export function getJobReading(jobId: string): Promise<{ reading: JobReading }> {
  return apiFetch<{ reading: JobReading }>(`/v1/jobs/${encodeURIComponent(jobId)}/reading`);
}

/**
 * Starts a round of reading: the oldest emails that wait, 50 at most. The
 * answer always holds the state as it stands. `started` is false when
 * nothing was started: a round is running or has stopped moving, or no
 * email waits. An `ApiError` with status 409 means the job is not open
 * (`job_not_open`), no mailbox is connected (`mailbox_not_connected`), its
 * access has ended (`mailbox_access_ended`) or it is another mailbox than
 * the job's (`mailbox_differs`); 503 means the work queue cannot be reached.
 */
export function startJobReading(jobId: string): Promise<StartReadingAnswer> {
  return apiFetch<StartReadingAnswer>(`/v1/jobs/${encodeURIComponent(jobId)}/reading/start`, {
    method: "POST",
  });
}

/**
 * Starts a round of emails that had a problem: the one named, or with
 * `null` every such email of the job, 50 at most. The same answers and
 * refusals as `startJobReading`.
 */
export function tryJobReadingAgain(
  jobId: string,
  emailId: string | null,
): Promise<StartReadingAnswer> {
  return apiFetch<StartReadingAnswer>(`/v1/jobs/${encodeURIComponent(jobId)}/reading/try-again`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ emailId }),
  });
}

/**
 * "Read it anyway": has one email of the "Not a CV" list read once more,
 * with HR's word that it holds a CV. It costs one AI call. The same answers
 * and refusals as `startJobReading`.
 */
export function readJobEmailAnyway(jobId: string, emailId: string): Promise<StartReadingAnswer> {
  return apiFetch<StartReadingAnswer>(`/v1/jobs/${encodeURIComponent(jobId)}/reading/read-anyway`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ emailId }),
  });
}

/**
 * Where a company's mailbox stands. `reconnect_needed`: Google no longer
 * accepts our access (the password changed, or access was removed), and
 * somebody must click Allow again.
 */
export type MailboxStatus = "connected" | "reconnect_needed";

/** The company's mailbox as the Settings screen shows it. It never holds a secret. */
export type Mailbox = {
  emailAddress: string;
  status: MailboxStatus;
  /** When access was found ended. Null while connected. */
  accessEndedAt: string | null;
  /** The user who clicked Allow last. Null when that account is gone. */
  connectedByEmail: string | null;
  connectedAt: string;
};

/** The company's mailbox, or `{ mailbox: null }` when none is connected. */
export function getMailbox(): Promise<{ mailbox: Mailbox | null }> {
  return apiFetch<{ mailbox: Mailbox | null }>("/v1/mailbox");
}

/**
 * Starts "Connect mailbox": the Google link to send the browser to, and the
 * check value that is in it. The page remembers the value before it leaves
 * (`lib/mailbox-connect.ts`).
 */
export function startMailboxConnect(): Promise<{ url: string; state: string }> {
  return apiFetch<{ url: string; state: string }>("/v1/mailbox/connect/start", { method: "POST" });
}

/**
 * Finishes "Connect mailbox" with the one-time code Google put into the
 * return page's address. Google's code works once: after any error answer HR
 * starts again from Settings. Another address than the connected one gets an
 * `ApiError` with status 409 and the code `mailbox_address_differs`.
 */
export function finishMailboxConnect(code: string): Promise<{ mailbox: Mailbox }> {
  return apiFetch<{ mailbox: Mailbox }>("/v1/mailbox/connect/finish", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code }),
  });
}

/**
 * What the live test of the connection found. `could_not_check`: Google or
 * mailsift could not be asked just now, which says nothing about the mailbox.
 */
export type MailboxCheck = "working" | "access_ended" | "could_not_check" | "not_connected";

/** The answer of the live test: what it found, and the mailbox's status afterwards. */
export type MailboxCheckAnswer = {
  check: MailboxCheck;
  /** Null when no mailbox is connected. */
  status: MailboxStatus | null;
  accessEndedAt: string | null;
};

/**
 * Tests the company's connection live. The Settings screen asks this each
 * time it opens, after it has shown what is saved.
 */
export function checkMailbox(): Promise<MailboxCheckAnswer> {
  return apiFetch<MailboxCheckAnswer>("/v1/mailbox/check", { method: "POST" });
}

/**
 * Disconnects the company's mailbox: the access is cancelled at Google and
 * our copy of the secret is removed. Asking twice ends the same way as once.
 */
export function disconnectMailbox(): Promise<{ mailbox: null }> {
  return apiFetch<{ mailbox: null }>("/v1/mailbox", { method: "DELETE" });
}

/**
 * The same question, asked by the sign-in form straight after Supabase
 * accepted the password, with the token from that answer. Nothing is signed
 * out here: the form decides what to do and which message to show. A user
 * with no company gets an `ApiError` with status 403 and the code `no_company`.
 */
export function getMeAtSignIn(accessToken: string): Promise<Me> {
  return apiFetchWithToken<Me>("/v1/me", accessToken);
}
