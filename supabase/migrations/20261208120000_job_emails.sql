-- Siftmerit, eleventh SQL file: the job_emails table, the mailbox a job's
-- list came from, and a note on a finished run.
--
-- How to apply: after the go-ahead for this file, paste all of it into the
-- Supabase SQL editor and run it once. It applies completely or not at all.
-- A second run stops at the insert below and changes nothing.
--
-- Who may reach the new table: only the server (the secret key, which uses
-- the database role `service_role`). The browser-side roles `anon` and
-- `authenticated` get no rights and no policies.

begin;

-- A second run of this file stops here, and nothing below runs.
insert into public.applied_migrations (name) values ('20261208120000_job_emails');

-- ---------------------------------------------------------------------------
-- job_emails: the one list of emails of a job. A mail search adds one row for
-- every email it finds, before HR chooses anything. Every later step works on
-- these rows: the subject groups are counted from them, HR's pick is marked
-- on them, and the worker fetches an email by the ID kept here.
--
-- A search only adds. It never changes or deletes a row, so a second search
-- adds only the emails that are new.
--
-- message_id  the mailbox's own ID of the email (Gmail's message ID). It
--             exists only in the mailbox the email was listed from; see
--             jobs.mailbox_address below.
-- subject     the email's subject, cut at 1,000 characters by the code.
-- sender      who sent it, as the mailbox gives it, for example
--             "Ali Khan <ali@example.com>". Cut at 500 characters.
-- received_at when the mailbox received the email. Gmail sets this time and
--             the sender cannot change it, so "who applied first" does not
--             depend on the applicant's own clock.
-- listed_at   when our search saved the row.
--
-- Never kept here: the email's text, its short preview, its files or their
-- names.
--
-- Deleting a job removes its rows. Deleting a company removes them too.
-- Columns that later steps need (picked by HR, the status, the skip reason)
-- are added by the tasks that first use them.
-- ---------------------------------------------------------------------------

create table public.job_emails (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  job_id uuid not null,
  message_id text not null check (char_length(message_id) between 1 and 200),
  subject text not null check (char_length(subject) <= 1000),
  sender text not null check (char_length(sender) <= 500),
  received_at timestamptz not null,
  listed_at timestamptz not null default now(),

  -- The job must be a job of the same company.
  constraint job_emails_job foreign key (tenant_id, job_id)
    references public.jobs (tenant_id, id)
    on delete cascade,

  -- The same email once per job. This is what makes a second search, and a
  -- work item that runs twice, add nothing twice: the insert skips a row
  -- that is already there.
  constraint job_emails_once_per_job unique (job_id, message_id),

  -- A row's ID is already unique by itself. This second rule exists so that
  -- a later table (applications) can point at an email together with its
  -- company, as this table does with a job.
  constraint job_emails_tenant_and_id unique (tenant_id, id)
);

-- For "how many emails does this job have" and, from the task that fetches
-- them, "the emails of this job, oldest first".
create index idx_job_emails_job_received
  on public.job_emails (tenant_id, job_id, received_at);

-- ---------------------------------------------------------------------------
-- Row rules on, no door for the browser-side roles, written-out rights for
-- the server.
--
-- The server may read rows and add rows, and nothing else. So "a search never
-- changes or deletes a row" is a rule of the database too, not only of the
-- code. The task that first marks a row gives the right to change one.
-- (Removing a job still removes its rows: that is done by the database
-- itself, not with the server's rights.)
-- ---------------------------------------------------------------------------

alter table public.job_emails enable row level security;

revoke all on table public.job_emails from anon, authenticated;

grant select, insert
  on table public.job_emails
  to service_role;

-- ---------------------------------------------------------------------------
-- jobs.mailbox_address: the mailbox a job's list of emails came from. Empty
-- until the job's first search has saved a row.
--
-- The IDs in job_emails exist only in that one mailbox. A later search of
-- the job runs only while the company's connected mailbox has this address;
-- with another mailbox connected it is refused, so one job never mixes the
-- emails of two mailboxes.
-- ---------------------------------------------------------------------------

alter table public.jobs
  add column mailbox_address text
    check (char_length(mailbox_address) between 3 and 320);

-- ---------------------------------------------------------------------------
-- work_runs.note: a short fixed word about how a run that ended well ended,
-- for something HR should know. Empty for most runs. The list of words lives
-- in the code, as the kinds and the error words do. The first one:
--
--   list_capped  a mail search stopped at its limit of emails, and more
--                emails match than were listed
-- ---------------------------------------------------------------------------

alter table public.work_runs
  add column note text;

commit;
