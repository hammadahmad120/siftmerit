-- Siftmerit, nineteenth SQL file: an email that could not be read.
--
-- How to apply: after the go-ahead for this file, paste all of it into the
-- Supabase SQL editor and run it once. It applies completely or not at all.
-- A second run stops at the insert below and changes nothing.
--
-- Apply the eighteenth file first (20261210120000, "reading a job's
-- emails"). This file changes the reading status that file made, and makes
-- its function anew, so it looks for that file's name and stops with a
-- message when it is missing.
--
-- It adds no table and no column. It allows one more reading status, widens
-- one rule of job_emails, and makes one function anew. No row is changed: an
-- email that was fetched before this file keeps its status, and gets the
-- check when it is fetched again.
--
-- The idea. When a work item has fetched its email, our code looks at the
-- email's PDF and Word files before it saves them: does at least one of
-- them have text? If yes, the email is saved as fetched, as before, and the
-- later steps carry it on. If no, the product is finished with the email:
-- it is saved as could_not_read, with the reason as a short word, and HR
-- finds it on the "could not be read" list and opens the original in the
-- mailbox. Nothing reads such an email a second time.
--
-- What is code and what is a function. The check itself is code: it needs no
-- database. The save was a function already, because the files and the
-- status must not be split; it now takes the new status too.
--
-- The two "Leave out" functions are not changed. They undo the work on an
-- email that is midway, and they name the midway statuses: queued, fetched
-- and failed. could_not_read is not among them, so a "Leave out" only hides
-- such an email and a "Put back" shows it again as it was, which is the rule
-- for every email the product is finished with.

begin;

-- A second run of this file stops here, and nothing below runs.
insert into public.applied_migrations (name) values ('20261210150000_job_email_could_not_read');

-- The eighteenth file must be applied before this one; see the top.
do $$
begin
  if not exists (
    select 1
      from public.applied_migrations
      where name = '20261210120000_job_email_reading'
  ) then
    raise exception 'Apply 20261210120000_job_email_reading.sql first, then this file';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- The reading status of an email, with its new word.
--
--   waiting         not read yet. Every email starts here, and the next
--                   round picks the oldest of these that are in.
--   queued          picked by a round; its work item is in the queue or
--                   running.
--   fetched         the text of its files is saved, and at least one of them
--                   has text. The next tasks carry the email on.
--   failed          its item failed on every try. Not picked by a round
--                   again; HR tries it again.
--   not_in_mailbox  the email was no longer in the mailbox when its item
--                   asked for it. A result, not a failure.
--   could_not_read  new: the email was fetched, and none of its PDF and Word
--                   files has text. A result, and final: no second try.
--
--   "Midway" means queued, fetched or failed. "Finished" is not_in_mailbox
--   and could_not_read.
--
-- reading_error     was "why the email failed". It is now the reason of both
--                   statuses that have one, as a short fixed word from the
--                   code:
--                     failed          why the fetch failed
--                     could_not_read  why no file could be read:
--                       no_text  no text in the file, such as a scanned page
--                       broken   the file could not be read as its kind
--                       too_big  the file is over the mail reader's size limit
--                       no_file  the email has no PDF and no Word file
--                   The column keeps its name.
-- ---------------------------------------------------------------------------

alter table public.job_emails
  drop constraint job_emails_reading_status,
  add constraint job_emails_reading_status
    check (reading_status in (
      'waiting', 'queued', 'fetched', 'failed', 'not_in_mailbox', 'could_not_read'
    )),

  -- A failed email and one that could not be read say why, and no other
  -- email carries a reason.
  drop constraint job_emails_reading_error_set,
  add constraint job_emails_reading_error_set
    check ((reading_status in ('failed', 'could_not_read')) = (reading_error is not null));

-- ---------------------------------------------------------------------------
-- save_job_email_reading: a work item is finished with its email, and says
-- how it ended. Made anew, under the same name and with the same things to
-- take, so it keeps the rights it has.
--
-- Why a function: it does several things that must happen together or not
-- at all. It looks whether the email still belongs to the item's round,
-- saves the email's files, and sets its status. As separate statements, a
-- "Leave out" click could land between them, and the text of an email HR
-- had just left out would stay saved. Here the job's row is locked first,
-- as in the "Leave out" functions, so the two can never cross: the one that
-- comes second sees what the first one did.
--
-- New in this file: the status could_not_read. Its files are saved like
-- those of a fetched email: none of them has text, and each row says why.
--
-- p_run_id    the round the item belongs to.
-- p_email_id  the row's ID in job_emails.
-- p_status    how it ended: fetched, could_not_read, failed or
--             not_in_mailbox.
-- p_error     for failed and could_not_read: the reason, a short fixed
--             word. Otherwise ignored.
-- p_files     for fetched and could_not_read: a list of files, each with
--             file_name, file_kind, size_bytes, text, text_cut and
--             no_text_reason. Their order is their position. Otherwise
--             ignored.
--
-- It answers one word:
--   saved     the status is set, and the files are saved
--   not_mine  the email is not queued for this round any more: HR left it
--             out, the round was stopped, or the item ran a second time
--             after it had saved. Nothing is changed.
--
-- It is safe to run twice: the second run finds the email no longer queued
-- and answers not_mine. Files an earlier fetch of the email left behind are
-- removed before the new ones are saved.
-- ---------------------------------------------------------------------------

create or replace function public.save_job_email_reading(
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
  if p_status not in ('fetched', 'could_not_read', 'failed', 'not_in_mailbox') then
    raise exception 'save_job_email_reading: % is not a status an item can end with', p_status;
  end if;
  if p_status in ('failed', 'could_not_read') and (p_error is null or p_error = '') then
    raise exception 'save_job_email_reading: a % email needs a reason', p_status;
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

  if p_status in ('fetched', 'could_not_read') then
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
        reading_error = case when p_status in ('failed', 'could_not_read') then p_error end,
        reading_changed_at = now()
    where tenant_id = p_tenant_id and job_id = p_job_id and id = p_email_id;

  return 'saved';
end;
$$;

commit;
