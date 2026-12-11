-- Siftmerit, twentieth SQL file: candidates. A CV that was read becomes a
-- candidate of its job, with a fact sheet.
--
-- How to apply: after the go-ahead for this file, paste all of it into the
-- Supabase SQL editor and run it once. It applies completely or not at all.
-- A second run stops at the insert below and changes nothing.
--
-- Apply the nineteenth file first (20261210150000, "an email that could not
-- be read"). This file widens the reading status that file left, so it looks
-- for that file's name and stops with a message when it is missing.
--
-- It adds one table and one function, and allows three more reading
-- statuses. No row is changed, and no function that exists is touched.
--
-- The idea. When a work item has fetched its email and saved the text of its
-- files, an AI model reads that text: is this a CV, and if so, who is the
-- person? The answer is checked by code and saved here as a candidate. Every
-- real CV becomes a candidate, a weak one and a strong one alike: who fits
-- the job is decided later, by the ticks and the score.
--
-- A candidate belongs to one job. A person who applies to two jobs is two
-- candidates, each with the CV they sent for that job, and neither touches
-- the other. There is no row for "a person across jobs".
--
-- The same person twice in one job. Two emails of a job are the same
-- applicant when the CVs in them hold the same email address. The newest CV
-- wins: the candidate's row is filled anew from it, and the older email ends
-- as a duplicate. A CV with no address in its text is never a duplicate.
--
-- What is code and what is a function. Saving a candidate is a function: it
-- is several statements that must happen together or not at all (see
-- save_candidate below). Everything else of this step is a single statement
-- in our code and needs none: marking an email "not a CV", marking a
-- failure, reading the texts, counting, picking a round.
--
-- The two "Leave out" functions are not changed. They undo the work on an
-- email that is midway, and they name the midway statuses: queued, fetched
-- and failed. The three new statuses are not among them, so a "Leave out"
-- only hides such an email and a "Put back" shows it again as it was, which
-- is the rule for every email the product is finished with.

begin;

-- A second run of this file stops here, and nothing below runs.
insert into public.applied_migrations (name) values ('20261211120000_candidates');

-- The nineteenth file must be applied before this one; see the top.
do $$
begin
  if not exists (
    select 1
      from public.applied_migrations
      where name = '20261210150000_job_email_could_not_read'
  ) then
    raise exception 'Apply 20261210150000_job_email_could_not_read.sql first, then this file';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- The reading status of an email, with its three new words.
--
--   waiting         not read yet. Every email starts here, and the next
--                   round picks the oldest of these that are in.
--   queued          picked by a round; its work item is in the queue or
--                   running.
--   fetched         the text of its files is saved, and at least one of them
--                   has text. The same work item goes on to the AI step.
--   failed          its item failed on every try. Not picked by a round
--                   again; HR tries it again.
--   not_in_mailbox  the email was no longer in the mailbox when its item
--                   asked for it. A result, not a failure.
--   could_not_read  the email was fetched, and none of its PDF and Word
--                   files has text. A result, and final.
--   candidate       new: the AI read it as a CV, and a row of candidates
--                   points to it. A result, and final.
--   not_a_cv        new: the AI read it and it is no CV, such as an invoice.
--                   No candidate is made. A result, and final.
--   duplicate       new: a newer CV of the same applicant in this job was
--                   read. A result, and final.
--
--   "Midway" means queued, fetched or failed. Everything else but waiting is
--   "finished".
--
-- reading_error stays the reason of the two statuses that have one, failed
-- and could_not_read. A failed AI step adds two words to the ones the code
-- writes: ai_failed and ai_answer_refused.
-- ---------------------------------------------------------------------------

alter table public.job_emails
  drop constraint job_emails_reading_status,
  add constraint job_emails_reading_status
    check (reading_status in (
      'waiting', 'queued', 'fetched', 'failed', 'not_in_mailbox', 'could_not_read',
      'candidate', 'not_a_cv', 'duplicate'
    ));

-- ---------------------------------------------------------------------------
-- candidates: one row per candidate of one job, with the fact sheet.
--
-- The fact sheet is the same form for every job and every company, and a
-- job's requirements play no part in it. Each box has its own column, so a
-- sort or a filter is a plain question to the database. A box the CV says
-- nothing about is empty (null): the AI does not guess.
--
-- This table holds personal data: nothing of it is ever written to a log or
-- put into a work item.
--
-- The CV's text is not copied here. It stays in job_email_files, the one
-- copy; the row says which email and which of its files the CV is.
--
-- email_id          the email the CV came from. It changes when a newer CV
--                   of the same applicant replaces this one.
-- cv_file_position  which of that email's files is the CV: the file's
--                   position in job_email_files.
-- name              the person's name, as the CV writes it. Never empty.
-- city, country     where the person is, as the CV writes it.
-- total_years       years of work experience, a whole number, counted by the
--                   AI from the dates of the jobs in the CV.
-- present_role      the present or latest job: the title and the employer.
--                   (current_role is a word Postgres keeps for itself.)
-- education         the highest degree.
-- skills            a short list, each in its official name. At most 15.
-- summary           two or three sentences about the person.
-- links             the web addresses written out in the CV. At most 10.
-- email_address     the first email address in the CV's text, in small
--                   letters. Found by code, never by the AI, which does not
--                   see it. It is what makes two CVs the same applicant.
-- phone             the first phone number in the CV's text, as written.
--                   Found by code.
-- created_at        when the candidate was first saved.
-- updated_at        when the row was last filled: at first, or when a newer
--                   CV replaced the older one.
--
-- Deleting an email's row removes its candidate, and so does deleting its
-- job or its company.
-- ---------------------------------------------------------------------------

create table public.candidates (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  job_id uuid not null,
  email_id uuid not null,
  cv_file_position smallint not null check (cv_file_position between 1 and 10),
  name text not null check (char_length(name) between 1 and 200),
  city text check (char_length(city) between 1 and 100),
  country text check (char_length(country) between 1 and 100),
  total_years smallint check (total_years between 0 and 60),
  present_role text check (char_length(present_role) between 1 and 200),
  education text check (char_length(education) between 1 and 300),
  skills text[] not null default '{}' check (cardinality(skills) <= 15),
  summary text check (char_length(summary) between 1 and 1000),
  links text[] not null default '{}' check (cardinality(links) <= 10),
  email_address text check (
    char_length(email_address) between 3 and 320 and email_address = lower(email_address)
  ),
  phone text check (char_length(phone) between 1 and 40),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  -- The email must be an email of the same company.
  constraint candidates_email foreign key (tenant_id, email_id)
    references public.job_emails (tenant_id, id)
    on delete cascade,

  -- The job must be a job of the same company.
  constraint candidates_job foreign key (tenant_id, job_id)
    references public.jobs (tenant_id, id)
    on delete cascade,

  -- An email gives one candidate.
  constraint candidates_email_once unique (email_id)
);

-- One email address once per job: the database's own guard that the same
-- applicant is never two candidates of a job. A candidate without an address
-- is not held to it.
create unique index candidates_address_once_per_job
  on public.candidates (tenant_id, job_id, email_address)
  where email_address is not null;

alter table public.candidates enable row level security;

revoke all on table public.candidates from anon, authenticated;

-- The server may read rows, and add and change them through the function
-- below, which runs with the caller's rights. It may not delete one: a
-- candidate goes only with its email, its job or its company.
grant select, insert, update
  on table public.candidates
  to service_role;

-- ---------------------------------------------------------------------------
-- save_candidate: the AI read an email's CV, the answer passed the check by
-- code, and the result is saved.
--
-- Why a function: it does several things that must happen together or not
-- at all. It looks whether the email is still the item's, looks whether the
-- applicant is a candidate of the job already, adds the row or fills it
-- anew, and sets the status of this email and, when it replaces an older CV,
-- of the older email. As separate statements, a program that dies between
-- the row and the status would leave a candidate whose email is read a
-- second time and then marked as a duplicate of itself. And the job's row is
-- locked first, as in the "Leave out" functions: a "Leave out" click cannot
-- land in between, and two items that read the two emails of one applicant
-- at the same moment come one after the other.
--
-- p_run_id            the round the item belongs to.
-- p_email_id          the row's ID in job_emails.
-- p_cv_file_position  which of the email's files is the CV.
-- p_facts             the fact sheet: name, city, country, total_years,
--                     present_role, education, summary, email_address and
--                     phone as values, skills and links as lists. A box
--                     that is empty is left out or null.
--
-- It answers one word:
--   saved      a new candidate; the email is "candidate".
--   replaced   the applicant was a candidate already, from an older email.
--              The row is filled anew from this one and points to it; this
--              email is "candidate" and the older one "duplicate".
--   duplicate  the applicant is a candidate already, from an email that is
--              newer, or as old. The row stays; this email is "duplicate".
--   not_mine   the email is not fetched for this round any more: HR left it
--              out, or the item ran a second time after it had saved.
--              Nothing is changed.
--
-- "Newer" is by the time the mailbox received the email.
--
-- It is safe to run twice: the second run finds the email no longer fetched
-- and answers not_mine.
-- ---------------------------------------------------------------------------

create function public.save_candidate(
  p_tenant_id uuid,
  p_job_id uuid,
  p_run_id uuid,
  p_email_id uuid,
  p_cv_file_position integer,
  p_facts jsonb
)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_received timestamptz;
  v_address text := nullif(lower(p_facts ->> 'email_address'), '');
  v_old_id uuid;
  v_old_email_id uuid;
  v_old_received timestamptz;
begin
  perform 1
    from public.jobs
    where tenant_id = p_tenant_id and id = p_job_id
    for update;

  if not found then
    return 'not_mine';
  end if;

  select received_at
    into v_received
    from public.job_emails
    where tenant_id = p_tenant_id and job_id = p_job_id and id = p_email_id
      and reading_run_id = p_run_id
      and reading_status = 'fetched'
      and left_out_at is null;

  if not found then
    return 'not_mine';
  end if;

  -- Is the applicant a candidate of this job already?
  if v_address is not null then
    select c.id, c.email_id, e.received_at
      into v_old_id, v_old_email_id, v_old_received
      from public.candidates c
      join public.job_emails e
        on e.tenant_id = c.tenant_id and e.id = c.email_id
      where c.tenant_id = p_tenant_id and c.job_id = p_job_id
        and c.email_address = v_address;
  end if;

  -- Yes, from an email that is newer or as old: this one is the duplicate.
  if v_old_id is not null and v_old_received >= v_received then
    update public.job_emails
      set reading_status = 'duplicate', reading_changed_at = now()
      where tenant_id = p_tenant_id and id = p_email_id;
    return 'duplicate';
  end if;

  -- Yes, from an older email: the row is filled anew from this one, and the
  -- older email becomes the duplicate.
  if v_old_id is not null then
    update public.candidates
      set email_id = p_email_id,
          cv_file_position = p_cv_file_position,
          name = p_facts ->> 'name',
          city = nullif(p_facts ->> 'city', ''),
          country = nullif(p_facts ->> 'country', ''),
          total_years = (p_facts ->> 'total_years')::smallint,
          present_role = nullif(p_facts ->> 'present_role', ''),
          education = nullif(p_facts ->> 'education', ''),
          skills = array(select jsonb_array_elements_text(coalesce(p_facts -> 'skills', '[]'::jsonb))),
          summary = nullif(p_facts ->> 'summary', ''),
          links = array(select jsonb_array_elements_text(coalesce(p_facts -> 'links', '[]'::jsonb))),
          email_address = v_address,
          phone = nullif(p_facts ->> 'phone', ''),
          updated_at = now()
      where tenant_id = p_tenant_id and id = v_old_id;

    update public.job_emails
      set reading_status = 'duplicate', reading_changed_at = now()
      where tenant_id = p_tenant_id and id = v_old_email_id;

    update public.job_emails
      set reading_status = 'candidate', reading_changed_at = now()
      where tenant_id = p_tenant_id and id = p_email_id;

    return 'replaced';
  end if;

  insert into public.candidates (
    tenant_id, job_id, email_id, cv_file_position,
    name, city, country, total_years, present_role, education,
    skills, summary, links, email_address, phone
  )
  values (
    p_tenant_id,
    p_job_id,
    p_email_id,
    p_cv_file_position,
    p_facts ->> 'name',
    nullif(p_facts ->> 'city', ''),
    nullif(p_facts ->> 'country', ''),
    (p_facts ->> 'total_years')::smallint,
    nullif(p_facts ->> 'present_role', ''),
    nullif(p_facts ->> 'education', ''),
    array(select jsonb_array_elements_text(coalesce(p_facts -> 'skills', '[]'::jsonb))),
    nullif(p_facts ->> 'summary', ''),
    array(select jsonb_array_elements_text(coalesce(p_facts -> 'links', '[]'::jsonb))),
    v_address,
    nullif(p_facts ->> 'phone', '')
  );

  update public.job_emails
    set reading_status = 'candidate', reading_changed_at = now()
    where tenant_id = p_tenant_id and id = p_email_id;

  return 'saved';
end;
$$;

-- Postgres lets everyone run a new function unless told otherwise.
revoke all
  on function public.save_candidate (uuid, uuid, uuid, uuid, integer, jsonb)
  from public, anon, authenticated;

grant execute
  on function public.save_candidate (uuid, uuid, uuid, uuid, integer, jsonb)
  to service_role;

commit;
