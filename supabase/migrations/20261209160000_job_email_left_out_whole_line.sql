-- Siftmerit, seventeenth SQL file: later mail is left out only while the
-- whole line is left out.
--
-- How to apply: after the go-ahead for this file, paste all of it into the
-- Supabase SQL editor and run it once. It applies completely or not at all.
-- A second run stops at the insert below and changes nothing.
--
-- It changes one rule inside the two "Leave out" functions of the sixteenth
-- file, and no table. No listed email is changed or deleted.
--
-- The rule before. A line that HR left out as a whole is remembered by its
-- subject, so that later mail with the same subject is saved already left
-- out. The subject was forgotten only when none of the line's emails was
-- left out any more. So after "leave out the line of 21, put one back" the
-- line looked normal again, with 20 of 21 left out, while later mail with
-- its subject was still left out. Nothing on the page said so, and a real
-- applicant who wrote that subject would have been left out.
--
-- The rule now. The subject is forgotten as soon as one email with it is in
-- again: by "Put back" on the line, or on any single email of it. So a
-- subject is remembered only while every email with it is left out. On the
-- page that is a grey line, and a line that is not grey never leaves out
-- later mail.
--
-- What stays as it was:
--   A subject is remembered only by a "Leave out" on a line that leaves none
--   of its emails in. Leaving out one email never remembers anything, also
--   when it is the only email of its subject: on a job's first day the only
--   email with the subject "Application for AI Engineer" can be a test, and
--   remembering it would leave out every real application that follows.
--
-- Both functions are made with "create or replace": their names, what they
-- take and what they answer are the same, so the rights of the sixteenth
-- file stay on them (the server role may run them, nobody else).

begin;

-- A second run of this file stops here, and nothing below runs.
insert into public.applied_migrations (name) values ('20261209160000_job_email_left_out_whole_line');

-- ---------------------------------------------------------------------------
-- Subjects that were remembered under the old rule while one of their emails
-- is in are forgotten, so the table says the same as the new rule from the
-- first moment. On the day this file was written the table was empty, and
-- this removed nothing.
-- ---------------------------------------------------------------------------

delete from public.job_left_out_subjects s
  where exists (
    select 1
      from public.job_emails e
      where e.tenant_id = s.tenant_id
        and e.job_id = s.job_id
        and e.clean_subject = s.clean_subject
        and e.left_out_at is null
  );

-- ---------------------------------------------------------------------------
-- set_job_email_left_out: one email is left out, or put back.
--
-- Leaving out one email says nothing about later mail: no subject is
-- remembered. Putting one back ends its line's "left out" for later mail:
-- the email is in again, so the line is no longer left out as a whole, and
-- its subject is forgotten.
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

commit;
