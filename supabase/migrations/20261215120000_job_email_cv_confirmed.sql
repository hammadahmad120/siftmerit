-- Siftmerit, twenty-first SQL file: HR's word that an email holds a CV.
--
-- How to apply: after the go-ahead for this file, paste all of it into the
-- Supabase SQL editor and run it once. It applies completely or not at all.
-- A second run stops at the insert below and changes nothing.
--
-- Apply the twentieth file first (20261211120000, "candidates"). This file
-- is for the status "not a CV" that file made, so it looks for that file's
-- name and stops with a message when it is missing.
--
-- It adds two columns to job_emails and gives the server the right to set
-- them. No table, no function, and no row is changed: both columns start
-- empty on every email.
--
-- The idea. The AI reads the files of an email and sometimes says "not a
-- CV" of a real CV: a CV with an unusual look, or a very short one. Such an
-- email stands on the "Not a CV" list of the CV reading step, and only HR
-- can tell that it is an applicant. HR's click on "Read it anyway" writes
-- the mark below on the email and has it read once more. The reading code
-- sees the mark and tells the AI that a person says one of the files is a
-- CV; an answer "not a CV" is then not taken.
--
-- The mark stays on the email. So when that reading fails and HR tries the
-- email again, or leaves it out and puts it back, it is still read as a CV.
--
-- What is code and what is a function. The click is one statement: it marks
-- the email as queued for a round and writes the mark with it, only while
-- the email is still "not a CV". One statement is all or nothing by itself,
-- so no function is needed.

begin;

-- A second run of this file stops here, and nothing below runs.
insert into public.applied_migrations (name) values ('20261215120000_job_email_cv_confirmed');

-- The twentieth file must be applied before this one; see the top.
do $$
begin
  if not exists (
    select 1
      from public.applied_migrations
      where name = '20261211120000_candidates'
  ) then
    raise exception 'Apply 20261211120000_candidates.sql first, then this file';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- The mark on an email.
--
-- cv_confirmed_at  when HR said "this is a CV" with "Read it anyway". Empty
--                  on every email HR never said it of.
-- cv_confirmed_by  the user who clicked. It becomes empty when that user's
--                  account is removed; the mark itself stays.
-- ---------------------------------------------------------------------------

alter table public.job_emails
  add column cv_confirmed_at timestamptz,
  add column cv_confirmed_by uuid references auth.users (id) on delete set null;

-- The server may set the mark of a listed email. It can already change the
-- email's reading status and its "left out" mark, and still nothing else of
-- it: not its subject, not its sender, not its time. It cannot delete one.
grant update (cv_confirmed_at, cv_confirmed_by)
  on table public.job_emails
  to service_role;

commit;
