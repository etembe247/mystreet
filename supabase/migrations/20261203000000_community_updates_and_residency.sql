-- MY STREET — open community updates, realtime delivery and residency checks.
--
-- Run AFTER 20261202000000_community_desk.sql on an existing database.
-- Fresh projects use supabase/install_full_backend.sql, which already contains
-- this file (section 10). Everything is additive.

begin;

/* ------------------------------------------------------------------ */
/* 1. Every member can share information; moderators stay official     */
/* ------------------------------------------------------------------ */
drop policy if exists "moderators publish notices" on public.community_notices;
create policy "members publish community updates" on public.community_notices
  for insert to authenticated with check (
    author_id = auth.uid()
    and (public.is_mod() or (not official and public.is_member(community_id)))
  );

-- A neighbour can take back their own information, but cannot rewrite it after
-- posting and cannot touch an official moderator notice.
drop policy if exists "authors retract their updates" on public.community_notices;
create policy "authors retract their updates" on public.community_notices
  for update to authenticated
  using (author_id = auth.uid() and not official)
  with check (author_id = auth.uid() and not official);

create or replace function public.guard_notice_edit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_mod() then
    new.community_id := old.community_id;
    new.author_id := old.author_id;
    new.kind := old.kind;
    new.severity := old.severity;
    new.title := old.title;
    new.body := old.body;
    new.official := old.official;
    new.expires_at := old.expires_at;
    new.created_at := old.created_at;
  end if;
  return new;
end $$;
drop trigger if exists community_notices_guard on public.community_notices;
create trigger community_notices_guard before update on public.community_notices
  for each row execute function public.guard_notice_edit();

/* ------------------------------------------------------------------ */
/* 2. Realtime: new desk items reach every open phone                  */
/* ------------------------------------------------------------------ */
do $$
declare _table text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach _table in array array[
      'posts', 'community_notices', 'community_polls',
      'poll_options', 'poll_votes', 'opportunity_posts'
    ] loop
      if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = _table
      ) then
        execute format('alter publication supabase_realtime add table public.%I', _table);
      end if;
    end loop;
  end if;
end $$;

/* ------------------------------------------------------------------ */
/* 3. Residency: three days of location, or another reviewed method    */
/* ------------------------------------------------------------------ */
alter table public.communities
  add column if not exists latitude double precision,
  add column if not exists longitude double precision,
  add column if not exists radius_m integer not null default 1500;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'communities_radius_valid') then
    alter table public.communities
      add constraint communities_radius_valid check (radius_m between 100 and 50000);
  end if;
end $$;

create table if not exists public.residency_checks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  community_id uuid not null references public.communities(id) on delete cascade,
  method text not null default 'location' check (method in ('location','document','neighbour','moderator')),
  status text not null default 'collecting' check (status in ('collecting','ready','confirmed','rejected','cancelled')),
  reference text not null default ('RES-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))),
  centre_lat double precision,
  centre_lng double precision,
  radius_m integer not null default 1500,
  days_confirmed integer not null default 0,
  started_at timestamptz not null default now(),
  confirm_after timestamptz not null default now() + interval '3 days',
  confirmed_at timestamptz,
  note text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists residency_checks_user on public.residency_checks (user_id, created_at desc);
create unique index if not exists residency_checks_one_open
  on public.residency_checks (user_id, community_id)
  where status in ('collecting','ready');
grant select on public.residency_checks to authenticated;
grant all on public.residency_checks to service_role;
alter table public.residency_checks enable row level security;

create policy "own or moderated residency checks" on public.residency_checks
  for select to authenticated using (user_id = auth.uid() or public.is_mod());

create table if not exists public.residency_pings (
  id uuid primary key default gen_random_uuid(),
  check_id uuid not null references public.residency_checks(id) on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  accuracy_m double precision,
  ping_day date not null default ((now() at time zone 'utc')::date),
  created_at timestamptz not null default now(),
  unique (check_id, ping_day)
);
create index if not exists residency_pings_check on public.residency_pings (check_id, ping_day desc);
grant select on public.residency_pings to authenticated;
grant all on public.residency_pings to service_role;
alter table public.residency_pings enable row level security;

create policy "own or moderated residency pings" on public.residency_pings
  for select to authenticated using (user_id = auth.uid() or public.is_mod());

-- Distance in metres on a sphere. Works for every country without a map key.
create or replace function public.distance_metres(
  _lat1 double precision, _lng1 double precision,
  _lat2 double precision, _lng2 double precision
) returns double precision language sql immutable as $$
  select 6371000 * 2 * asin(least(1, sqrt(
    power(sin(radians((_lat2 - _lat1) / 2)), 2)
    + cos(radians(_lat1)) * cos(radians(_lat2)) * power(sin(radians((_lng2 - _lng1) / 2)), 2)
  )));
$$;

-- The profile guard must let the database (and only the database) set the flag.
create or replace function public.guard_profile_flags() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_mod() then
    new.phone_verified := old.phone_verified;
    if current_setting('my_street.residency_confirm', true) is distinct from 'on' then
      new.address_verified := old.address_verified;
    end if;
    new.identity_verified := old.identity_verified;
    if current_setting('my_street.username_change', true) is distinct from 'on' then
      new.username := old.username;
      new.username_changed_at := old.username_changed_at;
    end if;
  end if;
  return new;
end $$;

create or replace function public.start_residency_check(
  _community uuid,
  _lat double precision,
  _lng double precision,
  _accuracy double precision default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  _claim uuid;
  _centre_lat double precision;
  _centre_lng double precision;
  _radius integer := 1500;
begin
  if auth.uid() is null then raise exception 'Sign in to start a residency check'; end if;
  if not public.is_member(_community) then
    raise exception 'Join this community before checking residency';
  end if;
  if _lat is null or _lng is null or _lat not between -90 and 90 or _lng not between -180 and 180 then
    raise exception 'A valid location is needed for the location check';
  end if;
  if exists (
    select 1 from public.residency_checks
    where user_id = auth.uid() and community_id = _community
      and status in ('collecting','ready')
  ) then
    raise exception 'A residency check is already running for this street';
  end if;

  select latitude, longitude, coalesce(radius_m, 1500)
    into _centre_lat, _centre_lng, _radius
    from public.communities where id = _community;
  if _centre_lat is null or _centre_lng is null then
    _centre_lat := _lat;
    _centre_lng := _lng;
  end if;

  insert into public.residency_checks (user_id, community_id, centre_lat, centre_lng, radius_m)
  values (auth.uid(), _community, _centre_lat, _centre_lng, _radius)
  returning id into _claim;

  perform public.record_residency_ping(_claim, _lat, _lng, _accuracy);
  return _claim;
end $$;

create or replace function public.record_residency_ping(
  _check uuid,
  _lat double precision,
  _lng double precision,
  _accuracy double precision default null
) returns integer language plpgsql security definer set search_path = public as $$
declare
  _claim public.residency_checks;
  _days integer;
begin
  select * into _claim from public.residency_checks
    where id = _check and user_id = auth.uid() for update;
  if _claim.id is null then raise exception 'This residency check is not yours'; end if;
  if _claim.status in ('confirmed','cancelled','rejected') then
    raise exception 'This residency check is closed';
  end if;
  if _lat is null or _lng is null or _lat not between -90 and 90 or _lng not between -180 and 180 then
    raise exception 'A valid location is needed for the check';
  end if;
  if public.distance_metres(_claim.centre_lat, _claim.centre_lng, _lat, _lng)
      > coalesce(_claim.radius_m, 1500) then
    raise exception 'This location is too far from the street centre to count';
  end if;

  insert into public.residency_pings (check_id, user_id, latitude, longitude, accuracy_m)
  values (_claim.id, auth.uid(), _lat, _lng, _accuracy)
  on conflict (check_id, ping_day) do nothing;

  select count(*) into _days from public.residency_pings where check_id = _claim.id;

  update public.residency_checks
    set days_confirmed = _days,
        status = case
          when _days >= 3 and now() >= confirm_after then 'ready'
          else 'collecting'
        end
    where id = _claim.id;

  return _days;
end $$;

create or replace function public.confirm_residency(_check uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare _claim public.residency_checks;
begin
  select * into _claim from public.residency_checks
    where id = _check and user_id = auth.uid() for update;
  if _claim.id is null then raise exception 'This residency check is not yours'; end if;
  if _claim.status = 'confirmed' then return true; end if;
  if _claim.status in ('cancelled','rejected') then
    raise exception 'This residency check is closed';
  end if;
  if _claim.days_confirmed < 3 or now() < _claim.confirm_after then
    raise exception 'Residency needs three different days of location checks';
  end if;

  update public.residency_checks
    set status = 'confirmed', confirmed_at = now()
    where id = _claim.id;

  perform set_config('my_street.residency_confirm', 'on', true);
  update public.profiles set address_verified = true where id = auth.uid();

  insert into public.verification_requests (user_id, kind, reference, status, review_note, reviewed_at)
  values (
    auth.uid(),
    'address',
    left('Location residency ' || _claim.reference, 200),
    'approved',
    'Confirmed automatically by three days of location checks inside the community',
    now()
  );

  return true;
end $$;

create or replace function public.cancel_residency_check(_check uuid)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  update public.residency_checks
    set status = 'cancelled'
    where id = _check and user_id = auth.uid()
      and status in ('collecting','ready');
  if not found then raise exception 'No open residency check to cancel'; end if;
  return true;
end $$;

-- Other methods: a neighbour attestation or a moderator visit is reviewed by a
-- person instead of the clock. The request lands in the existing moderation queue.
create or replace function public.request_residency_review(
  _community uuid,
  _method text,
  _note text default ''
) returns uuid language plpgsql security definer set search_path = public as $$
declare _id uuid;
begin
  if auth.uid() is null then raise exception 'Sign in to request residency review'; end if;
  if not public.is_member(_community) then
    raise exception 'Join this community before requesting residency review';
  end if;
  if _method not in ('neighbour','moderator') then
    raise exception 'Choose a supported review method';
  end if;
  insert into public.verification_requests (user_id, kind, reference, status)
  values (
    auth.uid(),
    'address',
    left(
      case when _method = 'neighbour' then 'Neighbour attestation' else 'Moderator visit' end
      || coalesce(nullif(': ' || btrim(_note), ''), ''),
      200
    ),
    'pending'
  )
  returning id into _id;
  return _id;
end $$;

revoke all on function public.start_residency_check(uuid, double precision, double precision, double precision) from public;
revoke all on function public.record_residency_ping(uuid, double precision, double precision, double precision) from public;
revoke all on function public.confirm_residency(uuid) from public;
revoke all on function public.cancel_residency_check(uuid) from public;
revoke all on function public.request_residency_review(uuid, text, text) from public;
grant execute on function public.start_residency_check(uuid, double precision, double precision, double precision) to authenticated;
grant execute on function public.record_residency_ping(uuid, double precision, double precision, double precision) to authenticated;
grant execute on function public.confirm_residency(uuid) to authenticated;
grant execute on function public.cancel_residency_check(uuid) to authenticated;
grant execute on function public.request_residency_review(uuid, text, text) to authenticated;

commit;
