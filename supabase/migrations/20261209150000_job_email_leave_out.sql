-- Siftmerit, sixteenth SQL file: HR leaves emails out of a job's list.
--
-- How to apply: after the go-ahead for this file, paste all of it into the
-- Supabase SQL editor and run it once. It applies completely or not at all.
-- A second run stops at the insert below and changes nothing.
--
-- It adds two columns to job_emails, one table, three functions, and makes
-- the two list functions anew with more columns in their answers. No row is
-- deleted or changed: for the emails listed so far the new columns are
-- empty, and empty means "in".
--
-- Why these three are functions and not code of ours: each one does several
-- steps that must happen together or not at all, such as "mark the emails,
-- then look whether any is still in, then remember the subject". Our code
-- sends the database one statement per request and cannot tie statements
-- together. What needs no such tie is done in our code: the counts for the
-- page, and turning the word HR typed into a search pattern.
--
-- The idea. Every listed email is in from the start, and HR leaves out what
-- does not belong: one email, or a whole line of emails with the same
-- subject. The choice is a mark on the email's row. That mark is the one
-- place that says "in or out": every later step reads it and nothing else.
-- A line that HR left out as a whole is also remembered by its subject, so
-- that later mail with the same subject is saved already marked.

begin;

-- A second run of this file stops here, and nothing below runs.
insert into public.applied_migrations (name) values ('20261209150000_job_email_leave_out');

-- ---------------------------------------------------------------------------
-- The mark on an email.
--
-- left_out_at  when the email was left out. Empty: the email is in.
-- left_out_by  the user who left it out. Empty while the email is in. Also
--              empty for an email that was left out by its subject at the
--              moment a search saved it: no person clicked. And it becomes
--              empty when that user's account is removed.
--
-- "Leave out" deletes nothing. A deleted row would come back as a new email
-- with the next search, and "Put back" needs the row.
-- ---------------------------------------------------------------------------

alter table public.job_emails
  add column left_out_at timestamptz,
  add column left_out_by uuid references auth.users (id) on delete set null;

-- The server may change the mark of a listed email, and nothing else of it:
-- not its subject, not its sender, not its time. It still cannot delete one.
grant update (left_out_at, left_out_by)
  on table public.job_emails
  to service_role;

-- ---------------------------------------------------------------------------
-- job_left_out_subjects: the subjects of the lines HR left out as a whole.
-- One row per job and cleaned subject.
--
-- It is read at one moment only: when a search saves a new email. An email
-- whose cleaned subject is here is saved already left out. Whether an email
-- is in or out is never worked out from this table; that is the mark on the
-- email's own row.
--
-- A subject is here while HR's last word on its line was "leave it out":
-- it is added when a "Leave out" on the line leaves none of its emails in,
-- and removed when none of its emails is left out any more.
--
-- clean_subject  the cleaned subject, as job_emails.clean_subject holds it.
-- left_out_at    when the line was left out.
-- left_out_by    the user who did it. Empty when that account is removed.
-- ---------------------------------------------------------------------------

create table public.job_left_out_subjects (
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  job_id uuid not null,
  clean_subject text not null check (char_length(clean_subject) <= 1000),
  left_out_at timestamptz not null default now(),
  left_out_by uuid references auth.users (id) on delete set null,

  primary key (job_id, clean_subject),

  -- The job must be a job of the same company.
  constraint job_left_out_subjects_job foreign key (tenant_id, job_id)
    references public.jobs (tenant_id, id)
    on delete cascade
);

alter table public.job_left_out_subjects enable row level security;

revoke all on table public.job_left_out_subjects from anon, authenticated;

-- Our code never reaches this table directly, only through the functions
-- below. They run with the caller's rights, so the server needs these three.
grant select, insert, delete
  on table public.job_left_out_subjects
  to service_role;

-- ---------------------------------------------------------------------------
-- add_job_emails: saves a page of a mail search. It answers how many emails
-- were new.
--
-- An email the job already has is skipped, as before: the same page saved
-- twice adds nothing twice. New here: an email whose cleaned subject is a
-- left-out subject of the job is saved already left out, with no user.
--
-- The job's row is locked first, as in the two functions below. So a
-- "Leave out" on a line and a page that is being saved can never cross: the
-- one that comes second sees what the first one did.
--
-- p_tenant_id  the company. Every statement uses it.
-- p_job_id     the job. It must be a job of this company: the table refuses
--              any other.
-- p_emails     a list of emails: message_id, subject, clean_subject, sender,
--              received_at, file_names.
-- ---------------------------------------------------------------------------

create function public.add_job_emails(
  p_tenant_id uuid,
  p_job_id uuid,
  p_emails jsonb
)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_added integer;
begin
  perform 1
    from public.jobs
    where tenant_id = p_tenant_id and id = p_job_id
    for update;

  insert into public.job_emails (
    tenant_id, job_id, message_id, subject, clean_subject, sender, received_at, file_names,
    left_out_at
  )
  select
    p_tenant_id,
    p_job_id,
    e.message_id,
    e.subject,
    e.clean_subject,
    e.sender,
    e.received_at,
    coalesce(e.file_names, '{}'),
    case
      when exists (
        select 1
          from public.job_left_out_subjects s
          where s.tenant_id = p_tenant_id
            and s.job_id = p_job_id
            and s.clean_subject = e.clean_subject
      ) then now()
    end
  from jsonb_to_recordset(p_emails) as e(
    message_id text,
    subject text,
    clean_subject text,
    sender text,
    received_at timestamptz,
    file_names text[]
  )
  on conflict (job_id, message_id) do nothing;

  get diagnostics v_added = row_count;
  return v_added;
end;
$$;

-- ---------------------------------------------------------------------------
-- set_job_email_left_out: one email is left out, or put back.
--
-- Leaving out one email says nothing about later mail: no subject is
-- remembered. Putting one back can end a line's "left out": when none of the
-- emails with that subject is left out any more, the subject is forgotten.
-- Otherwise it would stay left out for later mail with no line on the page
-- to put it back.
--
-- p_user_id   the user who clicked.
-- p_email_id  the row's ID in job_emails.
-- p_left_out  true: leave out. false: put back.
--
-- It answers with a small object:
--   result            ok, job_not_found or email_not_found
--   changed           how many emails changed: 1, or 0 when it already was so
--   subject_left_out  whether the email's subject is a left-out subject now
--   total, left_out   the job's emails, and how many of them are left out
-- ---------------------------------------------------------------------------

create function public.set_job_email_left_out(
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
  else
    update public.job_emails
      set left_out_at = null, left_out_by = null
      where tenant_id = p_tenant_id and job_id = p_job_id and id = p_email_id
        and left_out_at is not null;
    get diagnostics v_changed = row_count;

    if not exists (
      select 1
        from public.job_emails
        where tenant_id = p_tenant_id and job_id = p_job_id
          and clean_subject = v_subject and left_out_at is not null
    ) then
      delete from public.job_left_out_subjects
        where tenant_id = p_tenant_id and job_id = p_job_id and clean_subject = v_subject;
    end if;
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
-- a word:
--   after a "Leave out": remembered when none of the emails with that
--     subject is in any more. Typing "invoice" and leaving out the line of
--     three invoices blocks next week's invoice too; taking two emails out
--     of a line of 21 blocks nothing.
--   after a "Put back": forgotten when none of them is left out any more.
--
-- "Put back" brings back every left-out email it acts on, also one that HR
-- had left out singly before.
--
-- p_group_key  the line's cleaned subject.
-- p_pattern    the search pattern, such as %farhan%, or null.
-- The answer is the same small object as above, without email_not_found: a
-- key no line has changes nothing.
-- ---------------------------------------------------------------------------

create function public.set_job_email_group_left_out(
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

    if not exists (
      select 1
        from public.job_emails
        where tenant_id = p_tenant_id and job_id = p_job_id
          and clean_subject = p_group_key and left_out_at is not null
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

-- ---------------------------------------------------------------------------
-- The two list functions get more columns in their answers, so both are
-- removed and made anew, as in the fifteenth file. Their comments in the
-- fourteenth and fifteenth files still hold; only what is new is said here.
--
-- One thing changes for both: they no longer take the word HR typed
-- (p_search) and make a pattern of it themselves. They take the ready
-- pattern (p_pattern), made by our code, as the "Leave out" above does.
-- ---------------------------------------------------------------------------

drop function public.list_job_email_groups (uuid, uuid, text, bigint, timestamptz, text, integer);
drop function public.list_job_emails_in_group (uuid, uuid, text, text, timestamptz, uuid, integer);

-- ---------------------------------------------------------------------------
-- list_job_email_groups: as before, and a line now also says:
--
--   left_out_count    how many of its emails are left out. A line whose
--                     emails are all left out has this equal to email_count.
--   subject_left_out  whether its subject is a left-out subject, so that
--                     later mail with it is left out too
--   only_email_id     for a line of one email: that email's row ID, which a
--                     "Leave out" on it is sent with
--
-- A line's place and count do not change with the mark: email_count is all
-- its emails, in or out. So nothing moves on the page after a click.
-- ---------------------------------------------------------------------------

create function public.list_job_email_groups(
  p_tenant_id uuid,
  p_job_id uuid,
  p_pattern text,
  p_after_count bigint,
  p_after_newest timestamptz,
  p_after_key text,
  p_limit integer
)
returns table (
  group_key text,
  shown_subject text,
  email_count bigint,
  new_count bigint,
  newest_received_at timestamptz,
  only_sender text,
  only_message_id text,
  only_file_names text[],
  left_out_count bigint,
  subject_left_out boolean,
  only_email_id uuid
)
language sql
stable
security invoker
set search_path = ''
as $$
  with new_since as (
    select public.job_emails_new_since(p_tenant_id, p_job_id) as value
  ),
  groups as (
    select
      e.clean_subject as group_key,
      mode() within group (order by e.subject) as shown_subject,
      count(*) as email_count,
      count(*) filter (where e.listed_at >= new_since.value) as new_count,
      max(e.received_at) as newest_received_at,
      count(*) filter (where e.left_out_at is not null) as left_out_count
    from public.job_emails e
    cross join new_since
    where e.tenant_id = p_tenant_id
      and e.job_id = p_job_id
      and (p_pattern is null or e.subject ilike p_pattern or e.sender ilike p_pattern)
    group by e.clean_subject
  ),
  picked as (
    select g.*
    from groups g
    where p_after_count is null
      or g.email_count < p_after_count
      or (g.email_count = p_after_count and g.newest_received_at < p_after_newest)
      or (
        g.email_count = p_after_count
        and g.newest_received_at = p_after_newest
        and g.group_key > p_after_key
      )
    order by g.email_count desc, g.newest_received_at desc, g.group_key asc
    limit least(greatest(p_limit, 1), 200)
  )
  select
    p.group_key,
    p.shown_subject,
    p.email_count,
    p.new_count,
    p.newest_received_at,
    one.sender,
    one.message_id,
    one.file_names,
    p.left_out_count,
    exists (
      select 1
        from public.job_left_out_subjects s
        where s.tenant_id = p_tenant_id
          and s.job_id = p_job_id
          and s.clean_subject = p.group_key
    ),
    one.id
  from picked p
  left join lateral (
    select e.id, e.sender, e.message_id, e.file_names
    from public.job_emails e
    where p.email_count = 1
      and e.tenant_id = p_tenant_id
      and e.job_id = p_job_id
      and e.clean_subject = p.group_key
      and (p_pattern is null or e.subject ilike p_pattern or e.sender ilike p_pattern)
    limit 1
  ) one on true
  order by p.email_count desc, p.newest_received_at desc, p.group_key asc;
$$;

-- ---------------------------------------------------------------------------
-- list_job_emails_in_group: as before, and each email now also says whether
-- it is left out (email_left_out).
-- ---------------------------------------------------------------------------

create function public.list_job_emails_in_group(
  p_tenant_id uuid,
  p_job_id uuid,
  p_group_key text,
  p_pattern text,
  p_after_received_at timestamptz,
  p_after_id uuid,
  p_limit integer
)
returns table (
  email_id uuid,
  email_subject text,
  email_sender text,
  email_received_at timestamptz,
  is_new boolean,
  email_message_id text,
  email_file_names text[],
  email_left_out boolean
)
language sql
stable
security invoker
set search_path = ''
as $$
  with new_since as (
    select public.job_emails_new_since(p_tenant_id, p_job_id) as value
  )
  select
    e.id,
    e.subject,
    e.sender,
    e.received_at,
    coalesce(e.listed_at >= new_since.value, false),
    e.message_id,
    e.file_names,
    e.left_out_at is not null
  from public.job_emails e
  cross join new_since
  where e.tenant_id = p_tenant_id
    and e.job_id = p_job_id
    and e.clean_subject = p_group_key
    and (p_pattern is null or e.subject ilike p_pattern or e.sender ilike p_pattern)
    and (
      p_after_received_at is null
      or (e.received_at, e.id) < (p_after_received_at, p_after_id)
    )
  order by e.received_at desc, e.id desc
  limit least(greatest(p_limit, 1), 200);
$$;

-- Postgres lets everyone run a new function unless told otherwise.
revoke all on function public.add_job_emails (uuid, uuid, jsonb)
  from public, anon, authenticated;
revoke all on function public.set_job_email_left_out (uuid, uuid, uuid, uuid, boolean)
  from public, anon, authenticated;
revoke all on function public.set_job_email_group_left_out (uuid, uuid, uuid, text, text, boolean)
  from public, anon, authenticated;
revoke all
  on function public.list_job_email_groups (uuid, uuid, text, bigint, timestamptz, text, integer)
  from public, anon, authenticated;
revoke all
  on function public.list_job_emails_in_group (uuid, uuid, text, text, timestamptz, uuid, integer)
  from public, anon, authenticated;

grant execute on function public.add_job_emails (uuid, uuid, jsonb)
  to service_role;
grant execute on function public.set_job_email_left_out (uuid, uuid, uuid, uuid, boolean)
  to service_role;
grant execute on function public.set_job_email_group_left_out (uuid, uuid, uuid, text, text, boolean)
  to service_role;
grant execute
  on function public.list_job_email_groups (uuid, uuid, text, bigint, timestamptz, text, integer)
  to service_role;
grant execute
  on function public.list_job_emails_in_group (uuid, uuid, text, text, timestamptz, uuid, integer)
  to service_role;

commit;
