-- AvastFall TCG: Supervision + Migration Registry
-- Safe to run repeatedly. No destructive changes. Run from Supabase SQL Editor.

create table if not exists public.supervisor_sessions (
  token_hash text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists supervisor_sessions_user_expiry_idx
  on public.supervisor_sessions(user_id, expires_at desc);
alter table public.supervisor_sessions enable row level security;
grant all on public.supervisor_sessions to service_role;

create table if not exists public.snapshot_generations (
  id bigint generated always as identity primary key,
  generated_at timestamptz not null default now(),
  generated_by uuid references auth.users(id) on delete set null,
  sha256 text not null,
  card_count integer not null default 0,
  deck_count integer not null default 0,
  source text not null default 'supabase'
);
alter table public.snapshot_generations enable row level security;
grant all on public.snapshot_generations to service_role;

create table if not exists public.schema_migrations (
  version text primary key,
  name text not null,
  checksum text,
  applied_at timestamptz not null default now(),
  applied_by uuid references auth.users(id) on delete set null,
  notes text not null default ''
);
alter table public.schema_migrations enable row level security;
grant all on public.schema_migrations to service_role;

insert into public.app_meta(key, value)
values ('supervision_password_v1', '{}'::jsonb)
on conflict (key) do nothing;

-- Public card artwork bucket. Uploads are performed only by the server service-role client.
insert into storage.buckets (id, name, public)
values ('avastfall-card-images', 'avastfall-card-images', true)
on conflict (id) do update set public = true;

create table if not exists public.playtest_feedback (
  id text primary key,
  payload jsonb not null,
  created_at timestamptz not null default now()
);
create index if not exists playtest_feedback_created_idx on public.playtest_feedback(created_at desc);
alter table public.playtest_feedback enable row level security;
grant all on public.playtest_feedback to service_role;

-- Record this migration only after all objects above have been created.
insert into public.schema_migrations(version, name, notes)
values ('supervision-migration.sql', 'Supervision and Migration Registry', 'สร้าง Supervision, Migration Registry, Snapshot History, Storage bucket และ Feedback table')
on conflict (version) do nothing;

grant usage on schema public to service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
notify pgrst, 'reload schema';
