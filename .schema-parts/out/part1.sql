-- ============================================================================
-- MY STREET — NIGERIA-WIDE SCHEMA
-- Paste this whole file into the Supabase SQL Editor and press Run.
--
-- What this creates:
--   states (37) + lgas (774, official INEC list)          -- reference data
--   groups (one per place: state / LGA / street)          -- user-created
--   group_follows                                          -- who follows what
--   post_media                                             -- media attached to posts
--   profiles, posts, comments, reactions, saves, activities, communities,
--   memberships, community_follows + the private post-media bucket.
--
-- Rules enforced by the database itself (not only by the browser):
--   * A group can only name a real state and a real LGA of that state.
--   * Exactly ONE group per place (state, LGA or street). A duplicate is
--     rejected by a unique index even if two people submit at the same time.
--     Rejected groups are excluded, so a place can be submitted again later.
--   * New groups are always 'pending' and invisible to the public until an
--     admin sets 'approved'. Rejected groups stay hidden.
--   * Only a group admin can change a group's status.
--   * Following a group inserts the membership the feed and post-media
--     policies already use, so posting to a followed group works everywhere.
--   * posts.group_id is filled in from the group, which also fills
--     posts.community_id, so there is one source of truth for the place.
--
-- Admin: change the email below to your own, and set the same address as
-- VITE_ADMIN_EMAIL in .env. There is no other way to become a group admin.
--
-- What this does NOT create: chat/messages, reports and moderation, the admin
-- control centre, business/POS, verification and residency, community desk,
-- map issues, notifications. Those live in install_full_backend.sql. If you
-- want the complete app, run install_full_backend.sql FIRST and then run this
-- file: every statement here is guarded, so it only adds what is missing.
-- Do not run install_full_backend.sql after this one.
--
-- Safe to re-run: CREATE TABLE IF NOT EXISTS, ADD COLUMN IF NOT EXISTS, and
-- policies are only created when the name is not already present.
-- No DROP TABLE, no DELETE.
-- ============================================================================

-- Helper: create a policy only when it is missing, so an existing hardened
-- install (moderator-aware policies) is never replaced by this file.
create or replace function pg_temp.ensure_policy(
  _schema text,
  _table text,
  _name text,
  _ddl text
) returns void language plpgsql as $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = _schema and tablename = _table and policyname = _name
  ) then
    execute _ddl;
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- 1. Official places: 36 states + FCT, and all 774 LGAs
-- ----------------------------------------------------------------------------
create table if not exists public.states (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  created_at timestamptz not null default now()
);

create table if not exists public.lgas (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  state_name text not null references public.states (name) on update cascade,
  created_at timestamptz not null default now(),
  unique (name, state_name)
);

create index if not exists lgas_state_idx on public.lgas (state_name, name);

grant select on public.states to anon, authenticated;
grant select on public.lgas to anon, authenticated;
grant all on public.states to service_role;
grant all on public.lgas to service_role;

alter table public.states enable row level security;
alter table public.lgas enable row level security;

select pg_temp.ensure_policy('public', 'states', 'anyone reads states',
  $ddl$create policy "anyone reads states" on public.states for select to anon, authenticated using (true)$ddl$);
select pg_temp.ensure_policy('public', 'lgas', 'anyone reads lgas',
  $ddl$create policy "anyone reads lgas" on public.lgas for select to anon, authenticated using (true)$ddl$);

-- ----------------------------------------------------------------------------
-- 2. Streets (communities) — the existing model, kept for chat and the feed
-- ----------------------------------------------------------------------------
create table if not exists public.communities (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 80),
  kind text not null default 'street',
  area text not null default '',
  status text not null default 'unverified',
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists communities_name_idx on public.communities (name);

create table if not exists public.memberships (
  user_id uuid not null default auth.uid(),
  community_id uuid not null references public.communities (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, community_id)
);

create index if not exists memberships_community_idx on public.memberships (community_id);

create table if not exists public.community_follows (
  user_id uuid not null default auth.uid(),
  community_id uuid not null references public.communities (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, community_id)
);

-- ----------------------------------------------------------------------------
-- 3. Profiles (one row per auth user)
-- ----------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default '' check (char_length(display_name) <= 40),
  username text not null check (username ~ '^[a-z0-9_]{3,20}$'),
  community_id uuid references public.communities (id) on delete set null,
  avatar_path text,
  avatar_url text,
  bio text not null default '' check (char_length(bio) <= 280),
  phone text,
  phone_verified boolean not null default false,
  address_verified boolean not null default false,
  identity_verified boolean not null default false,
  nearby_opt_in boolean not null default false,
  allow_dm boolean not null default true,
  phone_public boolean not null default false,
  birth_year integer,
  username_changed_at timestamptz,
  created_at timestamptz not null default now()
);

-- Top-ups for a project that already ran install_full_backend.sql.
alter table public.profiles add column if not exists avatar_url text;
alter table public.profiles add column if not exists username_changed_at timestamptz;

create unique index if not exists profiles_username_key on public.profiles (username);
create index if not exists profiles_community_idx on public.profiles (community_id);

-- Membership test used by post/comment policies.
create or replace function public.is_member(_community uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.memberships
    where community_id = _community and user_id = auth.uid()
  );
$$;
revoke all on function public.is_member(uuid) from public;
grant execute on function public.is_member(uuid) to authenticated;

-- Every new auth user gets a profile. The username chosen on the signup form
-- arrives in the auth metadata and is used when it is valid and still free,
-- so the handle survives email confirmation (when the browser has no session
-- yet and cannot update the row itself).
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  _username text := lower(btrim(coalesce(new.raw_user_meta_data->>'username', '')));
begin
  if _username !~ '^[a-z0-9_]{3,20}$'
     or exists (select 1 from public.profiles where username = _username) then
    _username := 'user_' || substr(replace(new.id::text, '-', ''), 1, 10);
  end if;

  insert into public.profiles (id, display_name, username)
  values (
    new.id,
    left(coalesce(
      new.raw_user_meta_data->>'display_name',
      new.raw_user_meta_data->>'full_name',
      split_part(coalesce(new.email, ''), '@', 1),
      ''
    ), 40),
    _username
  )
  on conflict do nothing;
  return new;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_trigger
    where tgname = 'on_auth_user_created' and tgrelid = 'auth.users'::regclass
  ) then
    create trigger on_auth_user_created
      after insert on auth.users
      for each row execute function public.handle_new_user();
  end if;
end $$;
