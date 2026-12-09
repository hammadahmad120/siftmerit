-- Siftmerit, fifteenth SQL file: the names of an email's CV files, and the
-- two list functions hand out what a row of the list now shows.
--
-- How to apply: after the go-ahead for this file, paste all of it into the
-- Supabase SQL editor and run it once. It applies completely or not at all.
-- A second run stops at the insert below and changes nothing.
--
-- It deletes the emails listed so far, adds one column to job_emails, and
-- makes the two list functions anew with more columns in their answers.
-- Nobody's rights change.
--
-- After it: click "Search again" on a job's Applications page. The search
-- lists the job's emails anew, each with the names of its files.

begin;

-- A second run of this file stops here, and nothing below runs.
insert into public.applied_migrations (name) values ('20261209140000_job_email_file_names');

-- ---------------------------------------------------------------------------
-- The emails listed so far are removed, for the same reason as in the
-- thirteenth file: the new column is filled by the mail search when it saves
-- a row, and a search never changes a row that is already there. Left in
-- place, the old rows would show no file for ever.
--
-- What is lost: nothing that the mailbox does not give again. On the day
-- this file was written the table held only the test company's rows.
-- ---------------------------------------------------------------------------

delete from public.job_emails;

-- ---------------------------------------------------------------------------
-- file_names: the names of the email's PDF and Word (.docx) files, as the
-- mailbox gives them, such as {"Farhan_Sheikh_CV.pdf"}. At most 5 names,
-- each cut at 255 characters by the code.
--
-- Why it is kept, against the first decision of the mail search: the list of
-- emails exists so that HR can spot what is no application before the
-- product opens anything, and a file's name ("invoice-1187.pdf") says more
-- about that than a sender's name does.
--
-- Only the names. Never the files, their size or their content. Other files
-- of the email, such as the picture in a signature, are not named.
-- ---------------------------------------------------------------------------

alter table public.job_emails
  add column file_names text[] not null default '{}'
    check (cardinality(file_names) <= 5);

-- ---------------------------------------------------------------------------
-- The two list functions get more columns in their answers. Postgres does not
-- let a function's answer change shape in place, so both are removed and made
-- anew. Their comments in the fourteenth file still hold; only what is new
-- is said here.
-- ---------------------------------------------------------------------------

drop function public.list_job_email_groups (uuid, uuid, text, bigint, timestamptz, text, integer);
drop function public.list_job_emails_in_group (uuid, uuid, text, text, timestamptz, uuid, integer);

-- ---------------------------------------------------------------------------
-- list_job_email_groups: as before, and for a line of one email it now also
-- gives that email's ID in the mailbox and its file names:
--
--   only_sender      the sender, when the line holds one email
--   only_message_id  the mailbox's ID of that email
--   only_file_names  the names of its CV files
--
-- All three are empty for a line of several.
--
-- How: first the lines are counted and the ones the page asked for are
-- picked. Only then, for each picked line of one email, that email's row is
-- looked up. Under a search it is the one email of the line that matches.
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
  only_sender text,
  only_message_id text,
  only_file_names text[]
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
      max(e.received_at) as newest_received_at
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
    one.file_names
  from picked p
  cross join pattern
  left join lateral (
    select e.sender, e.message_id, e.file_names
    from public.job_emails e
    where p.email_count = 1
      and e.tenant_id = p_tenant_id
      and e.job_id = p_job_id
      and e.clean_subject = p.group_key
      and (
        pattern.value is null
        or e.subject ilike pattern.value
        or e.sender ilike pattern.value
      )
    limit 1
  ) one on true
  order by p.email_count desc, p.newest_received_at desc, p.group_key asc;
$$;

-- ---------------------------------------------------------------------------
-- list_job_emails_in_group: as before, and each email now also comes with
-- its ID in the mailbox (email_message_id) and its file names
-- (email_file_names).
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
  is_new boolean,
  email_message_id text,
  email_file_names text[]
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
    coalesce(e.listed_at >= new_since.value, false),
    e.message_id,
    e.file_names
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
  on function public.list_job_email_groups (uuid, uuid, text, bigint, timestamptz, text, integer)
  from public, anon, authenticated;
revoke all
  on function public.list_job_emails_in_group (uuid, uuid, text, text, timestamptz, uuid, integer)
  from public, anon, authenticated;

grant execute
  on function public.list_job_email_groups (uuid, uuid, text, bigint, timestamptz, text, integer)
  to service_role;
grant execute
  on function public.list_job_emails_in_group (uuid, uuid, text, text, timestamptz, uuid, integer)
  to service_role;

commit;
