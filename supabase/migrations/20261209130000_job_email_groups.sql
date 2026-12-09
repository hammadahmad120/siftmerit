-- Siftmerit, fourteenth SQL file: a job's emails as lines, folded by subject.
--
-- How to apply: after the go-ahead for this file, paste all of it into the
-- Supabase SQL editor and run it once. It applies completely or not at all.
-- A second run stops at the insert below and changes nothing.
--
-- It adds three functions and changes no table and no row. All three only
-- read. Who may run them: only the server (the database role `service_role`).
--
-- Nothing folded is stored. Each row of job_emails holds its own cleaned
-- subject (clean_subject), and the lines are counted from the rows every time
-- a page asks. So a line is never out of date.

begin;

-- A second run of this file stops here, and nothing below runs.
insert into public.applied_migrations (name) values ('20261209130000_job_email_groups');

-- ---------------------------------------------------------------------------
-- job_emails_new_since: from which moment on a listed email counts as "new".
--
-- It is the moment the job's newest mail search began, and only when the job
-- also has emails listed before that moment. After a job's first search every
-- email would be new, and a mark on every line says nothing: then the answer
-- is empty, and nothing is marked.
--
-- p_tenant_id  the company. Every statement uses it.
-- p_job_id     the job.
--
-- 'mail_search' is the word our code gives the runs of a mail search
-- (work_runs.kind).
-- ---------------------------------------------------------------------------

create function public.job_emails_new_since(
  p_tenant_id uuid,
  p_job_id uuid
)
returns timestamptz
language sql
stable
security invoker
set search_path = ''
as $$
  select newest.created_at
    from (
      select w.created_at
        from public.work_runs w
        where w.tenant_id = p_tenant_id
          and w.job_id = p_job_id
          and w.kind = 'mail_search'
        order by w.created_at desc
        limit 1
    ) newest
    where exists (
      select 1
        from public.job_emails older
        where older.tenant_id = p_tenant_id
          and older.job_id = p_job_id
          and older.listed_at < newest.created_at
    );
$$;

-- ---------------------------------------------------------------------------
-- list_job_email_groups: the lines of a job's email list. Emails with the
-- same cleaned subject are one line.
--
-- p_tenant_id     the company. Every statement uses it.
-- p_job_id        the job.
-- p_search        a word HR typed, or null. Only emails whose subject or
--                 sender holds it are counted. The emails are filtered first
--                 and folded then, so under a search a line's count is the
--                 number of its emails that match.
-- p_after_count, p_after_newest, p_after_key
--                 the cursor: the last line the page already shows. All three
--                 null for the first lines. The answer holds the lines that
--                 come after it in the order below. A position number is not
--                 used, on purpose: when a line leaves the list between two
--                 questions, every line below it moves up by one, and a
--                 question for "lines 51 to 100" would skip one.
-- p_limit         how many lines, between 1 and 200.
--
-- The order: the line with the most emails first; among lines with the same
-- count, the one with the newest email first; then by the cleaned subject.
-- The single emails all have the count 1, so they stand at the end, newest
-- first.
--
-- A line of the answer:
--   group_key           the cleaned subject. Handed back to ask for the
--                       line's emails, and as the cursor.
--   shown_subject       the subject as most of the line's emails spell it.
--   email_count         how many emails the line holds.
--   new_count           how many of them are new (job_emails_new_since).
--   newest_received_at  when the newest of them was received.
--   only_sender         the sender, when the line holds one email. Empty for
--                       a line of several.
--
-- The word HR typed is matched as plain text: a % or _ in it has no special
-- meaning.
--
-- Every question counts all lines of the job again, not only the ones it
-- answers with. That is fine for a job of some thousand emails.
-- ---------------------------------------------------------------------------

create function public.list_job_email_groups(
  p_tenant_id uuid,
  p_job_id uuid,
  p_search text,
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
  only_sender text
)
language sql
stable
security invoker
set search_path = ''
as $$
  with pattern as (
    select case
      when p_search is null or p_search = '' then null
      else '%' || replace(replace(replace(p_search, '\', '\\'), '%', '\%'), '_', '\_') || '%'
    end as value
  ),
  new_since as (
    select public.job_emails_new_since(p_tenant_id, p_job_id) as value
  ),
  groups as (
    select
      e.clean_subject as group_key,
      mode() within group (order by e.subject) as shown_subject,
      count(*) as email_count,
      count(*) filter (where e.listed_at >= new_since.value) as new_count,
      max(e.received_at) as newest_received_at,
      case when count(*) = 1 then min(e.sender) end as only_sender
    from public.job_emails e
    cross join pattern
    cross join new_since
    where e.tenant_id = p_tenant_id
      and e.job_id = p_job_id
      and (
        pattern.value is null
        or e.subject ilike pattern.value
        or e.sender ilike pattern.value
      )
    group by e.clean_subject
  )
  select
    g.group_key,
    g.shown_subject,
    g.email_count,
    g.new_count,
    g.newest_received_at,
    g.only_sender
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
  limit least(greatest(p_limit, 1), 200);
$$;

-- ---------------------------------------------------------------------------
-- list_job_emails_in_group: the emails of one line, newest first.
--
-- p_group_key           the line's cleaned subject.
-- p_search              as above: only emails whose subject or sender holds
--                       the word.
-- p_after_received_at, p_after_id
--                       the cursor: the last email the page already shows.
--                       Both null for the first emails.
-- p_limit               how many emails, between 1 and 200.
--
-- The row's ID is the second part of the order, so two emails received in
-- the same moment still have one fixed order.
-- ---------------------------------------------------------------------------

create function public.list_job_emails_in_group(
  p_tenant_id uuid,
  p_job_id uuid,
  p_group_key text,
  p_search text,
  p_after_received_at timestamptz,
  p_after_id uuid,
  p_limit integer
)
returns table (
  email_id uuid,
  email_subject text,
  email_sender text,
  email_received_at timestamptz,
  is_new boolean
)
language sql
stable
security invoker
set search_path = ''
as $$
  with pattern as (
    select case
      when p_search is null or p_search = '' then null
      else '%' || replace(replace(replace(p_search, '\', '\\'), '%', '\%'), '_', '\_') || '%'
    end as value
  ),
  new_since as (
    select public.job_emails_new_since(p_tenant_id, p_job_id) as value
  )
  select
    e.id,
    e.subject,
    e.sender,
    e.received_at,
    coalesce(e.listed_at >= new_since.value, false)
  from public.job_emails e
  cross join pattern
  cross join new_since
  where e.tenant_id = p_tenant_id
    and e.job_id = p_job_id
    and e.clean_subject = p_group_key
    and (
      pattern.value is null
      or e.subject ilike pattern.value
      or e.sender ilike pattern.value
    )
    and (
      p_after_received_at is null
      or (e.received_at, e.id) < (p_after_received_at, p_after_id)
    )
  order by e.received_at desc, e.id desc
  limit least(greatest(p_limit, 1), 200);
$$;

-- Postgres lets everyone run a new function unless told otherwise.
revoke all
  on function public.job_emails_new_since (uuid, uuid)
  from public, anon, authenticated;
revoke all
  on function public.list_job_email_groups (uuid, uuid, text, bigint, timestamptz, text, integer)
  from public, anon, authenticated;
revoke all
  on function public.list_job_emails_in_group (uuid, uuid, text, text, timestamptz, uuid, integer)
  from public, anon, authenticated;

grant execute
  on function public.job_emails_new_since (uuid, uuid)
  to service_role;
grant execute
  on function public.list_job_email_groups (uuid, uuid, text, bigint, timestamptz, text, integer)
  to service_role;
grant execute
  on function public.list_job_emails_in_group (uuid, uuid, text, text, timestamptz, uuid, integer)
  to service_role;

commit;
