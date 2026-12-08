-- Siftmerit, twelfth SQL file: the runs of the queue demo are removed.
--
-- How to apply: after the go-ahead for this file, paste all of it into the
-- Supabase SQL editor and run it once. It applies completely or not at all.
-- A second run stops at the insert below and changes nothing.
--
-- The queue demo (tasks 9 and 10) showed the queue working with pretend work.
-- It is gone from the code: no program knows the kind `demo` any more, and
-- nothing reads these rows. They belong to no job, so no other row points at
-- them. Every other run stays.
--
-- The rule "one unfinished run per company and kind, for a run that belongs
-- to no job" stays in the table. No kind of work uses it today.

begin;

-- A second run of this file stops here, and nothing below runs.
insert into public.applied_migrations (name) values ('20261208130000_demo_runs_removed');

delete from public.work_runs
where kind = 'demo';

commit;
