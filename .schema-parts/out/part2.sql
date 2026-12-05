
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
