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

-- Profile screen's "Claim" button. Created only when missing, so the
-- 30-day-change rule in install_full_backend.sql is preserved.
do $$
begin
  if to_regprocedure('public.claim_username(text)') is null then
    execute $ddl$
      create function public.claim_username(_username text)
      returns text language plpgsql security definer set search_path = public
      as $body$
      declare _clean text := lower(btrim(_username));
      begin
        if _clean !~ '^[a-z0-9_]{3,20}$' then
          raise exception 'Username must be 3-20 letters, numbers or underscores';
        end if;
        if exists (
          select 1 from public.profiles
          where username = _clean and id <> auth.uid()
        ) then
          raise exception 'Username taken';
        end if;
        update public.profiles
           set username = _clean, username_changed_at = now()
         where id = auth.uid();
        return _clean;
      end
      $body$;
    $ddl$;
    revoke all on function public.claim_username(text) from public;
    grant execute on function public.claim_username(text) to authenticated;
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- 4. Posts — media_path is a PRIVATE object in the post-media bucket.
--    group_id is the place a post belongs to; community_id is derived from it.
--    body is the post text ("content"), likes_count mirrors reactions.
-- ----------------------------------------------------------------------------
create table if not exists public.posts (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities (id) on delete cascade,
  author_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  category text not null default 'community',
  body text not null check (char_length(body) between 1 and 3000),
  media_path text,
  post_type text,
  status text not null default 'open',
  price numeric(12, 2),
  issue_type text,
  issue_status text not null default 'submitted',
  issue_reference text,
  location_label text,
  latitude double precision,
  longitude double precision,
  pinned_at timestamptz,
  hidden boolean not null default false,
  edited_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.posts add column if not exists media_path text;
alter table public.posts add column if not exists pinned_at timestamptz;
alter table public.posts add column if not exists edited_at timestamptz;
alter table public.posts add column if not exists status text not null default 'open';
alter table public.posts add column if not exists post_type text;
alter table public.posts add column if not exists price numeric(12, 2);

-- New in the Nigeria-wide build.
alter table public.posts add column if not exists group_id uuid;
alter table public.posts add column if not exists image_url text;
alter table public.posts add column if not exists video_url text;
alter table public.posts add column if not exists likes_count integer not null default 0;

create index if not exists posts_community_created on public.posts (community_id, created_at desc);
create index if not exists posts_author_idx on public.posts (author_id, created_at desc);

create table if not exists public.comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts (id) on delete cascade,
  parent_id uuid references public.comments (id) on delete cascade,
  author_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  body text not null check (char_length(body) between 1 and 1000),
  edited_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.comments add column if not exists edited_at timestamptz;
create index if not exists comments_post on public.comments (post_id, created_at);

create table if not exists public.reactions (
  post_id uuid not null references public.posts (id) on delete cascade,
  user_id uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

create table if not exists public.saves (
  post_id uuid not null references public.posts (id) on delete cascade,
  user_id uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

-- ----------------------------------------------------------------------------
-- 5. Activities (own history only, never public)
-- ----------------------------------------------------------------------------
create table if not exists public.activities (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  type text not null check (char_length(type) between 1 and 40),
  description text not null default '' check (char_length(description) <= 300),
  created_at timestamptz not null default now()
);

create index if not exists activities_user_created on public.activities (user_id, created_at desc);

-- ----------------------------------------------------------------------------
-- 6. Group admins (who may approve or reject a group)
--    The address must match VITE_ADMIN_EMAIL in .env. Change it to yours.
-- ----------------------------------------------------------------------------
create table if not exists public.group_admins (
  email text primary key,
  created_at timestamptz not null default now()
);

alter table public.group_admins enable row level security;
revoke all on public.group_admins from anon, authenticated;

insert into public.group_admins (email) values ('etembe247@gmail.com')
on conflict (email) do nothing;

create or replace function public.is_group_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.group_admins
    where email = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;
revoke all on function public.is_group_admin() from public;
grant execute on function public.is_group_admin() to authenticated;

-- ----------------------------------------------------------------------------
-- 7. Groups — one per place, user-created, admin-approved
-- ----------------------------------------------------------------------------
create table if not exists public.groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 80),
  type text not null check (type in ('street', 'lga', 'state', 'football')),
  state_name text not null,
  lga_name text not null default '',
  street_name text not null default '',
  description text not null default '' check (char_length(description) <= 500),
  cover_url text,
  created_by uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  members_count integer not null default 0,
  community_id uuid references public.communities (id) on delete set null,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references public.profiles (id) on delete set null
);

-- The table check above only applies to a fresh install; replace the named
-- constraint so an existing database accepts football groups too.
alter table public.groups drop constraint if exists groups_type_check;
alter table public.groups add constraint groups_type_check
  check (type in ('street', 'lga', 'state', 'football'));

-- STRICT: one group per place. The lower() makes it case-insensitive, and the
-- partial clause lets a rejected place be submitted again later. Football
-- groups belong to a club rather than a place, so two of them may share a
-- state; only the club name keeps them apart.
drop index if exists public.groups_one_per_place;
create unique index if not exists groups_one_per_place
  on public.groups (
    (type),
    (case when type = 'football' then lower(name) else '' end),
    (lower(state_name)), (lower(lga_name)), (lower(street_name))
  )
  where status <> 'rejected';

create index if not exists groups_name_idx on public.groups (lower(name));
create index if not exists groups_status_idx on public.groups (status, created_at desc);
create index if not exists groups_place_idx on public.groups (state_name, lga_name);
create index if not exists groups_creator_idx on public.groups (created_by);

-- Fill the name, validate the place against the official lists, and create the
-- mirroring community the first time a group is approved.
create or replace function public.groups_before_write()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  _community uuid;
  _area text;
  _kind text;
begin
  new.type := lower(btrim(new.type));
  new.state_name := btrim(new.state_name);
  new.lga_name := regexp_replace(btrim(coalesce(new.lga_name, '')), '\s+', ' ', 'g');
  new.street_name := regexp_replace(btrim(coalesce(new.street_name, '')), '\s+', ' ', 'g');
  new.description := btrim(coalesce(new.description, ''));

  if new.type = 'football' then
    if char_length(new.name) < 2 then raise exception 'Enter the group name'; end if;
    if char_length(new.state_name) > 0
       and not exists (select 1 from public.states where name = new.state_name) then
      raise exception 'Choose a state from the official list';
    end if;
    new.lga_name := '';
    new.street_name := '';
    new.name := btrim(new.name);
    _area := coalesce(nullif(new.state_name, ''), 'Nigeria');
    /* communities.kind only accepts place kinds; a club group is carried as 'area'. */
    _kind := 'area';
  else
  if not exists (select 1 from public.states where name = new.state_name) then
    raise exception 'Choose a state from the official list';
  end if;

  if new.type = 'state' then
    new.lga_name := '';
    new.street_name := '';
    new.name := case when new.state_name = 'FCT - Abuja' then new.state_name
                     else new.state_name || ' State' end;
    _area := new.state_name;
    _kind := 'area';
  elsif new.type = 'lga' then
    if not exists (
      select 1 from public.lgas
      where name = new.lga_name and state_name = new.state_name
    ) then
      raise exception 'Choose an LGA from the official list';
    end if;
    new.street_name := '';
    new.name := new.lga_name || ' LGA';
    _area := new.lga_name || ', ' || new.state_name;
    _kind := 'area';
  elsif new.type = 'street' then
    if char_length(new.street_name) < 2 then
      raise exception 'Enter the street name';
    end if;
    if not exists (
      select 1 from public.lgas
      where name = new.lga_name and state_name = new.state_name
    ) then
      raise exception 'Choose an LGA from the official list';
    end if;
    new.name := new.street_name;
    _area := new.lga_name || ', ' || new.state_name;
    _kind := 'street';
  else
    raise exception 'Group type must be street, lga, state or football';
  end if;
  end if;

  if tg_op = 'UPDATE' and new.status is distinct from old.status then
    new.reviewed_at := now();
    new.reviewed_by := auth.uid();
  end if;

  if new.status = 'approved' and new.community_id is null then
    select id into _community
    from public.communities
    where lower(name) = lower(new.name)
    order by created_at
    limit 1;

    if _community is null then
      /* communities.created_by is NOT NULL in install_full_backend.sql. */
      insert into public.communities (name, kind, area, status, created_by)
      values (new.name, _kind, _area, 'verified', new.created_by)
      returning id into _community;
    end if;

    new.community_id := _community;
  end if;

  return new;
end $$;

drop trigger if exists groups_before_write on public.groups;
create trigger groups_before_write
  before insert or update on public.groups
  for each row execute function public.groups_before_write();

-- ----------------------------------------------------------------------------
-- 8. Group follows — the feed is built from these rows
-- ----------------------------------------------------------------------------
create table if not exists public.group_follows (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups (id) on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (group_id, user_id)
);

create index if not exists group_follows_user_idx on public.group_follows (user_id, created_at desc);
create index if not exists group_follows_group_idx on public.group_follows (group_id);

-- members_count and the mirroring membership are maintained in the database,
-- so two phones following at the same time can never show a wrong count.
create or replace function public.group_follows_after_change()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  _group uuid := coalesce(new.group_id, old.group_id);
  _community uuid;
  _user uuid := coalesce(new.user_id, old.user_id);
begin
  select community_id into _community from public.groups where id = _group;

  if tg_op = 'INSERT' then
    if _community is not null then
      insert into public.memberships (user_id, community_id)
      values (_user, _community)
      on conflict do nothing;
    end if;
  elsif tg_op = 'DELETE' then
    if _community is not null then
      delete from public.memberships m
      where m.user_id = _user
        and m.community_id = _community
        and not exists (
          select 1 from public.profiles p
          where p.id = _user and p.community_id = _community
        );
    end if;
  end if;

  update public.groups
     set members_count = (select count(*) from public.group_follows where group_id = _group)
   where id = _group;

  return null;
end $$;

drop trigger if exists group_follows_after_change on public.group_follows;
create trigger group_follows_after_change
  after insert or delete on public.group_follows
  for each row execute function public.group_follows_after_change();

-- ----------------------------------------------------------------------------
-- 9. Post media rows + the group/place link on posts
-- ----------------------------------------------------------------------------
create table if not exists public.post_media (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts (id) on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  storage_path text not null,
  media_type text not null default 'image' check (media_type in ('image', 'video')),
  created_at timestamptz not null default now()
);

create index if not exists post_media_post_idx on public.post_media (post_id);

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'posts_group_id_fkey'
  ) then
    alter table public.posts
      add constraint posts_group_id_fkey
      foreign key (group_id) references public.groups (id) on delete set null;
  end if;
end $$;

create index if not exists posts_group_created on public.posts (group_id, created_at desc);

-- A post sent to a group always lands in that group's community, and only an
-- approved group can receive posts.
create or replace function public.posts_before_write()
returns trigger language plpgsql security definer set search_path = public as $$
declare _community uuid;
begin
  if new.group_id is not null then
    if tg_op = 'INSERT' or new.group_id is distinct from old.group_id then
      select community_id into _community
      from public.groups
      where id = new.group_id and status = 'approved';

      if _community is null then
        raise exception 'Follow an approved group to post';
      end if;
    else
      /* Editing or liking an existing post must keep working even if the
         group was later rejected. */
      select community_id into _community from public.groups where id = new.group_id;
    end if;

    if _community is not null then
      new.community_id := _community;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists posts_before_write on public.posts;
create trigger posts_before_write
  before insert or update on public.posts
  for each row execute function public.posts_before_write();

-- likes_count stays in step with reactions.
create or replace function public.sync_post_likes()
returns trigger language plpgsql security definer set search_path = public as $$
declare _post uuid := coalesce(new.post_id, old.post_id);
begin
  update public.posts
     set likes_count = (select count(*) from public.reactions where post_id = _post)
   where id = _post;
  return null;
end $$;

drop trigger if exists reactions_sync_likes on public.reactions;
create trigger reactions_sync_likes
  after insert or delete on public.reactions
  for each row execute function public.sync_post_likes();

-- Bring likes_count in line with the reactions that already exist.
update public.posts p
   set likes_count = (select count(*) from public.reactions r where r.post_id = p.id)
 where p.likes_count is distinct from (select count(*) from public.reactions r where r.post_id = p.id);

-- ----------------------------------------------------------------------------
-- 10. Grants
-- ----------------------------------------------------------------------------
grant select, insert on public.communities to authenticated;
grant select, insert, delete on public.memberships to authenticated;
grant select, insert, delete on public.community_follows to authenticated;
grant select, insert, update on public.profiles to authenticated;
grant select, insert, update, delete on public.posts to authenticated;
grant select, insert, update, delete on public.comments to authenticated;
grant select, insert, delete on public.reactions to authenticated;
grant select, insert, delete on public.saves to authenticated;
grant select, insert on public.activities to authenticated;
grant select, insert, update on public.groups to authenticated;
grant select, insert, delete on public.group_follows to authenticated;
grant select, insert, delete on public.post_media to authenticated;
grant execute on function public.is_group_admin() to authenticated;

grant all on public.communities to service_role;
grant all on public.memberships to service_role;
grant all on public.community_follows to service_role;
grant all on public.profiles to service_role;
grant all on public.posts to service_role;
grant all on public.comments to service_role;
grant all on public.reactions to service_role;
grant all on public.saves to service_role;
grant all on public.activities to service_role;
grant all on public.groups to service_role;
grant all on public.group_follows to service_role;
grant all on public.post_media to service_role;

-- ----------------------------------------------------------------------------
-- 11. Row level security
-- ----------------------------------------------------------------------------
alter table public.communities enable row level security;
alter table public.memberships enable row level security;
alter table public.community_follows enable row level security;
alter table public.profiles enable row level security;
alter table public.posts enable row level security;
alter table public.comments enable row level security;
alter table public.reactions enable row level security;
alter table public.saves enable row level security;
alter table public.activities enable row level security;
alter table public.groups enable row level security;
alter table public.group_follows enable row level security;
alter table public.post_media enable row level security;

select pg_temp.ensure_policy('public', 'communities', 'read communities',
  $ddl$create policy "read communities" on public.communities for select to authenticated using (true)$ddl$);
select pg_temp.ensure_policy('public', 'communities', 'request a community',
  $ddl$create policy "request a community" on public.communities for insert to authenticated with check (created_by = auth.uid())$ddl$);

select pg_temp.ensure_policy('public', 'memberships', 'own memberships',
  $ddl$create policy "own memberships" on public.memberships for select to authenticated using (user_id = auth.uid())$ddl$);
select pg_temp.ensure_policy('public', 'memberships', 'join a community',
  $ddl$create policy "join a community" on public.memberships for insert to authenticated with check (user_id = auth.uid())$ddl$);
select pg_temp.ensure_policy('public', 'memberships', 'leave a community',
  $ddl$create policy "leave a community" on public.memberships for delete to authenticated using (user_id = auth.uid())$ddl$);

select pg_temp.ensure_policy('public', 'community_follows', 'own follows',
  $ddl$create policy "own follows" on public.community_follows for select to authenticated using (user_id = auth.uid())$ddl$);
select pg_temp.ensure_policy('public', 'community_follows', 'follow a community',
  $ddl$create policy "follow a community" on public.community_follows for insert to authenticated with check (user_id = auth.uid())$ddl$);
select pg_temp.ensure_policy('public', 'community_follows', 'unfollow a community',
  $ddl$create policy "unfollow a community" on public.community_follows for delete to authenticated using (user_id = auth.uid())$ddl$);

select pg_temp.ensure_policy('public', 'profiles', 'read profiles',
  $ddl$create policy "read profiles" on public.profiles for select to authenticated using (true)$ddl$);
select pg_temp.ensure_policy('public', 'profiles', 'insert own profile',
  $ddl$create policy "insert own profile" on public.profiles for insert to authenticated with check (id = auth.uid())$ddl$);
select pg_temp.ensure_policy('public', 'profiles', 'update own profile',
  $ddl$create policy "update own profile" on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid())$ddl$);

select pg_temp.ensure_policy('public', 'posts', 'members read posts',
  $ddl$create policy "members read posts" on public.posts for select to authenticated using (public.is_member(community_id) and (not hidden or author_id = auth.uid()))$ddl$);
select pg_temp.ensure_policy('public', 'posts', 'followers read posts',
  $ddl$create policy "followers read posts" on public.posts for select to authenticated using (not hidden and exists (select 1 from public.community_follows f where f.user_id = auth.uid() and f.community_id = posts.community_id))$ddl$);
select pg_temp.ensure_policy('public', 'posts', 'group followers read posts',
  $ddl$create policy "group followers read posts" on public.posts for select to authenticated using (group_id is not null and not hidden and exists (select 1 from public.group_follows f where f.user_id = auth.uid() and f.group_id = posts.group_id))$ddl$);
select pg_temp.ensure_policy('public', 'posts', 'members post',
  $ddl$create policy "members post" on public.posts for insert to authenticated with check (author_id = auth.uid() and public.is_member(community_id) and hidden = false)$ddl$);
select pg_temp.ensure_policy('public', 'posts', 'group followers post',
  $ddl$create policy "group followers post" on public.posts for insert to authenticated with check (author_id = auth.uid() and hidden = false and group_id is not null and exists (select 1 from public.group_follows f where f.user_id = auth.uid() and f.group_id = posts.group_id))$ddl$);
select pg_temp.ensure_policy('public', 'posts', 'authors edit own posts',
  $ddl$create policy "authors edit own posts" on public.posts for update to authenticated using (author_id = auth.uid()) with check (author_id = auth.uid())$ddl$);
select pg_temp.ensure_policy('public', 'posts', 'delete own post',
  $ddl$create policy "delete own post" on public.posts for delete to authenticated using (author_id = auth.uid())$ddl$);

select pg_temp.ensure_policy('public', 'comments', 'read comments',
  $ddl$create policy "read comments" on public.comments for select to authenticated using (exists (select 1 from public.posts p where p.id = post_id))$ddl$);
select pg_temp.ensure_policy('public', 'comments', 'add comment',
  $ddl$create policy "add comment" on public.comments for insert to authenticated with check (author_id = auth.uid() and exists (select 1 from public.posts p where p.id = post_id and public.is_member(p.community_id)))$ddl$);
select pg_temp.ensure_policy('public', 'comments', 'authors edit own comments',
  $ddl$create policy "authors edit own comments" on public.comments for update to authenticated using (author_id = auth.uid()) with check (author_id = auth.uid())$ddl$);
select pg_temp.ensure_policy('public', 'comments', 'delete own comment',
  $ddl$create policy "delete own comment" on public.comments for delete to authenticated using (author_id = auth.uid())$ddl$);

select pg_temp.ensure_policy('public', 'reactions', 'read reactions',
  $ddl$create policy "read reactions" on public.reactions for select to authenticated using (exists (select 1 from public.posts p where p.id = post_id))$ddl$);
select pg_temp.ensure_policy('public', 'reactions', 'react',
  $ddl$create policy "react" on public.reactions for insert to authenticated with check (user_id = auth.uid() and exists (select 1 from public.posts p where p.id = post_id))$ddl$);
select pg_temp.ensure_policy('public', 'reactions', 'unreact',
  $ddl$create policy "unreact" on public.reactions for delete to authenticated using (user_id = auth.uid())$ddl$);

select pg_temp.ensure_policy('public', 'saves', 'own saves',
  $ddl$create policy "own saves" on public.saves for select to authenticated using (user_id = auth.uid())$ddl$);
select pg_temp.ensure_policy('public', 'saves', 'save',
  $ddl$create policy "save" on public.saves for insert to authenticated with check (user_id = auth.uid())$ddl$);
select pg_temp.ensure_policy('public', 'saves', 'unsave',
  $ddl$create policy "unsave" on public.saves for delete to authenticated using (user_id = auth.uid())$ddl$);

select pg_temp.ensure_policy('public', 'activities', 'own activities',
  $ddl$create policy "own activities" on public.activities for select to authenticated using (user_id = auth.uid())$ddl$);
select pg_temp.ensure_policy('public', 'activities', 'log own activity',
  $ddl$create policy "log own activity" on public.activities for insert to authenticated with check (user_id = auth.uid())$ddl$);

-- Groups: the public sees approved places only. A creator can see their own
-- pending group; an admin sees everything. Only an admin can set the status.
select pg_temp.ensure_policy('public', 'groups', 'read approved groups',
  $ddl$create policy "read approved groups" on public.groups for select to authenticated using (status = 'approved' or created_by = auth.uid() or public.is_group_admin())$ddl$);
select pg_temp.ensure_policy('public', 'groups', 'create a group',
  $ddl$create policy "create a group" on public.groups for insert to authenticated with check (created_by = auth.uid() and status = 'pending')$ddl$);
select pg_temp.ensure_policy('public', 'groups', 'group admins review groups',
  $ddl$create policy "group admins review groups" on public.groups for update to authenticated using (public.is_group_admin()) with check (public.is_group_admin())$ddl$);

select pg_temp.ensure_policy('public', 'group_follows', 'read group follows',
  $ddl$create policy "read group follows" on public.group_follows for select to authenticated using (true)$ddl$);
select pg_temp.ensure_policy('public', 'group_follows', 'follow a group',
  $ddl$create policy "follow a group" on public.group_follows for insert to authenticated with check (user_id = auth.uid() and exists (select 1 from public.groups g where g.id = group_id and g.status = 'approved'))$ddl$);
select pg_temp.ensure_policy('public', 'group_follows', 'unfollow a group',
  $ddl$create policy "unfollow a group" on public.group_follows for delete to authenticated using (user_id = auth.uid())$ddl$);

select pg_temp.ensure_policy('public', 'post_media', 'read post media',
  $ddl$create policy "read post media" on public.post_media for select to authenticated using (exists (select 1 from public.posts p where p.id = post_id))$ddl$);
select pg_temp.ensure_policy('public', 'post_media', 'attach post media',
  $ddl$create policy "attach post media" on public.post_media for insert to authenticated with check (user_id = auth.uid() and exists (select 1 from public.posts p where p.id = post_id and p.author_id = auth.uid()))$ddl$);
select pg_temp.ensure_policy('public', 'post_media', 'remove own post media',
  $ddl$create policy "remove own post media" on public.post_media for delete to authenticated using (user_id = auth.uid())$ddl$);

-- ----------------------------------------------------------------------------
-- 12. Storage: private post photos (community-scoped) + public avatars
-- ----------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('post-media', 'post-media', false)
on conflict (id) do nothing;

insert into storage.buckets (id, name, public)
values ('avatars', 'avatars', true)
on conflict (id) do nothing;

select pg_temp.ensure_policy('storage', 'objects', 'members read post media',
  $ddl$create policy "members read post media" on storage.objects for select to authenticated using (bucket_id = 'post-media' and public.is_member(((storage.foldername(name))[1])::uuid))$ddl$);
select pg_temp.ensure_policy('storage', 'objects', 'members upload post media',
  $ddl$create policy "members upload post media" on storage.objects for insert to authenticated with check (bucket_id = 'post-media' and public.is_member(((storage.foldername(name))[1])::uuid))$ddl$);
select pg_temp.ensure_policy('storage', 'objects', 'owners delete post media',
  $ddl$create policy "owners delete post media" on storage.objects for delete to authenticated using (bucket_id = 'post-media' and owner_id = auth.uid()::text)$ddl$);
select pg_temp.ensure_policy('storage', 'objects', 'group followers read post media',
  $ddl$create policy "group followers read post media" on storage.objects for select to authenticated using (bucket_id = 'post-media' and exists (select 1 from public.groups g join public.group_follows f on f.group_id = g.id where f.user_id = auth.uid() and g.community_id = ((storage.foldername(name))[1])::uuid))$ddl$);
select pg_temp.ensure_policy('storage', 'objects', 'group followers upload post media',
  $ddl$create policy "group followers upload post media" on storage.objects for insert to authenticated with check (bucket_id = 'post-media' and exists (select 1 from public.groups g join public.group_follows f on f.group_id = g.id where f.user_id = auth.uid() and g.community_id = ((storage.foldername(name))[1])::uuid))$ddl$);

-- ----------------------------------------------------------------------------
-- 13. Seed: 37 states + all 774 LGAs
-- ----------------------------------------------------------------------------
-- 37 states: 36 states + the Federal Capital Territory.
insert into public.states (name) values
  ('Abia'), ('Adamawa'), ('Akwa Ibom'), ('Anambra'), ('Bauchi'),
  ('Bayelsa'), ('Benue'), ('Borno'), ('Cross River'), ('Delta'),
  ('Ebonyi'), ('Edo'), ('Ekiti'), ('Enugu'), ('FCT - Abuja'),
  ('Gombe'), ('Imo'), ('Jigawa'), ('Kaduna'), ('Kano'),
  ('Katsina'), ('Kebbi'), ('Kogi'), ('Kwara'), ('Lagos'),
  ('Nasarawa'), ('Niger'), ('Ogun'), ('Ondo'), ('Osun'),
  ('Oyo'), ('Plateau'), ('Rivers'), ('Sokoto'), ('Taraba'),
  ('Yobe'), ('Zamfara')
on conflict (name) do nothing;

-- All 774 official LGAs (INEC list), grouped by state.
-- Count check: select count(*) from public.lgas;  -- must return 774
insert into public.lgas (name, state_name) values
  ('Aba North', 'Abia'), ('Aba South', 'Abia'), ('Arochukwu', 'Abia'), ('Bende', 'Abia'),
  ('Ikwuano', 'Abia'), ('Isiala-Ngwa North', 'Abia'), ('Isiala-Ngwa South', 'Abia'), ('Isiukwuato', 'Abia'),
  ('Obi Ngwa', 'Abia'), ('Ohafia', 'Abia'), ('Osisioma Ngwa', 'Abia'), ('Ugwunagbo', 'Abia'),
  ('Ukwa East', 'Abia'), ('Ukwa West', 'Abia'), ('Umu-Nneochi', 'Abia'), ('Umuahia North', 'Abia'),
  ('Umuahia South', 'Abia'), ('Demsa', 'Adamawa'), ('Fufore', 'Adamawa'), ('Ganye', 'Adamawa'),
  ('Girei', 'Adamawa'), ('Gombi', 'Adamawa'), ('Guyuk', 'Adamawa'), ('Hong', 'Adamawa'),
  ('Jada', 'Adamawa'), ('Lamurde', 'Adamawa'), ('Madagali', 'Adamawa'), ('Maiha', 'Adamawa'),
  ('Mayo-Belwa', 'Adamawa'), ('Michika', 'Adamawa'), ('Mubi North', 'Adamawa'), ('Mubi South', 'Adamawa'),
  ('Numan', 'Adamawa'), ('Shelleng', 'Adamawa'), ('Song', 'Adamawa'), ('Toungo', 'Adamawa'),
  ('Yola North', 'Adamawa'), ('Yola South', 'Adamawa'), ('Abak', 'Akwa Ibom'), ('Eastern Obolo', 'Akwa Ibom'),
  ('Eket', 'Akwa Ibom'), ('Esit - Eket', 'Akwa Ibom'), ('Essien Udim', 'Akwa Ibom'), ('Etim Ekpo', 'Akwa Ibom'),
  ('Etinan', 'Akwa Ibom'), ('Ibeno', 'Akwa Ibom'), ('Ibesikpo Asutan', 'Akwa Ibom'), ('Ibiono Ibom', 'Akwa Ibom'),
  ('Ika', 'Akwa Ibom'), ('Ikono', 'Akwa Ibom'), ('Ikot Abasi', 'Akwa Ibom'), ('Ikot Ekpene', 'Akwa Ibom'),
  ('Ini', 'Akwa Ibom'), ('Itu', 'Akwa Ibom'), ('Mbo', 'Akwa Ibom'), ('Mkpat Enin', 'Akwa Ibom'),
  ('Nsit Atai', 'Akwa Ibom'), ('Nsit Ibom', 'Akwa Ibom'), ('Nsit Ubium', 'Akwa Ibom'), ('Obot Akara', 'Akwa Ibom'),
  ('Okobo', 'Akwa Ibom'), ('Onna', 'Akwa Ibom'), ('Oron', 'Akwa Ibom'), ('Oruk Anam', 'Akwa Ibom'),
  ('Udung Uko', 'Akwa Ibom'), ('Ukanafun', 'Akwa Ibom'), ('Uruan', 'Akwa Ibom'), ('Urue-Offong/Oruko', 'Akwa Ibom'),
  ('Uyo', 'Akwa Ibom'), ('Aguata', 'Anambra'), ('Anambra East', 'Anambra'), ('Anambra West', 'Anambra'),
  ('Anaocha', 'Anambra'), ('Awka North', 'Anambra'), ('Awka South', 'Anambra'), ('Ayamelum', 'Anambra'),
  ('Dunukofia', 'Anambra'), ('Ekwusigo', 'Anambra'), ('Idemili North', 'Anambra'), ('Idemili South', 'Anambra'),
  ('Ihiala', 'Anambra'), ('Njikoka', 'Anambra'), ('Nnewi North', 'Anambra'), ('Nnewi South', 'Anambra'),
  ('Ogbaru', 'Anambra'), ('Onitsha North', 'Anambra'), ('Onitsha South', 'Anambra'), ('Orumba North', 'Anambra'),
  ('Orumba South', 'Anambra'), ('Oyi', 'Anambra'), ('Alkaleri', 'Bauchi'), ('Bauchi', 'Bauchi'),
  ('Bogoro', 'Bauchi'), ('Damban', 'Bauchi'), ('Darazo', 'Bauchi'), ('Dass', 'Bauchi'),
  ('Gamawa', 'Bauchi'), ('Ganjuwa', 'Bauchi'), ('Giade', 'Bauchi'), ('Itas/Gadau', 'Bauchi'),
  ('Jama''are', 'Bauchi'), ('Katagum', 'Bauchi'), ('Kirfi', 'Bauchi'), ('Misau', 'Bauchi'),
  ('Ningi', 'Bauchi'), ('Shira', 'Bauchi'), ('Tafawa-Balewa', 'Bauchi'), ('Toro', 'Bauchi'),
  ('Warji', 'Bauchi'), ('Zaki', 'Bauchi'), ('Brass', 'Bayelsa'), ('Ekeremor', 'Bayelsa'),
  ('Kolokuma/Opokuma', 'Bayelsa'), ('Nembe', 'Bayelsa'), ('Ogbia', 'Bayelsa'), ('Sagbama', 'Bayelsa'),
  ('Southern Ijaw', 'Bayelsa'), ('Yenegoa', 'Bayelsa'), ('Ado', 'Benue'), ('Agatu', 'Benue'),
  ('Apa', 'Benue'), ('Buruku', 'Benue'), ('Gboko', 'Benue'), ('Guma', 'Benue'),
  ('Gwer East', 'Benue'), ('Gwer West', 'Benue'), ('Katsina-Ala', 'Benue'), ('Konshisha', 'Benue'),
  ('Kwande', 'Benue'), ('Logo', 'Benue'), ('Makurdi', 'Benue'), ('Obi', 'Benue'),
  ('Ogbadibo', 'Benue'), ('Ohimini', 'Benue'), ('Oju', 'Benue'), ('Okpokwu', 'Benue'),
  ('Oturkpo', 'Benue'), ('Tarka', 'Benue'), ('Ukum', 'Benue'), ('Ushongo', 'Benue'),
  ('Vandeikya', 'Benue'), ('Abadam', 'Borno'), ('Askira/Uba', 'Borno'), ('Bama', 'Borno'),
  ('Bayo', 'Borno'), ('Biu', 'Borno'), ('Chibok', 'Borno'), ('Damboa', 'Borno'),
  ('Dikwa', 'Borno'), ('Gubio', 'Borno'), ('Guzamala', 'Borno'), ('Gwoza', 'Borno'),
  ('Hawul', 'Borno'), ('Jere', 'Borno'), ('Kaga', 'Borno'), ('Kala/Balge', 'Borno'),
  ('Konduga', 'Borno'), ('Kukawa', 'Borno'), ('Kwaya Kusar', 'Borno'), ('Mafa', 'Borno'),
  ('Magumeri', 'Borno'), ('Maiduguri', 'Borno'), ('Marte', 'Borno'), ('Mobbar', 'Borno'),
  ('Monguno', 'Borno'), ('Ngala', 'Borno'), ('Nganzai', 'Borno'), ('Shani', 'Borno'),
  ('Abi', 'Cross River'), ('Akamkpa', 'Cross River'), ('Akpabuyo', 'Cross River'), ('Bakassi', 'Cross River'),
  ('Bekwara', 'Cross River'), ('Biase', 'Cross River'), ('Boki', 'Cross River'), ('Calabar South', 'Cross River'),
  ('Calabar-Municipal', 'Cross River'), ('Etung', 'Cross River'), ('Ikom', 'Cross River'), ('Obanliku', 'Cross River'),
  ('Obubra', 'Cross River'), ('Obudu', 'Cross River'), ('Odukpani', 'Cross River'), ('Ogoja', 'Cross River'),
  ('Yakurr', 'Cross River'), ('Yala', 'Cross River'), ('Aniocha North', 'Delta'), ('Aniocha South', 'Delta'),
  ('Bomadi', 'Delta'), ('Burutu', 'Delta'), ('Ethiope East', 'Delta'), ('Ethiope West', 'Delta'),
  ('Ika North East', 'Delta'), ('Ika South', 'Delta'), ('Isoko North', 'Delta'), ('Isoko South', 'Delta'),
  ('Ndokwa East', 'Delta'), ('Ndokwa West', 'Delta'), ('Okpe', 'Delta'), ('Oshimili North', 'Delta'),
  ('Oshimili South', 'Delta'), ('Patani', 'Delta'), ('Sapele', 'Delta'), ('Udu', 'Delta'),
  ('Ughelli North', 'Delta'), ('Ughelli South', 'Delta'), ('Ukwuani', 'Delta'), ('Uvwie', 'Delta'),
  ('Warri North', 'Delta'), ('Warri South', 'Delta'), ('Warri South West', 'Delta'), ('Abakaliki', 'Ebonyi'),
  ('Afikpo North', 'Ebonyi'), ('Afikpo South', 'Ebonyi'), ('Ebonyi', 'Ebonyi'), ('Ezza North', 'Ebonyi'),
  ('Ezza South', 'Ebonyi'), ('Ikwo', 'Ebonyi'), ('Ishielu', 'Ebonyi'), ('Ivo', 'Ebonyi'),
  ('Izzi', 'Ebonyi'), ('Ohaozara', 'Ebonyi'), ('Ohaukwu', 'Ebonyi'), ('Onicha', 'Ebonyi'),
  ('Akoko-Edo', 'Edo'), ('Egor', 'Edo'), ('Esan Central', 'Edo'), ('Esan North East', 'Edo'),
  ('Esan South East', 'Edo'), ('Esan West', 'Edo'), ('Etsako Central', 'Edo'), ('Etsako East', 'Edo'),
  ('Etsako West', 'Edo'), ('Igueben', 'Edo'), ('Ikpoba-Okha', 'Edo'), ('Oredo', 'Edo'),
  ('Orhionmwon', 'Edo'), ('Ovia North East', 'Edo'), ('Ovia South West', 'Edo'), ('Owan East', 'Edo'),
  ('Owan West', 'Edo'), ('Uhunmwonde', 'Edo'), ('Ado Ekiti', 'Ekiti'), ('Aiyekire (Gbonyin)', 'Ekiti'),
  ('Efon', 'Ekiti'), ('Ekiti East', 'Ekiti'), ('Ekiti South West', 'Ekiti'), ('Ekiti West', 'Ekiti'),
  ('Emure', 'Ekiti'), ('Ido-Osi', 'Ekiti'), ('Ijero', 'Ekiti'), ('Ikere', 'Ekiti'),
  ('Ikole', 'Ekiti'), ('Ilejemeji', 'Ekiti'), ('Irepodun/Ifelodun', 'Ekiti'), ('Ise/Orun', 'Ekiti'),
  ('Moba', 'Ekiti'), ('Oye', 'Ekiti'), ('Aninri', 'Enugu'), ('Awgu', 'Enugu'),
  ('Enugu East', 'Enugu'), ('Enugu North', 'Enugu'), ('Enugu South', 'Enugu'), ('Ezeagu', 'Enugu'),
  ('Igbo-Etiti', 'Enugu'), ('Igbo-Eze North', 'Enugu'), ('Igbo-Eze South', 'Enugu'), ('Isi-Uzo', 'Enugu'),
  ('Nkanu East', 'Enugu'), ('Nkanu West', 'Enugu'), ('Nsukka', 'Enugu'), ('Oji-River', 'Enugu'),
  ('Udenu', 'Enugu'), ('Udi', 'Enugu'), ('Uzo-Uwani', 'Enugu'), ('Abaji', 'FCT - Abuja'),
  ('Abuja Municipal', 'FCT - Abuja'), ('Bwari', 'FCT - Abuja'), ('Gwagwalada', 'FCT - Abuja'), ('Kuje', 'FCT - Abuja'),
  ('Kwali', 'FCT - Abuja'), ('Akko', 'Gombe'), ('Balanga', 'Gombe'), ('Billiri', 'Gombe'),
  ('Dukku', 'Gombe'), ('Funakaye', 'Gombe'), ('Gombe', 'Gombe'), ('Kaltungo', 'Gombe'),
  ('Kwami', 'Gombe'), ('Nafada', 'Gombe'), ('Shomgom', 'Gombe'), ('Yamaltu/Deba', 'Gombe'),
  ('Aboh-Mbaise', 'Imo'), ('Ahiazu-Mbaise', 'Imo'), ('Ehime-Mbano', 'Imo'), ('Ezinihitte', 'Imo'),
  ('Ideato North', 'Imo'), ('Ideato South', 'Imo'), ('Ihitte/Uboma', 'Imo'), ('Ikeduru', 'Imo'),
  ('Isiala Mbano', 'Imo'), ('Isu', 'Imo'), ('Mbaitoli', 'Imo'), ('Ngor-Okpala', 'Imo'),
  ('Njaba', 'Imo'), ('Nkwerre', 'Imo'), ('Nwangele', 'Imo'), ('Obowo', 'Imo'),
  ('Oguta', 'Imo'), ('Ohaji/Egbema', 'Imo'), ('Okigwe', 'Imo'), ('Orlu', 'Imo'),
  ('Orsu', 'Imo'), ('Oru East', 'Imo'), ('Oru West', 'Imo'), ('Owerri North', 'Imo'),
  ('Owerri West', 'Imo'), ('Owerri-Municipal', 'Imo'), ('Unuimo', 'Imo'), ('Auyo', 'Jigawa'),
  ('Babura', 'Jigawa'), ('Biriniwa', 'Jigawa'), ('Birni Kudu', 'Jigawa'), ('Buji', 'Jigawa'),
  ('Dutse', 'Jigawa'), ('Gagarawa', 'Jigawa'), ('Garki', 'Jigawa'), ('Gumel', 'Jigawa'),
  ('Guri', 'Jigawa'), ('Gwaram', 'Jigawa'), ('Gwiwa', 'Jigawa'), ('Hadejia', 'Jigawa'),
  ('Jahun', 'Jigawa'), ('Kafin Hausa', 'Jigawa'), ('Kaugama', 'Jigawa'), ('Kazaure', 'Jigawa'),
  ('Kiri Kasamma', 'Jigawa'), ('Kiyawa', 'Jigawa'), ('Maigatari', 'Jigawa'), ('Malam Madori', 'Jigawa'),
  ('Miga', 'Jigawa'), ('Ringim', 'Jigawa'), ('Roni', 'Jigawa'), ('Sule-Tankarkar', 'Jigawa'),
  ('Taura', 'Jigawa'), ('Yankwashi', 'Jigawa'), ('Birnin-Gwari', 'Kaduna'), ('Chikun', 'Kaduna'),
  ('Giwa', 'Kaduna'), ('Igabi', 'Kaduna'), ('Ikara', 'Kaduna'), ('Jaba', 'Kaduna'),
  ('Jema''a', 'Kaduna'), ('Kachia', 'Kaduna'), ('Kaduna North', 'Kaduna'), ('Kaduna South', 'Kaduna'),
  ('Kagarko', 'Kaduna'), ('Kajuru', 'Kaduna'), ('Kaura', 'Kaduna'), ('Kauru', 'Kaduna'),
  ('Kubau', 'Kaduna'), ('Kudan', 'Kaduna'), ('Lere', 'Kaduna'), ('Markafi', 'Kaduna'),
  ('Sabon-Gari', 'Kaduna'), ('Sanga', 'Kaduna'), ('Soba', 'Kaduna'), ('Zango-Kataf', 'Kaduna'),
  ('Zaria', 'Kaduna'), ('Ajingi', 'Kano'), ('Albasu', 'Kano'), ('Bagwai', 'Kano'),
  ('Bebeji', 'Kano'), ('Bichi', 'Kano'), ('Bunkure', 'Kano'), ('Dala', 'Kano'),
  ('Dambatta', 'Kano'), ('Dawakin Kudu', 'Kano'), ('Dawakin Tofa', 'Kano'), ('Doguwa', 'Kano'),
  ('Fagge', 'Kano'), ('Gabasawa', 'Kano'), ('Garko', 'Kano'), ('Garum Mallam', 'Kano'),
  ('Gaya', 'Kano'), ('Gezawa', 'Kano'), ('Gwale', 'Kano'), ('Gwarzo', 'Kano'),
  ('Kabo', 'Kano'), ('Kano Municipal', 'Kano'), ('Karaye', 'Kano'), ('Kibiya', 'Kano'),
  ('Kiru', 'Kano'), ('Kumbotso', 'Kano'), ('Kunchi', 'Kano'), ('Kura', 'Kano'),
  ('Madobi', 'Kano'), ('Makoda', 'Kano'), ('Minjibir', 'Kano'), ('Nasarawa', 'Kano'),
  ('Rano', 'Kano'), ('Rimin Gado', 'Kano'), ('Rogo', 'Kano'), ('Shanono', 'Kano'),
  ('Sumaila', 'Kano'), ('Takai', 'Kano'), ('Tarauni', 'Kano'), ('Tofa', 'Kano'),
  ('Tsanyawa', 'Kano'), ('Tudun Wada', 'Kano'), ('Ungogo', 'Kano'), ('Warawa', 'Kano'),
  ('Wudil', 'Kano'), ('Bakori', 'Katsina'), ('Batagarawa', 'Katsina'), ('Batsari', 'Katsina'),
  ('Baure', 'Katsina'), ('Bindawa', 'Katsina'), ('Charanchi', 'Katsina'), ('Dan Musa', 'Katsina'),
  ('Dandume', 'Katsina'), ('Danja', 'Katsina'), ('Daura', 'Katsina'), ('Dutsi', 'Katsina'),
  ('Dutsin-Ma', 'Katsina'), ('Faskari', 'Katsina'), ('Funtua', 'Katsina'), ('Ingawa', 'Katsina'),
  ('Jibia', 'Katsina'), ('Kafur', 'Katsina'), ('Kaita', 'Katsina'), ('Kankara', 'Katsina'),
  ('Kankia', 'Katsina'), ('Katsina', 'Katsina'), ('Kurfi', 'Katsina'), ('Kusada', 'Katsina'),
  ('Mai''adua', 'Katsina'), ('Malumfashi', 'Katsina'), ('Mani', 'Katsina'), ('Mashi', 'Katsina'),
  ('Matazu', 'Katsina'), ('Musawa', 'Katsina'), ('Rimi', 'Katsina'), ('Sabuwa', 'Katsina'),
  ('Safana', 'Katsina'), ('Sandamu', 'Katsina'), ('Zango', 'Katsina'), ('Aleiro', 'Kebbi'),
  ('Arewa-Dandi', 'Kebbi'), ('Argungu', 'Kebbi'), ('Augie', 'Kebbi'), ('Bagudo', 'Kebbi'),
  ('Birnin Kebbi', 'Kebbi'), ('Bunza', 'Kebbi'), ('Dandi', 'Kebbi'), ('Fakai', 'Kebbi'),
  ('Gwandu', 'Kebbi'), ('Jega', 'Kebbi'), ('Kalgo', 'Kebbi'), ('Koko/Besse', 'Kebbi'),
  ('Maiyama', 'Kebbi'), ('Ngaski', 'Kebbi'), ('Sakaba', 'Kebbi'), ('Shanga', 'Kebbi'),
  ('Suru', 'Kebbi'), ('Wasagu/Danko', 'Kebbi'), ('Yauri', 'Kebbi'), ('Zuru', 'Kebbi'),
  ('Adavi', 'Kogi'), ('Ajaokuta', 'Kogi'), ('Ankpa', 'Kogi'), ('Bassa', 'Kogi'),
  ('Dekina', 'Kogi'), ('Ibaji', 'Kogi'), ('Idah', 'Kogi'), ('Igalamela-Odolu', 'Kogi'),
  ('Ijumu', 'Kogi'), ('Kabba/Bunu', 'Kogi'), ('Kogi', 'Kogi'), ('Lokoja', 'Kogi'),
  ('Mopa-Muro', 'Kogi'), ('Ofu', 'Kogi'), ('Ogori/Magongo', 'Kogi'), ('Okehi', 'Kogi'),
  ('Okene', 'Kogi'), ('Olamabolo', 'Kogi'), ('Omala', 'Kogi'), ('Yagba East', 'Kogi'),
  ('Yagba West', 'Kogi'), ('Asa', 'Kwara'), ('Baruten', 'Kwara'), ('Edu', 'Kwara'),
  ('Ekiti', 'Kwara'), ('Ifelodun', 'Kwara'), ('Ilorin East', 'Kwara'), ('Ilorin South', 'Kwara'),
  ('Ilorin West', 'Kwara'), ('Irepodun', 'Kwara'), ('Isin', 'Kwara'), ('Kaiama', 'Kwara'),
  ('Moro', 'Kwara'), ('Offa', 'Kwara'), ('Oke-Ero', 'Kwara'), ('Oyun', 'Kwara'),
  ('Pategi', 'Kwara'), ('Agege', 'Lagos'), ('Ajeromi-Ifelodun', 'Lagos'), ('Alimosho', 'Lagos'),
  ('Amuwo-Odofin', 'Lagos'), ('Apapa', 'Lagos'), ('Badagry', 'Lagos'), ('Epe', 'Lagos'),
  ('Eti-Osa', 'Lagos'), ('Ibeju/Lekki', 'Lagos'), ('Ifako-Ijaye', 'Lagos'), ('Ikeja', 'Lagos'),
  ('Ikorodu', 'Lagos'), ('Kosofe', 'Lagos'), ('Lagos Island', 'Lagos'), ('Lagos Mainland', 'Lagos'),
  ('Mushin', 'Lagos'), ('Ojo', 'Lagos'), ('Oshodi-Isolo', 'Lagos'), ('Shomolu', 'Lagos'),
  ('Surulere', 'Lagos'), ('Akwanga', 'Nasarawa'), ('Awe', 'Nasarawa'), ('Doma', 'Nasarawa'),
  ('Karu', 'Nasarawa'), ('Keana', 'Nasarawa'), ('Keffi', 'Nasarawa'), ('Kokona', 'Nasarawa'),
  ('Lafia', 'Nasarawa'), ('Nasarawa', 'Nasarawa'), ('Nasarawa-Eggon', 'Nasarawa'), ('Obi', 'Nasarawa'),
  ('Toto', 'Nasarawa'), ('Wamba', 'Nasarawa'), ('Agaie', 'Niger'), ('Agwara', 'Niger'),
  ('Bida', 'Niger'), ('Borgu', 'Niger'), ('Bosso', 'Niger'), ('Chanchaga', 'Niger'),
  ('Edati', 'Niger'), ('Gbako', 'Niger'), ('Gurara', 'Niger'), ('Katcha', 'Niger'),
  ('Kontagora', 'Niger'), ('Lapai', 'Niger'), ('Lavun', 'Niger'), ('Magama', 'Niger'),
  ('Mariga', 'Niger'), ('Mashegu', 'Niger'), ('Mokwa', 'Niger'), ('Muya', 'Niger'),
  ('Paikoro', 'Niger'), ('Rafi', 'Niger'), ('Rijau', 'Niger'), ('Shiroro', 'Niger'),
  ('Suleja', 'Niger'), ('Tafa', 'Niger'), ('Wushishi', 'Niger'), ('Abeokuta North', 'Ogun'),
  ('Abeokuta South', 'Ogun'), ('Ado-Odo/Ota', 'Ogun'), ('Egbado North', 'Ogun'), ('Egbado South', 'Ogun'),
  ('Ewekoro', 'Ogun'), ('Ifo', 'Ogun'), ('Ijebu East', 'Ogun'), ('Ijebu North', 'Ogun'),
  ('Ijebu North East', 'Ogun'), ('Ijebu Ode', 'Ogun'), ('Ikenne', 'Ogun'), ('Imeko-Afon', 'Ogun'),
  ('Ipokia', 'Ogun'), ('Obafemi-Owode', 'Ogun'), ('Odeda', 'Ogun'), ('Odogbolu', 'Ogun'),
  ('Ogun waterside', 'Ogun'), ('Remo North', 'Ogun'), ('Shagamu', 'Ogun'), ('Akoko North East', 'Ondo'),
  ('Akoko North West', 'Ondo'), ('Akoko South East', 'Ondo'), ('Akoko South West', 'Ondo'), ('Akure North', 'Ondo'),
  ('Akure South', 'Ondo'), ('Ese-Odo', 'Ondo'), ('Idanre', 'Ondo'), ('Ifedore', 'Ondo'),
  ('Ilaje', 'Ondo'), ('Ile-Oluji-Okeigbo', 'Ondo'), ('Irele', 'Ondo'), ('Odigbo', 'Ondo'),
  ('Okitipupa', 'Ondo'), ('Ondo East', 'Ondo'), ('Ondo West', 'Ondo'), ('Ose', 'Ondo'),
  ('Owo', 'Ondo'), ('Aiyedade', 'Osun'), ('Aiyedire', 'Osun'), ('Atakumosa East', 'Osun'),
  ('Atakumosa West', 'Osun'), ('Boluwaduro', 'Osun'), ('Boripe', 'Osun'), ('Ede North', 'Osun'),
  ('Ede South', 'Osun'), ('Egbedore', 'Osun'), ('Ejigbo', 'Osun'), ('Ife Central', 'Osun'),
  ('Ife East', 'Osun'), ('Ife North', 'Osun'), ('Ife South', 'Osun'), ('Ifedayo', 'Osun'),
  ('Ifelodun', 'Osun'), ('Ila', 'Osun'), ('Ilesha East', 'Osun'), ('Ilesha West', 'Osun'),
  ('Irepodun', 'Osun'), ('Irewole', 'Osun'), ('Isokan', 'Osun'), ('Iwo', 'Osun'),
  ('Obokun', 'Osun'), ('Odo-Otin', 'Osun'), ('Ola-oluwa', 'Osun'), ('Olorunda', 'Osun'),
  ('Oriade', 'Osun'), ('Orolu', 'Osun'), ('Osogbo', 'Osun'), ('Afijio', 'Oyo'),
  ('Akinyele', 'Oyo'), ('Atiba', 'Oyo'), ('Atigbo', 'Oyo'), ('Egbeda', 'Oyo'),
  ('Ibadan North', 'Oyo'), ('Ibadan North East', 'Oyo'), ('Ibadan North West', 'Oyo'), ('Ibadan South East', 'Oyo'),
  ('Ibadan South West', 'Oyo'), ('Ibarapa Central', 'Oyo'), ('Ibarapa East', 'Oyo'), ('Ibarapa North', 'Oyo'),
  ('Ido', 'Oyo'), ('Irepo', 'Oyo'), ('Iseyin', 'Oyo'), ('Itesiwaju', 'Oyo'),
  ('Iwajowa', 'Oyo'), ('Kajola', 'Oyo'), ('Lagelu', 'Oyo'), ('Ogbomosho North', 'Oyo'),
  ('Ogbomosho South', 'Oyo'), ('Ogo Oluwa', 'Oyo'), ('Olorunsogo', 'Oyo'), ('Oluyole', 'Oyo'),
  ('Ona-Ara', 'Oyo'), ('Orelope', 'Oyo'), ('Ori Ire', 'Oyo'), ('Oyo East', 'Oyo'),
  ('Oyo West', 'Oyo'), ('Saki East', 'Oyo'), ('Saki West', 'Oyo'), ('Surulere', 'Oyo'),
  ('Barikin Ladi', 'Plateau'), ('Bassa', 'Plateau'), ('Bokkos', 'Plateau'), ('Jos East', 'Plateau'),
  ('Jos North', 'Plateau'), ('Jos South', 'Plateau'), ('Kanam', 'Plateau'), ('Kanke', 'Plateau'),
  ('Langtang North', 'Plateau'), ('Langtang South', 'Plateau'), ('Mangu', 'Plateau'), ('Mikang', 'Plateau'),
  ('Pankshin', 'Plateau'), ('Qua''an Pan', 'Plateau'), ('Riyom', 'Plateau'), ('Shendam', 'Plateau'),
  ('Wase', 'Plateau'), ('Abua/Odual', 'Rivers'), ('Ahoada East', 'Rivers'), ('Ahoada West', 'Rivers'),
  ('Akuku Toru', 'Rivers'), ('Andoni', 'Rivers'), ('Asari-Toru', 'Rivers'), ('Bonny', 'Rivers'),
  ('Degema', 'Rivers'), ('Eleme', 'Rivers'), ('Emohua', 'Rivers'), ('Etche', 'Rivers'),
  ('Gokana', 'Rivers'), ('Ikwerre', 'Rivers'), ('Khana', 'Rivers'), ('Obia/Akpor', 'Rivers'),
  ('Ogba/Egbema/Ndoni', 'Rivers'), ('Ogu/Bolo', 'Rivers'), ('Okrika', 'Rivers'), ('Omumma', 'Rivers'),
  ('Opobo/Nkoro', 'Rivers'), ('Oyigbo', 'Rivers'), ('Port-Harcourt', 'Rivers'), ('Tai', 'Rivers'),
  ('Binji', 'Sokoto'), ('Bodinga', 'Sokoto'), ('Dange-Shuni', 'Sokoto'), ('Gada', 'Sokoto'),
  ('Goronyo', 'Sokoto'), ('Gudu', 'Sokoto'), ('Gwadabawa', 'Sokoto'), ('Illela', 'Sokoto'),
  ('Isa', 'Sokoto'), ('Kebbe', 'Sokoto'), ('Kware', 'Sokoto'), ('Rabah', 'Sokoto'),
  ('Sabon Birni', 'Sokoto'), ('Shagari', 'Sokoto'), ('Silame', 'Sokoto'), ('Sokoto North', 'Sokoto'),
  ('Sokoto South', 'Sokoto'), ('Tambuwal', 'Sokoto'), ('Tangaza', 'Sokoto'), ('Tureta', 'Sokoto'),
  ('Wamako', 'Sokoto'), ('Wurno', 'Sokoto'), ('Yabo', 'Sokoto'), ('Ardo-Kola', 'Taraba'),
  ('Bali', 'Taraba'), ('Donga', 'Taraba'), ('Gashaka', 'Taraba'), ('Gassol', 'Taraba'),
  ('Ibi', 'Taraba'), ('Jalingo', 'Taraba'), ('Karim-Lamido', 'Taraba'), ('Kurmi', 'Taraba'),
  ('Lau', 'Taraba'), ('Sardauna', 'Taraba'), ('Takum', 'Taraba'), ('Ussa', 'Taraba'),
  ('Wukari', 'Taraba'), ('Yorro', 'Taraba'), ('Zing', 'Taraba'), ('Bade', 'Yobe'),
  ('Bursari', 'Yobe'), ('Damaturu', 'Yobe'), ('Fika', 'Yobe'), ('Fune', 'Yobe'),
  ('Geidam', 'Yobe'), ('Gujba', 'Yobe'), ('Gulani', 'Yobe'), ('Jakusko', 'Yobe'),
  ('Karasuwa', 'Yobe'), ('Machina', 'Yobe'), ('Nangere', 'Yobe'), ('Nguru', 'Yobe'),
  ('Potiskum', 'Yobe'), ('Tarmua', 'Yobe'), ('Yunusari', 'Yobe'), ('Yusufari', 'Yobe'),
  ('Anka', 'Zamfara'), ('Bakura', 'Zamfara'), ('Birnin Magaji', 'Zamfara'), ('Bukkuyum', 'Zamfara'),
  ('Bungudu', 'Zamfara'), ('Gummi', 'Zamfara'), ('Gusau', 'Zamfara'), ('Kaura Namoda', 'Zamfara'),
  ('Maradun', 'Zamfara'), ('Maru', 'Zamfara'), ('Shinkafi', 'Zamfara'), ('Talata Mafara', 'Zamfara'),
  ('Tsafe', 'Zamfara'), ('Zurmi', 'Zamfara')
on conflict (name, state_name) do nothing;

drop function if exists pg_temp.ensure_policy(text, text, text, text);

-- ============================================================================
-- Verify after running:
--   select count(*) from public.states;               -- 37
--   select count(*) from public.lgas;                 -- 774
--   select l.state_name, count(*) from public.lgas l group by 1 order by 1;
--   select * from public.group_admins;                -- your admin email
-- ============================================================================
