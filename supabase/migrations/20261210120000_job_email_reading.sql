-- Siftmerit, eighteenth SQL file: reading a job's emails. Every listed email
-- gets a reading status, and the text of its files gets a table.
--
-- How to apply: after the go-ahead for this file, paste all of it into the
-- Supabase SQL editor and run it once. It applies completely or not at all.
-- A second run stops at the insert below and changes nothing.
--
-- Apply the seventeenth file first (20261209160000, "left out only while the
-- whole line is left out"). Both files make the same two "Leave out"
-- functions anew. Applied after this one, the seventeenth would put back its
-- own form of them, without the undo that this file adds. So this file looks
-- for the seventeenth's name and stops with a message when it is missing.
--
-- It adds four columns to job_emails, one table, one function, and makes the
-- two "Leave out" functions anew. No listed email is deleted: the emails
-- listed so far get the reading status "waiting".
--
-- The idea. HR clicks "Start reading" and the product reads the emails that
-- are in, in rounds of 50, oldest first. A round is a row in work_runs (kind
-- cv_reading) and one work item per email. An item fetches its email from
-- the mailbox and saves the text of its PDF and Word files here. Later tasks
-- add their steps to the same item (the free checks, the AI call), and their
-- statuses to the list below.
--
-- What is code and what is a function. Picking a round, stopping one and
-- closing one are plain statements in our code: the rule "one unfinished run
-- of a kind per job", which work_runs has had since its third file, already
-- keeps two clicks from picking the same emails. One thing must be one step
-- and is a function: saving an email's files and setting its status. And the
-- two "Leave out" functions, which exist already, now also undo the work on
-- an email that is midway.

begin;

-- A second run of this file stops here, and nothing below runs.
insert into public.applied_migrations (name) values ('20261210120000_job_email_reading');

-- The seventeenth file must be applied before this one; see the top.
do $$
begin
  if not exists (
    select 1
      from public.applied_migrations
      where name = '20261209160000_job_email_left_out_whole_line'
  ) then
    raise exception 'Apply 20261209160000_job_email_left_out_whole_line.sql first, then this file';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- work_runs: a run's ID is already unique by itself. This second rule exists
-- so that an email can point at its round together with its company, as
-- other tables do with a job.
-- ---------------------------------------------------------------------------

alter table public.work_runs
  add constraint work_runs_tenant_and_id unique (tenant_id, id);

-- ---------------------------------------------------------------------------
-- The reading status of an email.
--
-- reading_status      how far the reading of this email got:
--
--   waiting         not read yet. Every email starts here, and the next
--                   round picks the oldest of these that are in.
--   queued          picked by a round; its work item is in the queue or
--                   running.
--   fetched         the text of its files is saved. In this task an item
--                   ends here; the next tasks carry the email on.
--   failed          its item failed on every try. Not picked by a round
--                   again; HR tries it again.
--   not_in_mailbox  the email was no longer in the mailbox when its item
--                   asked for it. A result, not a failure: no second try
--                   can bring it back.
--
--   "Midway" means queued, fetched or failed: work was done or started, and
--   the product is not finished with the email. "Finished" is, so far, only
--   not_in_mailbox. The two "Leave out" functions below treat the two
--   differently.
--
-- reading_run_id      the round (a row of work_runs) that picked the email
--                     last. Empty while the email is waiting.
-- reading_error       why the email failed, as a short fixed word from the
--                     code. Set exactly when the status is failed.
-- reading_changed_at  when the status last changed. Empty for an email that
--                     was never picked.
-- ---------------------------------------------------------------------------

alter table public.job_emails
  add column reading_status text not null default 'waiting'
    constraint job_emails_reading_status
      check (reading_status in ('waiting', 'queued', 'fetched', 'failed', 'not_in_mailbox')),
  add column reading_run_id uuid,
  add column reading_error text,
  add column reading_changed_at timestamptz,

  -- The round must be a run of the same company.
  add constraint job_emails_reading_run foreign key (tenant_id, reading_run_id)
    references public.work_runs (tenant_id, id),

  -- A waiting email belongs to no round, and every other email to one.
  add constraint job_emails_reading_round_set
    check ((reading_status = 'waiting') = (reading_run_id is null)),

  -- A failed email says why, and no other email carries a reason.
  add constraint job_emails_reading_error_set
    check ((reading_status = 'failed') = (reading_error is not null));

-- The server may change the reading columns of a listed email, beside its
-- "left out" mark, and still nothing else of it.
grant update (reading_status, reading_run_id, reading_error, reading_changed_at)
  on table public.job_emails
  to service_role;

-- For "the oldest emails of this job that are in and waiting": what a round
-- picks.
create index idx_job_emails_waiting
  on public.job_emails (tenant_id, job_id, received_at, id)
  where reading_status = 'waiting' and left_out_at is null;

-- For "the emails of this round", and "is any of them still queued".
create index idx_job_emails_reading_run
  on public.job_emails (tenant_id, reading_run_id)
  where reading_run_id is not null;

-- ---------------------------------------------------------------------------
-- job_email_files: the text of an email's PDF and Word files, one row per
-- file. Only text is kept, never a file: HR opens the original in the
-- mailbox. Other files of an email, such as the picture in a signature, get
-- no row. The email's own message text is not kept anywhere.
--
-- This is the first table that holds what a CV says. It is personal data:
-- nothing of it is ever written to a log or put into a work item.
--
-- Which of an email's files is the CV is not decided here. Every PDF and
-- Word file is kept on its own, and a later step chooses.
--
-- position        the file's place among the email's kept files, from 1.
-- file_name       the file's name, cut at 255 characters by the code.
-- file_kind       pdf or docx.
-- size_bytes      the file's size as the mailbox gives it.
-- text            the file's text, at most 100,000 characters: the mail
--                 reader cuts a longer one. Empty when there is none.
-- text_cut        the text was cut at that length.
-- no_text_reason  why there is no text, as a fixed word:
--                   no_text  the file holds no text, such as a scanned page
--                   broken   the file could not be read as its kind
--                   too_big  the file is over the mail reader's size limit
--                 Exactly one of text and no_text_reason is set.
-- saved_at        when the row was saved.
--
-- Deleting an email's row removes its files, and so does deleting its job or
-- its company.
-- ---------------------------------------------------------------------------

create table public.job_email_files (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  job_id uuid not null,
  email_id uuid not null,
  position smallint not null check (position between 1 and 10),
  file_name text not null check (char_length(file_name) <= 255),
  file_kind text not null check (file_kind in ('pdf', 'docx')),
  size_bytes bigint not null check (size_bytes >= 0),
  text text check (char_length(text) between 1 and 100000),
  text_cut boolean not null default false,
  no_text_reason text check (no_text_reason in ('no_text', 'broken', 'too_big')),
  saved_at timestamptz not null default now(),

  -- The email must be an email of the same company.
  constraint job_email_files_email foreign key (tenant_id, email_id)
    references public.job_emails (tenant_id, id)
    on delete cascade,

  -- The job must be a job of the same company.
  constraint job_email_files_job foreign key (tenant_id, job_id)
    references public.jobs (tenant_id, id)
    on delete cascade,

  -- One row per file of an email.
  constraint job_email_files_once unique (email_id, position),

  constraint job_email_files_text_or_reason
    check ((text is null) <> (no_text_reason is null)),

  -- A text that was not kept cannot have been cut.
  constraint job_email_files_cut_has_text
    check (not text_cut or text is not null)
);

alter table public.job_email_files enable row level security;

revoke all on table public.job_email_files from anon, authenticated;

-- The server may read rows, and add and delete them through the functions
-- below, which run with the caller's rights. It may not change a row: a
-- file's text is saved once, and saved anew as a whole when its email is
-- fetched again.
grant select, insert, delete
  on table public.job_email_files
  to service_role;

-- ---------------------------------------------------------------------------
-- save_job_email_reading: a work item is finished with its email, and says
-- how it ended.
--
-- Why a function: it does several things that must happen together or not
-- at all. It looks whether the email still belongs to the item's round,
-- saves the email's files, and sets its status. As separate statements, a
-- "Leave out" click could land between them, and the text of an email HR
-- had just left out would stay saved. Here the job's row is locked first,
-- as in the "Leave out" functions, so the two can never cross: the one that
-- comes second sees what the first one did.
--
-- p_run_id    the round the item belongs to.
-- p_email_id  the row's ID in job_emails.
-- p_status    how it ended: fetched, failed or not_in_mailbox.
-- p_error     for failed: the reason, a short fixed word. Otherwise ignored.
-- p_files     for fetched: a list of files, each with file_name, file_kind,
--             size_bytes, text, text_cut and no_text_reason. Their order is
--             their position. Otherwise ignored.
--
-- It answers one word:
--   saved     the status is set, and for fetched the files are saved
--   not_mine  the email is not queued for this round any more: HR left it
--             out, the round was stopped, or the item ran a second time
--             after it had saved. Nothing is changed.
--
-- It is safe to run twice: the second run finds the email no longer queued
-- and answers not_mine. Files an earlier fetch of the email left behind are
-- removed before the new ones are saved.
-- ---------------------------------------------------------------------------

create function public.save_job_email_reading(
  p_tenant_id uuid,
  p_job_id uuid,
  p_run_id uuid,
  p_email_id uuid,
  p_status text,
  p_error text,
  p_files jsonb
)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if p_status not in ('fetched', 'failed', 'not_in_mailbox') then
    raise exception 'save_job_email_reading: % is not a status an item can end with', p_status;
  end if;
  if p_status = 'failed' and (p_error is null or p_error = '') then
    raise exception 'save_job_email_reading: a failed email needs a reason';
  end if;

  perform 1
    from public.jobs
    where tenant_id = p_tenant_id and id = p_job_id
    for update;

  if not found then
    return 'not_mine';
  end if;

  perform 1
    from public.job_emails
    where tenant_id = p_tenant_id and job_id = p_job_id and id = p_email_id
      and reading_run_id = p_run_id
      and reading_status = 'queued'
      and left_out_at is null;

  if not found then
    return 'not_mine';
  end if;

  delete from public.job_email_files
    where tenant_id = p_tenant_id and email_id = p_email_id;

  if p_status = 'fetched' then
    insert into public.job_email_files (
      tenant_id, job_id, email_id, position,
      file_name, file_kind, size_bytes, text, text_cut, no_text_reason
    )
    select
      p_tenant_id,
      p_job_id,
      p_email_id,
      f.place,
      f.value ->> 'file_name',
      f.value ->> 'file_kind',
      (f.value ->> 'size_bytes')::bigint,
      f.value ->> 'text',
      coalesce((f.value ->> 'text_cut')::boolean, false),
      f.value ->> 'no_text_reason'
    from jsonb_array_elements(coalesce(p_files, '[]'::jsonb)) with ordinality as f (value, place);
  end if;

  update public.job_emails
    set reading_status = p_status,
        reading_error = case when p_status = 'failed' then p_error end,
        reading_changed_at = now()
    where tenant_id = p_tenant_id and job_id = p_job_id and id = p_email_id;

  return 'saved';
end;
$$;

-- ---------------------------------------------------------------------------
-- set_job_email_left_out: one email is left out, or put back.
--
-- Leaving out one email says nothing about later mail: no subject is
-- remembered. Putting one back ends its line's "left out" for later mail:
-- the email is in again, so the line is no longer left out as a whole, and
-- its subject is forgotten.
--
-- New in this file, for an email whose reading has started:
--   A midway email (queued, fetched or failed) has its work undone when it
--   is left out: its saved files are deleted and it waits again, exactly
--   like an email that was left out before any reading. Its work item, if
--   one is still on its way, finds the email no longer queued and does
--   nothing. A "Put back" makes it an email that waits, and the next round
--   picks it.
--   A finished email (so far: not_in_mailbox) is only hidden by its mark.
--   Nothing of it is deleted, and a "Put back" shows it again as it was.
--
-- p_user_id   the user who clicked.
-- p_email_id  the row's ID in job_emails.
-- p_left_out  true: leave out. false: put back.
--
-- It answers with a small object, as before:
--   result            ok, job_not_found or email_not_found
--   changed           how many emails changed: 1, or 0 when it already was so
--   subject_left_out  whether the email's subject is a left-out subject now
--   total, left_out   the job's emails, and how many of them are left out
-- ---------------------------------------------------------------------------

create or replace function public.set_job_email_left_out(
  p_tenant_id uuid,
  p_job_id uuid,
  p_user_id uuid,
  p_email_id uuid,
  p_left_out boolean
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_subject text;
  v_changed integer;
begin
  perform 1
    from public.jobs
    where tenant_id = p_tenant_id and id = p_job_id
    for update;

  if not found then
    return jsonb_build_object('result', 'job_not_found');
  end if;

  select clean_subject into v_subject
    from public.job_emails
    where tenant_id = p_tenant_id and job_id = p_job_id and id = p_email_id;

  if not found then
    return jsonb_build_object('result', 'email_not_found');
  end if;

  if p_left_out then
    update public.job_emails
      set left_out_at = now(), left_out_by = p_user_id
      where tenant_id = p_tenant_id and job_id = p_job_id and id = p_email_id
        and left_out_at is null;
    get diagnostics v_changed = row_count;

    -- The email is left out now. If it is midway, its work is undone: the
    -- files first, then the status that names it as midway.
    delete from public.job_email_files f
      using public.job_emails e
      where e.tenant_id = p_tenant_id and e.job_id = p_job_id and e.id = p_email_id
        and e.left_out_at is not null
        and e.reading_status in ('queued', 'fetched', 'failed')
        and f.tenant_id = e.tenant_id and f.email_id = e.id;

    update public.job_emails
      set reading_status = 'waiting', reading_run_id = null, reading_error = null,
          reading_changed_at = now()
      where tenant_id = p_tenant_id and job_id = p_job_id and id = p_email_id
        and left_out_at is not null
        and reading_status in ('queued', 'fetched', 'failed');
  else
    update public.job_emails
      set left_out_at = null, left_out_by = null
      where tenant_id = p_tenant_id and job_id = p_job_id and id = p_email_id
        and left_out_at is not null;
    get diagnostics v_changed = row_count;

    -- This email is in now, whether it was put back just now or was in
    -- already. So not every email with its subject is left out: forget it.
    delete from public.job_left_out_subjects
      where tenant_id = p_tenant_id and job_id = p_job_id and clean_subject = v_subject;
  end if;

  return jsonb_build_object(
    'result', 'ok',
    'changed', v_changed,
    'subject_left_out', exists (
      select 1
        from public.job_left_out_subjects
        where tenant_id = p_tenant_id and job_id = p_job_id and clean_subject = v_subject
    ),
    'total', (
      select count(*) from public.job_emails
        where tenant_id = p_tenant_id and job_id = p_job_id
    ),
    'left_out', (
      select count(*) from public.job_emails
        where tenant_id = p_tenant_id and job_id = p_job_id and left_out_at is not null
    )
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- set_job_email_group_left_out: the emails of one line are left out, or put
-- back.
--
-- With a word in the search box a line shows, and counts, only its emails
-- that match the word. The click acts on those: p_pattern is that word as a
-- search pattern, made by our code (the same code makes it for the list, so
-- the click and the list match the same emails). With no word it is empty,
-- and the click acts on the whole line.
--
-- When the subject is remembered follows one rule, the same with or without
-- a word, and it looks at every email with the subject, not only at the
-- ones that match:
--   after a "Leave out": remembered when none of them is in any more.
--     Typing "invoice" and leaving out the line of three invoices blocks
--     next week's invoice too; taking two emails out of a line of 21 blocks
--     nothing.
--   after a "Put back": forgotten when one of them is in. A "Put back" that
--     matched no email leaves everything as it was.
--
-- "Put back" brings back every left-out email it acts on, also one that HR
-- had left out singly before.
--
-- New in this file: the emails a "Leave out" acts on that are midway
-- (queued, fetched or failed) have their work undone, as in the function
-- above. A finished email is only hidden.
--
-- p_group_key  the line's cleaned subject.
-- p_pattern    the search pattern, such as %farhan%, or null.
-- The answer is the same small object as above, without email_not_found: a
-- key no line has changes nothing.
-- ---------------------------------------------------------------------------

create or replace function public.set_job_email_group_left_out(
  p_tenant_id uuid,
  p_job_id uuid,
  p_user_id uuid,
  p_group_key text,
  p_pattern text,
  p_left_out boolean
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_changed integer;
begin
  perform 1
    from public.jobs
    where tenant_id = p_tenant_id and id = p_job_id
    for update;

  if not found then
    return jsonb_build_object('result', 'job_not_found');
  end if;

  if p_left_out then
    update public.job_emails
      set left_out_at = now(), left_out_by = p_user_id
      where tenant_id = p_tenant_id and job_id = p_job_id
        and clean_subject = p_group_key
        and left_out_at is null
        and (p_pattern is null or subject ilike p_pattern or sender ilike p_pattern);
    get diagnostics v_changed = row_count;

    -- The emails this click acts on are left out now. The midway ones among
    -- them have their work undone: the files first, then the status that
    -- names them as midway.
    delete from public.job_email_files f
      using public.job_emails e
      where e.tenant_id = p_tenant_id and e.job_id = p_job_id
        and e.clean_subject = p_group_key
        and e.left_out_at is not null
        and (p_pattern is null or e.subject ilike p_pattern or e.sender ilike p_pattern)
        and e.reading_status in ('queued', 'fetched', 'failed')
        and f.tenant_id = e.tenant_id and f.email_id = e.id;

    update public.job_emails
      set reading_status = 'waiting', reading_run_id = null, reading_error = null,
          reading_changed_at = now()
      where tenant_id = p_tenant_id and job_id = p_job_id
        and clean_subject = p_group_key
        and left_out_at is not null
        and (p_pattern is null or subject ilike p_pattern or sender ilike p_pattern)
        and reading_status in ('queued', 'fetched', 'failed');

    -- The line has emails, and none of them is in any more: remember it.
    if exists (
      select 1
        from public.job_emails
        where tenant_id = p_tenant_id and job_id = p_job_id and clean_subject = p_group_key
    ) and not exists (
      select 1
        from public.job_emails
        where tenant_id = p_tenant_id and job_id = p_job_id
          and clean_subject = p_group_key and left_out_at is null
    ) then
      insert into public.job_left_out_subjects (tenant_id, job_id, clean_subject, left_out_by)
        values (p_tenant_id, p_job_id, p_group_key, p_user_id)
        on conflict (job_id, clean_subject) do nothing;
    end if;
  else
    update public.job_emails
      set left_out_at = null, left_out_by = null
      where tenant_id = p_tenant_id and job_id = p_job_id
        and clean_subject = p_group_key
        and left_out_at is not null
        and (p_pattern is null or subject ilike p_pattern or sender ilike p_pattern);
    get diagnostics v_changed = row_count;

    -- One of the line's emails is in: the line is not left out as a whole
    -- any more, so its subject is forgotten.
    if exists (
      select 1
        from public.job_emails
        where tenant_id = p_tenant_id and job_id = p_job_id
          and clean_subject = p_group_key and left_out_at is null
    ) then
      delete from public.job_left_out_subjects
        where tenant_id = p_tenant_id and job_id = p_job_id and clean_subject = p_group_key;
    end if;
  end if;

  return jsonb_build_object(
    'result', 'ok',
    'changed', v_changed,
    'subject_left_out', exists (
      select 1
        from public.job_left_out_subjects
        where tenant_id = p_tenant_id and job_id = p_job_id and clean_subject = p_group_key
    ),
    'total', (
      select count(*) from public.job_emails
        where tenant_id = p_tenant_id and job_id = p_job_id
    ),
    'left_out', (
      select count(*) from public.job_emails
        where tenant_id = p_tenant_id and job_id = p_job_id and left_out_at is not null
    )
  );
end;
$$;

-- Postgres lets everyone run a new function unless told otherwise. The two
-- "Leave out" functions keep the rights they have: they were made anew under
-- the same name, with the same things to take.
revoke all
  on function public.save_job_email_reading (uuid, uuid, uuid, uuid, text, text, jsonb)
  from public, anon, authenticated;

grant execute
  on function public.save_job_email_reading (uuid, uuid, uuid, uuid, text, text, jsonb)
  to service_role;

commit;
