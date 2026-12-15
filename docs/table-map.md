# Table map

The tables Siftmerit needs and how they link. Agreed on 2026-11-17 (task 1). Updated on 2026-11-18 (task 6): the first three tables exist. Updated on 2026-11-24 (tasks 10 and 11): `work_runs` and `jobs` exist. Updated on 2026-11-25 (task 13): `ai_calls` exists. Updated on 2026-11-26 (task 14): `job_requirements` exists, a run can belong to a job, and the first database function exists. Updated on 2026-11-26 (task 16): a job keeps when its requirements were confirmed, a requirement's text is allowed once per job, and five more database functions exist. Updated on 2026-11-30 (task 21): `mailbox_connections` exists. Updated on 2026-12-08 (task 22): `job_emails` exists, a job remembers the mailbox its email list came from, and a run that ended well can carry a note. Updated on 2026-12-09 (task 23): a listed email keeps its cleaned subject and the names of its PDF and Word files, and three read-only database functions exist. Updated on 2026-12-09 (task 24): a listed email can be marked as left out, `job_left_out_subjects` exists, the server may change that mark and nothing else of a listed email, and three more database functions exist; the same day a second SQL file changed when a left-out subject is forgotten. Updated on 2026-12-10 (task 26): a listed email has a reading status, `job_email_files` exists and holds the text of an email's PDF and Word files, one database function was added and the two "Leave out" functions were changed. Updated the same day (task 27): a listed email can end as `could_not_read`, with its reason in `reading_error`; no table and no column was added. Updated on 2026-12-11 (task 29): `candidates` exists, as one row per candidate of one job; the `applications` table of the first map is not built, and ticks will point at a candidate; a listed email can end as `candidate`, `not_a_cv` or `duplicate`; one database function was added. Updated on 2026-12-15 (task 30): a listed email can carry HR's word that it holds a CV, two columns of `job_emails`; no table and no function was added.

This is a map, not the SQL. Each table's SQL is written in the task that first needs it. The columns below are a first sketch; the exact columns are settled in that task. This doc is updated whenever a table is added or its links change.

The examples use one story: the company **Acme**, its HR user **Sara**, the job **Accountant**, and an applicant called **Ali**.

## 1. Who owns what

Read each branch as "one has many". One company has many jobs. One job has many requirements.

```
tenants                      the company (Acme)
 ├── tenant_members          Sara belongs to Acme
 ├── mailbox_connections     Acme's Gmail (only one per company)
 └── jobs                    the Accountant job
      ├── job_requirements   "3 years experience" (must-have)
      ├── job_emails         every email we looked at for this job
      │    └── job_email_files   the text of Ali's CV.pdf
      ├── candidates         Ali, as a candidate of this job, with his fact sheet
      ├── job_left_out_subjects  "Invoice reminder": later mail with it is left out
      ├── work_runs          "reading round 1: running"
      ├── chat_messages      Sara's chat with the agent about this job
      └── ai_calls           the cost of each AI call
```

Every table that holds company data has `tenant_id`, the company it belongs to. The one table without it is the housekeeping table `applied_migrations` (section 8).

## 2. The joining tables

A candidate does not only sit under its job. Its row also points at the email its CV came from. And one table, not built yet, joins two others.

```
jobs ─────────┐
(Accountant)  │
              ├──>  candidates  ─────────┐
job_emails ───┘     "Ali, a candidate    │
(Ali's email)        of Accountant"      ├──>  ticks
                                         │     "Ali, Accountant,
job_requirements ────────────────────────┘      3 years experience: met"
("3 years experience")
```

- A **candidate** is one person in one job, with the email and the file the CV came from.
- A **tick** joins one candidate and one requirement.

Changed on 2026-12-11 (task 29). The first map had a `candidates` table for a person across jobs and an `applications` table for that person in one job. The user's rule made them one: a person who applies to two jobs is read for each job on its own, with the CV sent for that job, and neither touches the other.

## 3. What each table keeps

| Table | Keeps | Example | Built in task |
|---|---|---|---|
| `tenants` | Company name and short name (`slug`: lower case with dashes, allowed only once). A `settings` column is added when something first uses it, probably the limits in task 39 | Acme Trading, `acme-trading` | 6 (exists) |
| `tenant_members` | Which sign-in account is in which company, and its role: `owner` or `member`. One user belongs to one company. Nothing is restricted by the role yet | Sara is in Acme, owner | 6 (exists) |
| `mailbox_connections` | One row per company, and no row while no mailbox is connected: the mailbox's address as mailsift reported it, the secret (encrypted by our own code and tied to the company), the status (`connected` or `reconnect_needed`), when access was found ended (empty while connected), who clicked Allow last and when | hr@acme.com, connected | 21 (exists) |
| `jobs` | Title (the job's short name on our screens, typed by HR), job description, subject words (a list of 1 to 10 phrases), posting date, status (`draft`, `open`, `closed`), when the requirements were confirmed (empty while the job is a draft), the form's one-time key, and who created it. Since task 22: the mailbox the job's email list came from (empty until the job's first search has saved a row). Added by later tasks when first used: when the mailbox was last checked, closed date | Accountant, draft | 11 (exists) |
| `job_requirements` | Which job, the requirement text (up to 500 characters), its kind (`must`, `preferred` or `nice`: must-have, preferred, nice to have), what a silent CV means for it (`ask` the candidate, or count as `missing`), its place in the list | "3 years experience", must-have, count as missing | 14 (exists) |
| `job_emails` | Which job, Gmail's ID of the email, the subject (up to 1,000 characters), the sender as Gmail gives it (up to 500), when Gmail received the email, when our search listed it, the cleaned subject (`clean_subject`, worked out by our code: emails of a job with the same cleaned subject are shown as one line) and the names of its PDF and Word files (`file_names`, at most 5). No email body, no preview and no attachment. A mail search adds a row for every email it finds, before HR chooses anything; rows are never changed or deleted by a search. Since task 24: the mark "left out", as a time (`left_out_at`, empty while the email is in) and the user who clicked (`left_out_by`, empty when a search saved the email already left out because of its subject). The mark is the one thing later steps read: an email with it is never fetched, read or sent to the AI. Since task 26: how far the reading of the email got (`reading_status`: `waiting`, `queued`, `fetched`, `failed`, `not_in_mailbox` or, since task 27, `could_not_read`; every email starts as `waiting`), the round that picked it last (`reading_run_id`, a row of `work_runs`, empty while it waits), the reason of a status that has one, as a short fixed word (`reading_error`: why a `failed` email failed, and since task 27 why a `could_not_read` email could not be read, `no_text`, `broken`, `too_big` or `no_file`; set exactly for these two statuses) and when the status last changed (`reading_changed_at`). `fetched` means the text of its files is saved and at least one file has text; `could_not_read` means none has. "Midway" means queued, fetched or failed; "finished" is `not_in_mailbox` and `could_not_read`, and since task 29 `candidate`, `not_a_cv` and `duplicate`. Since task 30: HR's word that the email holds a CV, as a time (`cv_confirmed_at`, empty on every email HR never said it of) and the user who clicked "Read it anyway" (`cv_confirmed_by`, empty when that account is removed). The click sets both in the statement that queues the email, only while it is `not_a_cv`; the reading code then tells the AI so and takes no "not a CV" for an answer. The word is never taken back: it stays for every later reading of the email. Added by later tasks when first used: the statuses of the ticks (32 and 33) | "Application for Accountant", `Ali Khan <ali@example.com>`, received 2 Nov 09:14 | 22 (exists) |
| `job_email_files` | The text of an email's PDF and Word files, one row per file: which email and job, the file's place among the email's kept files (from 1, at most 10), its name (up to 255 characters), its kind (`pdf` or `docx`), its size, its text (at most 100,000 characters, where mailsift cuts), whether the text was cut, and when there is no text the reason as a fixed word: `no_text` (a scanned page), `broken` (could not be read as its kind) or `too_big` (over mailsift's 10 MB). Exactly one of text and reason is set. Only text is kept, never a file, and never the email's own message. Which file is the CV is not decided here. It is the first table that holds what a CV says: nothing of it goes into a log or a work item. Written only by the function `save_job_email_reading` and by a "Leave out", which deletes the rows of a midway email | Ali's email, file 1, `Ali_CV.pdf`, pdf, 5,210 characters of text | 26 (exists) |
| `job_left_out_subjects` | Which job, a cleaned subject, when it was left out and by which user. One row per job and subject, for a line of emails HR left out as a whole. It is read at one moment only: when a search saves a new email with that cleaned subject, the email is saved already left out. The row goes as soon as HR puts one of the line's emails back: a subject is remembered only while every email with it is left out. Our code never reaches it directly, only the three database functions of task 24 do | Accountant job, "invoice reminder" | 24 (exists) |
| `candidates` | One row per candidate of one job: which job, the email the CV came from and which of its files is the CV (`email_id`, `cv_file_position`), and the fact sheet, one column per box: `name`, `city`, `country`, `total_years` (a whole number), `present_role`, `education`, `skills` and `links` (lists of texts), `summary`, `email_address` and `phone`. A box the CV says nothing about is empty. The AI fills the boxes; the email address and the phone are found by code. The CV text is not copied: it stays in `job_email_files`. When a newer CV of the same applicant comes, the row is filled anew and points at the newer email. Added by later tasks when first used: HR's notes, where a candidate came from when it is a past job, the keep-until date | Ali, Lahore, 4 years, for Accountant | 29 (exists) |
| `ticks` | Which candidate, which requirement, the result (met, mentioned only, not met, unclear), the proof line, whether the proof was checked | met, "Worked 4 years as accountant at XYZ" | 32 |
| `work_runs` | The kind of work, status (`waiting`, `running`, `done`, `failed`), which try it is on, a short fixed word for why it failed, and the created, started, finished and updated times. Since task 14: which job it belongs to (empty for work that belongs to no job; no kind of work is such today). Since task 22: a note, a short fixed word about how a run that ended well ended; the only one is `list_capped`, a mail search that stopped at its limit of emails | searching mail, running, try 1 | 10 (exists) |
| `chat_messages` | Which job, who wrote it (HR or the agent), the text, the time | "Why is Ali third?" | 19 |
| `ai_calls` | One row per AI call, written once: which job (can be empty), the purpose, the AI company, the model and its thinking level, tokens in and how many of them came from the cache, tokens out and how many of them were thinking, the cost in dollars (worked out at the moment of the call), the result (`ok`, `wrong_answer`, `failed`) with a short fixed word for why, how long it took, the ID of the request or work item, the time. No instructions, no CV text and no answer | read one CV, `gpt-6-luna`, 4,120 in, 1,380 out, $0.001021, ok | 13 (exists) |

Rules the database keeps:
- The same email ID cannot be added twice to the same job. An insert skips such a row and does not fail, so a second search adds only what is new.
- An email's job must be a job of the same company. An email's ID together with its company is allowed once, so that applications can later point at "company and email" together.
- A waiting email belongs to no round, and every other email to one; a failed email and one that could not be read carry a reason, and no other email does. Since task 29 a reading status is one of nine words: `waiting`, `queued`, `fetched`, `failed`, `not_in_mailbox`, `could_not_read`, `candidate`, `not_a_cv`, `duplicate`. An email's round must be a run of the same company, so a run's ID together with its company is allowed once.
- A file row's email, and its job, must be of the same company. An email has one row per place, and a file has either a text or a reason for none, never both and never neither.
- A candidate's email, and its job, must be of the same company. An email gives one candidate, and a job has an email address at most once among its candidates; a candidate without an address is not held to that.
- A candidate has at most one tick per requirement (with the ticks table, task 32).
- A company has at most one job per one-time key. The form makes the key once, so a double click or a repeated request cannot save the same job twice.
- A job's ID together with its company is allowed once. This lets a later table point at "company and job" together, so the database refuses a row that names one company and another company's job.
- An AI call's job must be a job of the same company, and a call that ended `ok` has no error word while every other call has one.
- At most one unfinished run (`waiting` or `running`) of a kind: per job for a run that belongs to a job, per company for a run that belongs to none. This is what refuses the same work being queued twice.
- A requirement's job, and a run's job, must be a job of the same company.
- A job has no requirement text twice. Capital letters do not make a text different.
- A draft job has no confirm time, and an open or closed job has one.
- A requirement's ID together with its company is allowed once, so that ticks can later point at "company and requirement" together.

## 4. Why it is shaped this way

**Requirements are their own table.** Each tick points to one requirement. When Sara removes "Speaks Arabic", only the ticks for that requirement go. When she rewords "3 years" to "5 years", only that tick is done again. A list kept inside the job row could not do this, because the items would have no ID for a tick to point to.

**Emails are not candidates.** Most emails never become a candidate: junk, duplicates, scanned files, and subject groups Sara did not pick. We still remember every one, with the reason, so nothing is read twice. The email list is also kept after weak candidates are deleted, so a reopened job does not read and pay for them again.

**A list of emails, not only a bookmark.** A bookmark says "everything before this point is done". That breaks here: Sara picks groups, so there are gaps; CVs are read side by side, so they finish out of order; and some fail. With one row per email, the worker asks for "waiting emails for this job, oldest first", so people who applied early always go first. A "last checked" time on the job is used only to ask Gmail for new mail.

**A candidate is one person in one job.** Ali who applies to the Accountant job and, six months later, to the Senior Accountant job with a new CV is two rows, each with its own CV and fact sheet, and neither changes the other. Within one job Ali is one row: two emails whose CVs hold the same email address are the same applicant, and the newest CV wins. When Sara brings saved candidates from a past job into a new one (task 49), each can be copied as a row of the new job. A search for a person over the whole company is a plain search over the rows by name or address. The first map stored a person once and joined them to jobs through `applications`; that was given up on 2026-12-11 (task 29), and the reason is in [decisions.md](decisions.md).

```
candidates:    1 | Ali | Lahore | CV text

applications: 10 | Ali | Accountant        | 2 Nov  | from an email
              11 | Ali | Senior Accountant | 15 Jan | from the past job
```

**Ticks are their own table.** Adding or removing one requirement changes one row per candidate and never rewrites the others.

**`work_runs` holds status and errors only.** It says whether a piece of background work is waiting, running, done or failed, which try it is on, and why it failed, as a short fixed word and never a raw error message. The progress number ("120 of 200") is counted from the `job_emails` rows. It is a table and not a column on the job because one job has many pieces of work over time, and the queue task (10) needed a status row before any job existed. One run is what HR sees; the work itself is done by one or many small work items in the queue, each carrying its run's ID. A run that is done or failed is never changed again.

**The mailbox secret has its own table.** A signed-in user can read their own `tenants` row, so the secret must not sit there.

## 5. What happens when something is removed

| Action | What goes | What stays |
|---|---|---|
| A requirement is removed | The requirement and its ticks, for every candidate | Everything else |
| A job is closed | Weak candidates and their ticks | Strong candidates, the email list |
| A candidate asks to be deleted | The candidate's rows in every job, and their ticks | The email ID, so it is not read again |
| A job is deleted | Its requirements and its runs (set in task 14) and its listed emails (set in task 22) with its left-out subjects (set in task 24), the text of their files (set in task 26) and its candidates (set in task 29). The rest is decided by the task that builds deleting | Its rows in `ai_calls`, with the job left empty: the money was spent, and the company's total must stay true |

## 6. Known trade-off

The email list is kept per job. An email that matches two open jobs is read once for each job and makes two candidate rows. This is accepted for the pilot, where it should be rare.

## 7. Left for later tasks

| Task | Point |
|---|---|
| 32 | The ticks table, and what happens to a candidate's ticks when a newer CV replaces the older one |
| 35, 36 | Whether the score is saved or worked out when shown |
| 45 | How the "last checked" time is used so new mail is picked up once and only once |
| 46 | How HR is told about a new strong candidate |
| 48 | Whether closing a job wipes subject and sender from `job_emails` and keeps only the ID |
| 49 | Whether candidates can be brought from a job that is still open, and whether ticks can be reused for unchanged requirements |

## 8. Housekeeping: `applied_migrations`

A table that is not part of the product's data. It lists every SQL file that was applied: its name and the time. Built in task 6.

- Every SQL file starts by adding its own name. A name is allowed only once, so a file run a second time stops at that line and changes nothing.
- It has no `tenant_id`, because it holds file names only.
- Nobody reaches it through the API, not even the server key. Only Supabase's SQL editor touches it.

## 9. Who may reach the tables

The same three lines go into the SQL file of every table:

1. Row level security is switched on.
2. The browser-side roles (`anon` and `authenticated`) get no rights and no policies.
3. The server role (`service_role`, used by the secret key) gets its rights written out.

Two tables give the server less. On `ai_calls` it may read and add rows, and may not change or delete one, because a row of the cost log is written once. On `job_emails` it may read and add rows, and since task 24 change two columns only, the mark's time and user (`left_out_at`, `left_out_by`). It cannot change a subject, a sender or an ID, and it cannot delete a row, so "nothing changes or deletes a listed email, HR's mark apart" is a rule of the database and not only of the code. On `job_left_out_subjects` it may read, add and delete, and not change a row. Since task 26 the server may also change the four reading columns of a listed email (`reading_status`, `reading_run_id`, `reading_error`, `reading_changed_at`), and since task 30 the two columns of HR's word (`cv_confirmed_at`, `cv_confirmed_by`). On `job_email_files` it may read, add and delete rows, and not change one: a file's text is saved once, and saved anew as a whole when its email is fetched again. On `candidates` it may read, add and change rows, and not delete one: a candidate goes only with its email, its job or its company.

A database function gets the same treatment. There are fourteen.

- **Six for a job's requirements:** `replace_job_requirements` swaps the whole list in one step; `add_job_requirement`, `change_job_requirement` and `remove_job_requirement` are HR's edits; `confirm_job_requirements` opens the job and `reopen_job_requirements` takes it back to a draft. Each locks the job's row and checks where the job stands before it writes.
- **Three that only read, for the list of a job's emails (task 23):** `list_job_email_groups`, `list_job_emails_in_group` and `job_emails_new_since`.
- **Three that write a job's emails (task 24):** `add_job_emails` saves a page of emails from a search, and saves an email already left out when its cleaned subject is a left-out one; `set_job_email_left_out` leaves one email out or puts it back; `set_job_email_group_left_out` does the same for the emails of one line, and remembers or forgets the subject. Each locks the job's row first, so a click and a search that is saving can never cross. Since task 26 the two "Leave out" functions also undo the work on a midway email: its rows in `job_email_files` are deleted and it waits again. A finished email is only hidden by its mark.
- **One for reading a job's emails (task 26):** `save_job_email_reading` is what a work item calls when it is finished with its email. It looks whether the email is still queued for the item's round, saves the email's files and sets its status, as one step; it answers `saved`, or `not_mine` when HR left the email out or the round was stopped in the meantime. Since task 27 (SQL file `20261210150000`) it also takes the status `could_not_read`, with its reason and the files' rows, none of which has text. It locks the job's row first, like the "Leave out" functions, so the two can never cross. Picking a round, stopping one and closing one are plain statements in our code: the rule "one unfinished run of a kind per job" already keeps two clicks from picking the same emails.
- **One for a candidate (task 29):** `save_candidate` is what a work item calls when the AI has read an email's CV and the answer passed the check. It looks whether the email is still fetched for the item's round, looks whether the CV's email address is a candidate of the job already, adds the row or fills it anew, and sets the status of this email and, on a replace, of the older one, as one step. It answers `saved`, `replaced`, `duplicate` or `not_mine`. It locks the job's row first. Marking an email "not a CV" and marking a failure are single statements in our code.

A function is written only where several steps must happen as one; what only reads, or needs one statement, is code (a rule since task 24). Postgres lets everyone run a new function unless told otherwise, so the SQL file of a function takes that right from `public`, `anon` and `authenticated` and gives it to `service_role` only. Each function takes the company's ID and uses it in every statement, and our code calls it only through `forTenant`.

So only our API and worker reach the data. They hold the secret key, which goes past the row rules, and that is why every repository reaches a company table only through the helper `forTenant`, which adds the `tenant_id` filter itself. Deleting a company row removes everything the company owns; deleting a sign-in account removes its member row, never the company.
