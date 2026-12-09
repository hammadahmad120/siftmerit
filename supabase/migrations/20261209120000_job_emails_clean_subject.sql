-- Siftmerit, thirteenth SQL file: the cleaned subject of a listed email.
--
-- How to apply: after the go-ahead for this file, paste all of it into the
-- Supabase SQL editor and run it once. It applies completely or not at all.
-- A second run stops at the insert below and changes nothing.
--
-- It deletes the emails listed so far, adds one column to job_emails and one
-- index. Nobody's rights change.
--
-- After it: click "Search again" on a job's Applications page. The search
-- lists the job's emails anew, each with its cleaned subject.

begin;

-- A second run of this file stops here, and nothing below runs.
insert into public.applied_migrations (name) values ('20261209120000_job_emails_clean_subject');

-- ---------------------------------------------------------------------------
-- The emails listed so far are removed.
--
-- Why: the new column below must hold a value in every row, and that value
-- is worked out by our code (the function `cleanSubject` in packages/core),
-- not by a formula the database could apply. Writing the same rule a second
-- time here, in SQL, would give two copies that can disagree.
--
-- What is lost: nothing that the mailbox does not give again. On the day
-- this file was written the table held only the test company's rows, the
-- emails of the test set. A job keeps its mailbox (jobs.mailbox_address) and
-- its finished searches (work_runs), and the next search lists its emails
-- again.
--
-- This is the SQL editor's own delete. The server still has no right to
-- delete a row of this table.
-- ---------------------------------------------------------------------------

delete from public.job_emails;

-- ---------------------------------------------------------------------------
-- clean_subject: the email's subject after cleaning. Emails of a job with
-- the same cleaned subject are shown as one line with a count, such as
-- "Application for AI Engineer, 20 emails".
--
-- The mail search fills it when it saves the row. The rule, in short: "Re:",
-- "Fwd:" and "Fw:" at the front are cut, capital letters and extra spaces do
-- not count, and the sender's own name after the last "-" or ":" is cut. The
-- one place that holds the rule is packages/core/src/mail-search/
-- clean-subject.ts.
--
-- It can be empty: an email with no subject has an empty cleaned subject.
-- It is never longer than the subject it was made from.
--
-- When the rule changes, the rows saved before keep the old result until
-- they are cleaned again.
-- ---------------------------------------------------------------------------

alter table public.job_emails
  add column clean_subject text not null
    check (char_length(clean_subject) <= 1000);

-- For "the lines of this job, with counts" and "the emails of this line".
create index idx_job_emails_job_clean_subject
  on public.job_emails (tenant_id, job_id, clean_subject);

commit;
