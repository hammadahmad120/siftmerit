-- Siftmerit, tenth SQL file: the mailbox_connections table.
--
-- How to apply: after the go-ahead for this file, paste all of it into the
-- Supabase SQL editor and run it once. It applies completely or not at all.
-- A second run stops at the insert below and changes nothing.
--
-- Who may reach this table: only the server (the secret key, which uses the
-- database role `service_role`). The browser-side roles `anon` and
-- `authenticated` get no rights and no policies.

begin;

-- A second run of this file stops here, and nothing below runs.
insert into public.applied_migrations (name) values ('20261130120000_mailbox_connections');

-- ---------------------------------------------------------------------------
-- mailbox_connections: the one mailbox of a company. No row means "no
-- mailbox is connected".
--
-- email_address    the mailbox's address, as mailsift reported it at the
--                  moment it was connected. A reconnect must give the same
--                  address; to change it, the row is removed first.
-- secret_encrypted the mailbox secret (Google's refresh token), encrypted by
--                  our own code before it gets here. The key is not in the
--                  database. The text is tied to the company: decrypted for
--                  another company's ID, it fails. Never sent to the browser,
--                  never logged.
-- status           connected        -> mail can be read
--                  reconnect_needed -> Google says the secret has ended (the
--                                      password changed, our access was
--                                      removed). Somebody must click Allow
--                                      again.
-- access_ended_at  when access was found ended. Empty while connected.
-- connected_by     the sign-in account that clicked Allow last. Becomes empty
--                  when that account is deleted; the connection stays.
-- connected_at     when Allow was clicked last.
--
-- Deleting a company removes its mailbox connection.
-- ---------------------------------------------------------------------------

create table public.mailbox_connections (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  email_address text not null check (char_length(email_address) between 3 and 320),
  secret_encrypted text not null check (char_length(secret_encrypted) between 1 and 4000),
  status text not null default 'connected'
    check (status in ('connected', 'reconnect_needed')),
  access_ended_at timestamptz,
  connected_by uuid references auth.users (id) on delete set null,
  connected_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  -- One mailbox per company. It is also the index for "the mailbox of my
  -- company", the only way the table is read.
  constraint mailbox_connections_one_per_tenant unique (tenant_id),

  -- The time is set exactly while access has ended.
  constraint mailbox_connections_ended_time
    check ((status = 'reconnect_needed') = (access_ended_at is not null))
);

create trigger mailbox_connections_set_updated_at
  before update on public.mailbox_connections
  for each row
  execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Row rules on, no door for the browser-side roles, written-out rights for
-- the server.
-- ---------------------------------------------------------------------------

alter table public.mailbox_connections enable row level security;

revoke all on table public.mailbox_connections from anon, authenticated;

grant select, insert, update, delete
  on table public.mailbox_connections
  to service_role;

commit;
