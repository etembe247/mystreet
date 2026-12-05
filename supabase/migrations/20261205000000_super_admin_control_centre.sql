-- ==================================================================
-- MY STREET — SUPER ADMIN CONTROL CENTRE
--
-- This module adds administrative roles, enforcement, verification,
-- street and group administration, settings and an append-only audit
-- trail. Every rule is enforced by PostgreSQL and Row Level Security;
-- the /admin route only renders what these functions return.
--
-- Roles live in public.admin_roles (not the legacy app_role enum) so a
-- street administrator can be scoped to one community and a platform
-- administrator can hold an explicit permission list.
--
-- The platform owner is provisioned by public.provision_platform_owner(),
-- which is executable by service_role only. No browser form can create a
-- Super Admin.
-- ==================================================================

/* ------------------------------------------------------------------ */
/* 13.1 Columns the control centre manages                            */
/* ------------------------------------------------------------------ */

alter table public.communities add column if not exists description text not null default '';
alter table public.communities add column if not exists rules text not null default '';
alter table public.communities add column if not exists archived_at timestamptz;
alter table public.communities add column if not exists archived_reason text not null default '';

alter table public.posts add column if not exists comments_locked boolean not null default false;
alter table public.posts add column if not exists pinned_at timestamptz;

alter table public.comments add column if not exists hidden boolean not null default false;
alter table public.comments add column if not exists hidden_reason text not null default '';

alter table public.conversations add column if not exists suspended_at timestamptz;
alter table public.conversations add column if not exists suspended_reason text not null default '';
alter table public.conversations add column if not exists official boolean not null default false;

alter table public.businesses add column if not exists suspended_at timestamptz;
alter table public.businesses add column if not exists suspended_reason text not null default '';

alter table public.community_places add column if not exists review_status text not null default 'published';
alter table public.community_places add column if not exists reviewed_by uuid;
alter table public.community_places add column if not exists reviewed_at timestamptz;
alter table public.community_places add column if not exists archived_at timestamptz;

alter table public.verification_requests add column if not exists method text not null default 'document';

alter table public.reports add column if not exists status text not null default 'open';
alter table public.reports add column if not exists handled_by uuid;
alter table public.reports add column if not exists handled_at timestamptz;

alter table public.message_reports add column if not exists status text not null default 'open';
alter table public.message_reports add column if not exists handled_by uuid;
alter table public.message_reports add column if not exists handled_at timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'community_places_review_status_valid') then
    alter table public.community_places add constraint community_places_review_status_valid
      check (review_status in ('published','pending','rejected'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'reports_status_valid') then
    alter table public.reports add constraint reports_status_valid
      check (status in ('open','dismissed','actioned'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'message_reports_status_valid') then
    alter table public.message_reports add constraint message_reports_status_valid
      check (status in ('open','dismissed','actioned'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'verification_method_valid') then
    alter table public.verification_requests add constraint verification_method_valid
      check (method in ('document','neighbour','street_admin','in_person','landlord','location','owner_exception'));
  end if;
end $$;

alter table public.verification_requests drop constraint if exists verification_status_valid;
alter table public.verification_requests add constraint verification_status_valid
  check (status in ('pending','info_requested','approved','rejected','revoked'));

/* ------------------------------------------------------------------ */
/* 13.2 Administrative roles                                          */
/* ------------------------------------------------------------------ */

create table if not exists public.admin_roles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null,
  community_id uuid references public.communities(id) on delete cascade,
  permissions text[] not null default '{}',
  granted_by uuid,
  granted_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoked_by uuid,
  note text not null default '',
  constraint admin_roles_role_valid check (role in ('super_admin','platform_admin','moderator','verification_reviewer','street_admin')),
  constraint admin_roles_scope_shape check ((role = 'street_admin') = (community_id is not null)),
  constraint admin_roles_note_length check (char_length(note) <= 300)
);
create unique index if not exists admin_roles_one_active
  on public.admin_roles (user_id, role, coalesce(community_id, '00000000-0000-0000-0000-000000000000'::uuid))
  where revoked_at is null;
create index if not exists admin_roles_user on public.admin_roles (user_id) where revoked_at is null;

grant select on public.admin_roles to authenticated;
grant all on public.admin_roles to service_role;
alter table public.admin_roles enable row level security;
drop policy if exists "read own administrative roles" on public.admin_roles;
create policy "read own administrative roles" on public.admin_roles
  for select to authenticated using (user_id = auth.uid());

create table if not exists public.platform_owner (
  singleton boolean primary key default true,
  user_id uuid not null references public.profiles(id) on delete cascade,
  provisioned_at timestamptz not null default now(),
  note text not null default '',
  constraint platform_owner_singleton check (singleton)
);
grant all on public.platform_owner to service_role;
alter table public.platform_owner enable row level security;

/* Only the server-side provisioning function may write these rows. */
create or replace function public.guard_owner_provisioning() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'platform_owner' then
    if current_setting('my_street.owner_provision', true) is distinct from 'on' then
      raise exception 'The platform owner is provisioned by the server, not from the app';
    end if;
  elsif coalesce(to_jsonb(new)->>'role', '') = 'super_admin'
        and current_setting('my_street.owner_provision', true) is distinct from 'on' then
    raise exception 'Super Admin is provisioned by the platform owner, not granted from the app';
  end if;
  return new;
end $$;
drop trigger if exists admin_roles_guard on public.admin_roles;
create trigger admin_roles_guard before insert or update on public.admin_roles
  for each row execute function public.guard_owner_provisioning();
drop trigger if exists platform_owner_guard on public.platform_owner;
create trigger platform_owner_guard before insert or update on public.platform_owner
  for each row execute function public.guard_owner_provisioning();

/* ------------------------------------------------------------------ */
/* 13.4 Role checks                                                   */
/* ------------------------------------------------------------------ */

create or replace function public.admin_permissions_of(_user uuid default auth.uid())
returns text[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct perm), '{}'::text[])
  from (
    select unnest(
      case r.role
        when 'super_admin' then array['overview','users','content','streets','chat','publish','verification','businesses','map','reports','settings','roles','audit','private_messages']
        when 'platform_admin' then coalesce(r.permissions, '{}'::text[])
        when 'moderator' then array['overview','content','chat','reports','audit']
        when 'verification_reviewer' then array['overview','verification','businesses','map','audit']
        when 'street_admin' then array['overview','content','streets','reports','audit']
        else array[]::text[]
      end
    ) as perm
    from public.admin_roles r
    where r.user_id = _user and r.revoked_at is null
  ) s;
$$;
revoke all on function public.admin_permissions_of(uuid) from public;
grant execute on function public.admin_permissions_of(uuid) to authenticated;

create or replace function public.admin_can(_permission text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(_permission = any(public.admin_permissions_of(auth.uid())), false);
$$;
revoke all on function public.admin_can(text) from public;
grant execute on function public.admin_can(text) to authenticated;

create or replace function public.is_super_admin(_user uuid default auth.uid())
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.admin_roles
    where user_id = _user and role = 'super_admin' and revoked_at is null
  );
$$;
revoke all on function public.is_super_admin(uuid) from public;
grant execute on function public.is_super_admin(uuid) to authenticated;

/* NULL means every street; a street administrator gets only their streets. */
create or replace function public.admin_scopes(_user uuid default auth.uid())
returns uuid[] language sql stable security definer set search_path = public as $$
  select case
    when (select count(*) from public.admin_roles r
          where r.user_id = _user and r.revoked_at is null and r.role <> 'street_admin') > 0 then null
    else (select coalesce(array_agg(r.community_id), '{}'::uuid[]) from public.admin_roles r
          where r.user_id = _user and r.revoked_at is null and r.role = 'street_admin')
  end;
$$;
revoke all on function public.admin_scopes(uuid) from public;
grant execute on function public.admin_scopes(uuid) to authenticated;

create or replace function public.admin_scope_ok(_community uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select _community is null
    or public.admin_scopes() is null
    or _community = any(public.admin_scopes());
$$;
revoke all on function public.admin_scope_ok(uuid) from public;
grant execute on function public.admin_scope_ok(uuid) to authenticated;

create or replace function public.admin_me()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'user_id', auth.uid(),
    'display_name', coalesce((select display_name from public.profiles where id = auth.uid()), ''),
    'is_owner', public.is_super_admin(auth.uid()),
    'roles', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.id, 'role', r.role, 'community_id', r.community_id,
        'community_name', c.name, 'permissions', r.permissions))
      from public.admin_roles r
      left join public.communities c on c.id = r.community_id
      where r.user_id = auth.uid() and r.revoked_at is null
    ), '[]'::jsonb),
    'permissions', public.admin_permissions_of(auth.uid()),
    'scopes', to_jsonb(coalesce(public.admin_scopes(), '{}'::uuid[])),
    'all_streets', public.admin_scopes() is null
  );
$$;
revoke all on function public.admin_me() from public;
grant execute on function public.admin_me() to authenticated;

create or replace function public.admin_audit_write(
  _action text, _entity text, _entity_id uuid,
  _before jsonb default null, _after jsonb default null,
  _reason text default ''
) returns uuid language plpgsql security definer set search_path = public as $$
declare _id uuid;
begin
  insert into public.admin_audit (actor_id, action, entity, entity_id, before_state, after_state, reason)
  values (auth.uid(), _action, _entity, _entity_id, _before, _after, left(coalesce(_reason, ''), 500))
  returning id into _id;
  return _id;
end $$;
revoke all on function public.admin_audit_write(text,text,uuid,jsonb,jsonb,text) from public;

/* ------------------------------------------------------------------ */
/* 13.3 Enforcement, notes, audit and archived content                */
/* ------------------------------------------------------------------ */

create table if not exists public.account_enforcements (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  action text not null,
  reason text not null,
  issued_by uuid not null default auth.uid(),
  starts_at timestamptz not null default now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  revoked_by uuid,
  revoked_reason text not null default '',
  appeal_status text not null default 'none',
  appeal_text text not null default '',
  appeal_at timestamptz,
  appeal_decided_by uuid,
  appeal_decided_at timestamptz,
  appeal_note text not null default '',
  created_at timestamptz not null default now(),
  constraint account_enforcements_action_valid check (action in
    ('suspend','ban','restrict_posting','restrict_commenting','restrict_messaging','restrict_group_participation')),
  constraint account_enforcements_appeal_valid check (appeal_status in ('none','open','upheld','overturned')),
  constraint account_enforcements_reason_length check (char_length(btrim(reason)) between 3 and 500)
);
create index if not exists account_enforcements_user on public.account_enforcements (user_id, created_at desc);
create index if not exists account_enforcements_live on public.account_enforcements (user_id)
  where revoked_at is null;

grant select on public.account_enforcements to authenticated;
grant all on public.account_enforcements to service_role;
alter table public.account_enforcements enable row level security;
drop policy if exists "read own enforcement or administer" on public.account_enforcements;
create policy "read own enforcement or administer" on public.account_enforcements
  for select to authenticated using (user_id = auth.uid() or public.admin_can('users'));

create table if not exists public.admin_notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  author_id uuid not null default auth.uid(),
  body text not null,
  created_at timestamptz not null default now(),
  constraint admin_notes_body_length check (char_length(btrim(body)) between 2 and 2000)
);
grant select on public.admin_notes to authenticated;
grant all on public.admin_notes to service_role;
alter table public.admin_notes enable row level security;
drop policy if exists "administrators read notes" on public.admin_notes;
create policy "administrators read notes" on public.admin_notes
  for select to authenticated using (public.admin_can('users'));

create table if not exists public.admin_audit (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid,
  action text not null,
  entity text not null,
  entity_id uuid,
  before_state jsonb,
  after_state jsonb,
  reason text not null default '',
  request_ref text not null default '',
  created_at timestamptz not null default now(),
  constraint admin_audit_action_length check (char_length(action) between 2 and 80)
);
create index if not exists admin_audit_created on public.admin_audit (created_at desc);
grant select on public.admin_audit to authenticated;
grant all on public.admin_audit to service_role;
alter table public.admin_audit enable row level security;
drop policy if exists "administrators read the audit trail" on public.admin_audit;
create policy "administrators read the audit trail" on public.admin_audit
  for select to authenticated using (public.admin_can('audit'));

/* The originals of anything a moderator removes stay here, readable only by
   content administrators. Users' own words are never silently rewritten. */
create table if not exists public.content_archive (
  id uuid primary key default gen_random_uuid(),
  entity text not null,
  entity_id uuid not null,
  community_id uuid,
  author_id uuid,
  body text not null default '',
  media_path text,
  removed_by uuid,
  reason text not null default '',
  created_at timestamptz not null default now(),
  constraint content_archive_entity_valid check (entity in ('post','comment','message','notice'))
);
grant select on public.content_archive to authenticated;
grant all on public.content_archive to service_role;
alter table public.content_archive enable row level security;
drop policy if exists "content administrators read the archive" on public.content_archive;
create policy "content administrators read the archive" on public.content_archive
  for select to authenticated using (public.admin_can('content'));

create table if not exists public.platform_settings (
  key text primary key,
  value jsonb not null,
  is_public boolean not null default true,
  updated_by uuid,
  updated_at timestamptz not null default now()
);
grant select on public.platform_settings to authenticated;
grant all on public.platform_settings to service_role;
alter table public.platform_settings enable row level security;
drop policy if exists "read public settings" on public.platform_settings;
create policy "read public settings" on public.platform_settings
  for select to authenticated using (is_public or public.admin_can('settings'));

create table if not exists public.platform_announcements (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null default auth.uid(),
  audience text not null default 'all',
  community_id uuid references public.communities(id) on delete cascade,
  kind text not null default 'notice',
  severity text not null default 'info',
  title text not null,
  body text not null,
  published boolean not null default true,
  retracted_at timestamptz,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  constraint platform_announcements_audience_valid check (audience in ('all','street')),
  constraint platform_announcements_kind_valid check (kind in ('notice','announcement','service','maintenance','safety','policy','verification')),
  constraint platform_announcements_severity_valid check (severity in ('info','warning','critical')),
  constraint platform_announcements_shape check ((audience = 'street') = (community_id is not null)),
  constraint platform_announcements_title_length check (char_length(btrim(title)) between 3 and 120),
  constraint platform_announcements_body_length check (char_length(btrim(body)) between 3 and 2000)
);
grant select on public.platform_announcements to authenticated;
grant all on public.platform_announcements to service_role;
alter table public.platform_announcements enable row level security;
drop policy if exists "read published announcements" on public.platform_announcements;
create policy "read published announcements" on public.platform_announcements
  for select to authenticated using (
    published and retracted_at is null
    and (expires_at is null or expires_at > now())
    and (audience = 'all' or public.is_member(community_id))
  );

create table if not exists public.conversation_access_log (
  id uuid primary key default gen_random_uuid(),
  admin_id uuid not null default auth.uid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  message_id uuid,
  reason text not null,
  created_at timestamptz not null default now(),
  constraint conversation_access_log_reason_length check (char_length(btrim(reason)) between 10 and 500)
);
grant select on public.conversation_access_log to authenticated;
grant all on public.conversation_access_log to service_role;
alter table public.conversation_access_log enable row level security;
drop policy if exists "auditors read conversation access" on public.conversation_access_log;
create policy "auditors read conversation access" on public.conversation_access_log
  for select to authenticated using (public.admin_can('audit'));

create table if not exists public.resident_recommendations (
  id uuid primary key default gen_random_uuid(),
  subject_id uuid not null references public.profiles(id) on delete cascade,
  recommender_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  community_id uuid not null references public.communities(id) on delete cascade,
  statement text not null,
  status text not null default 'pending',
  reviewer_id uuid,
  review_note text not null default '',
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint resident_recommendations_distinct check (subject_id <> recommender_id),
  constraint resident_recommendations_status_valid check (status in ('pending','accepted','rejected')),
  constraint resident_recommendations_statement_length check (char_length(btrim(statement)) between 20 and 500),
  unique (subject_id, recommender_id, community_id)
);
grant select on public.resident_recommendations to authenticated;
grant all on public.resident_recommendations to service_role;
alter table public.resident_recommendations enable row level security;
drop policy if exists "read recommendations about you" on public.resident_recommendations;
create policy "read recommendations about you" on public.resident_recommendations
  for select to authenticated using (
    subject_id = auth.uid() or recommender_id = auth.uid() or public.admin_can('verification')
  );

create table if not exists public.street_change_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  from_community uuid references public.communities(id) on delete set null,
  to_community uuid not null references public.communities(id) on delete cascade,
  reason text not null,
  status text not null default 'pending',
  reviewer_id uuid,
  review_note text not null default '',
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint street_change_requests_status_valid check (status in ('pending','approved','rejected')),
  constraint street_change_requests_reason_length check (char_length(btrim(reason)) between 10 and 500)
);
grant select on public.street_change_requests to authenticated;
grant all on public.street_change_requests to service_role;
alter table public.street_change_requests enable row level security;
drop policy if exists "read own street change" on public.street_change_requests;
create policy "read own street change" on public.street_change_requests
  for select to authenticated using (user_id = auth.uid() or public.admin_can('verification'));

create table if not exists public.map_contributors (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  community_id uuid not null references public.communities(id) on delete cascade,
  note text not null default '',
  status text not null default 'pending',
  reviewer_id uuid,
  review_note text not null default '',
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint map_contributors_status_valid check (status in ('pending','approved','suspended')),
  unique (user_id, community_id)
);
grant select on public.map_contributors to authenticated;
grant all on public.map_contributors to service_role;
alter table public.map_contributors enable row level security;
drop policy if exists "read own map contributor status" on public.map_contributors;
create policy "read own map contributor status" on public.map_contributors
  for select to authenticated using (user_id = auth.uid() or public.admin_can('map'));

/* ------------------------------------------------------------------ */
/* 13.5 Account restrictions                                          */
/* ------------------------------------------------------------------ */

create or replace function public.account_restricted(_user uuid, _kind text default '')
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.account_enforcements e
    where e.user_id = _user
      and e.revoked_at is null
      and (e.expires_at is null or e.expires_at > now())
      and (
        e.action in ('ban','suspend')
        or e.action = case _kind
             when 'posting' then 'restrict_posting'
             when 'commenting' then 'restrict_commenting'
             when 'messaging' then 'restrict_messaging'
             when 'groups' then 'restrict_group_participation'
             else ''
           end
      )
  );
$$;
revoke all on function public.account_restricted(uuid,text) from public;
grant execute on function public.account_restricted(uuid,text) to authenticated;

create or replace function public.guard_restricted_activity() returns trigger
language plpgsql security definer set search_path = public as $$
declare _kind text := coalesce(tg_argv[0], '');
begin
  if auth.uid() is not null and public.account_restricted(auth.uid(), _kind) then
    raise exception 'This account is restricted from % right now. Open the notice on your profile to appeal.', _kind;
  end if;
  return new;
end $$;

drop trigger if exists enforce_posting on public.posts;
create trigger enforce_posting before insert on public.posts
  for each row execute function public.guard_restricted_activity('posting');
drop trigger if exists enforce_commenting on public.comments;
create trigger enforce_commenting before insert on public.comments
  for each row execute function public.guard_restricted_activity('commenting');
drop trigger if exists enforce_messaging on public.messages;
create trigger enforce_messaging before insert on public.messages
  for each row execute function public.guard_restricted_activity('messaging');
drop trigger if exists enforce_groups on public.conversation_members;
create trigger enforce_groups before insert on public.conversation_members
  for each row execute function public.guard_restricted_activity('groups');
drop trigger if exists enforce_notices on public.community_notices;
create trigger enforce_notices before insert on public.community_notices
  for each row execute function public.guard_restricted_activity('posting');
drop trigger if exists enforce_opportunities on public.opportunity_posts;
create trigger enforce_opportunities before insert on public.opportunity_posts
  for each row execute function public.guard_restricted_activity('posting');
drop trigger if exists enforce_places on public.community_places;
create trigger enforce_places before insert on public.community_places
  for each row execute function public.guard_restricted_activity('posting');
drop trigger if exists enforce_verification on public.verification_requests;
create trigger enforce_verification before insert on public.verification_requests
  for each row execute function public.guard_restricted_activity('posting');
drop trigger if exists enforce_reports on public.reports;
create trigger enforce_reports before insert on public.reports
  for each row execute function public.guard_restricted_activity('posting');

/* ------------------------------------------------------------------ */
/* 13.6 Dashboard                                                     */
/* ------------------------------------------------------------------ */

create or replace function public.admin_overview()
returns jsonb language plpgsql security definer set search_path = public as $$
declare _scope uuid[] := public.admin_scopes(); _out jsonb;
begin
  if not public.admin_can('overview') then raise exception 'Not allowed'; end if;

  select jsonb_build_object(
    'generated_at', now(),
    'users_total', (select count(*) from public.profiles p
      where _scope is null or p.community_id = any(_scope)),
    'verified_residents', (select count(*) from public.profiles p
      where p.address_verified and (_scope is null or p.community_id = any(_scope))),
    'pending_verifications', (select count(*) from public.verification_requests v
      join public.profiles p on p.id = v.user_id
      where v.status in ('pending','info_requested') and (_scope is null or p.community_id = any(_scope))),
    'suspended', (select count(distinct e.user_id) from public.account_enforcements e
      join public.profiles p on p.id = e.user_id
      where e.action in ('suspend','ban') and e.revoked_at is null
        and (e.expires_at is null or e.expires_at > now())
        and (_scope is null or p.community_id = any(_scope))),
    'streets_total', (select count(*) from public.communities c
      where c.archived_at is null and (_scope is null or c.id = any(_scope))),
    'streets_requested', (select count(*) from public.communities c
      where c.status = 'requested' and c.archived_at is null and (_scope is null or c.id = any(_scope))),
    'posts_total', (select count(*) from public.posts po
      where _scope is null or po.community_id = any(_scope)),
    'posts_reported', (select count(distinct r.post_id) from public.reports r
      join public.posts po on po.id = r.post_id
      where r.status = 'open' and (_scope is null or po.community_id = any(_scope))),
    'comments_total', (select count(*) from public.comments co
      join public.posts po on po.id = co.post_id
      where _scope is null or po.community_id = any(_scope)),
    'active_conversations', (select count(*) from public.conversations cv
      where (_scope is null or cv.community_id = any(_scope))
        and exists (select 1 from public.messages m
                    where m.conversation_id = cv.id and m.created_at > now() - interval '30 days')),
    'businesses_total', (select count(*) from public.businesses b
      where _scope is null or exists (
        select 1 from public.memberships mm where mm.user_id = b.owner_id and mm.community_id = any(_scope))),
    'businesses_pending', (select count(*) from public.businesses b
      where b.verification_status = 'pending' and (_scope is null or exists (
        select 1 from public.memberships mm where mm.user_id = b.owner_id and mm.community_id = any(_scope)))),
    'map_pending', (select count(*) from public.communities c
      where c.status = 'requested' and c.archived_at is null and (_scope is null or c.id = any(_scope))),
    'open_reports', (select count(*) from public.reports r
      join public.posts po on po.id = r.post_id
      where r.status = 'open' and (_scope is null or po.community_id = any(_scope)))
      + (select count(*) from public.message_reports mr
      join public.messages m on m.id = mr.message_id
      join public.conversations cv on cv.id = m.conversation_id
      where mr.status = 'open' and (_scope is null or cv.community_id = any(_scope)))
      + case when _scope is null then (
          select count(*) from public.moderation_actions ma where ma.action = 'report.filed'
        ) else 0 end,
    'open_issues', (select count(*) from public.posts po
      where po.issue_type is not null and po.issue_status <> 'resolved'
        and (_scope is null or po.community_id = any(_scope))),
    'recent_activity', coalesce((
      select jsonb_agg(entry order by entry->>'created_at' desc)
      from (
        select jsonb_build_object(
          'id', a.id, 'action', a.action, 'entity', a.entity, 'entity_id', a.entity_id,
          'reason', a.reason, 'created_at', a.created_at,
          'actor', coalesce((select display_name from public.profiles where id = a.actor_id), 'System')
        ) as entry
        from public.admin_audit a
        order by a.created_at desc
        limit 10
      ) recent
    ), '[]'::jsonb)
  ) into _out;
  return _out;
end $$;
revoke all on function public.admin_overview() from public;
grant execute on function public.admin_overview() to authenticated;

/* ------------------------------------------------------------------ */
/* 13.7 User management                                               */
/* ------------------------------------------------------------------ */

create or replace function public.admin_users(
  _q text default '', _status text default 'all', _limit integer default 25, _offset integer default 0
) returns table (
  user_id uuid, username text, display_name text, created_at timestamptz,
  community_id uuid, community_name text, address_verified boolean,
  identity_verified boolean, phone_verified boolean, enforcement text,
  open_reports bigint, total_count bigint
) language plpgsql stable security definer set search_path = public as $$
declare _scope uuid[] := public.admin_scopes(); _q2 text := btrim(coalesce(_q, ''));
begin
  if not public.admin_can('users') then raise exception 'Not allowed'; end if;
  return query
    select p.id, p.username, p.display_name, p.created_at,
           p.community_id, c.name, p.address_verified, p.identity_verified, p.phone_verified,
           coalesce(e.action, ''),
           (select count(*) from public.reports r join public.posts po on po.id = r.post_id
             where po.author_id = p.id and r.status = 'open')
           + (select count(*) from public.moderation_actions ma
             where ma.action = 'report.filed' and ma.entity = 'user' and ma.entity_id = p.id),
           count(*) over()
    from public.profiles p
    left join public.communities c on c.id = p.community_id
    left join lateral (
      select a.action from public.account_enforcements a
      where a.user_id = p.id and a.revoked_at is null
        and (a.expires_at is null or a.expires_at > now())
      order by a.created_at desc limit 1
    ) e on true
    where (_scope is null or p.community_id = any(_scope))
      and (_q2 = '' or p.username ilike '%' || _q2 || '%' or p.display_name ilike '%' || _q2 || '%')
      and (
        _status = 'all'
        or (_status = 'verified' and p.address_verified)
        or (_status = 'unverified' and not p.address_verified)
        or (_status = 'suspended' and e.action = 'suspend')
        or (_status = 'banned' and e.action = 'ban')
        or (_status = 'restricted' and e.action like 'restrict_%')
      )
    order by p.created_at desc
    limit greatest(1, least(coalesce(_limit, 25), 100))
    offset greatest(0, coalesce(_offset, 0));
end $$;
revoke all on function public.admin_users(text,text,integer,integer) from public;
grant execute on function public.admin_users(text,text,integer,integer) to authenticated;

create or replace function public.admin_user_detail(_user uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare _community uuid; _out jsonb;
begin
  if not public.admin_can('users') then raise exception 'Not allowed'; end if;
  select community_id into _community from public.profiles where id = _user;
  if not found then raise exception 'Account not found'; end if;
  if not public.admin_scope_ok(_community) then raise exception 'This account is outside your streets'; end if;

  select jsonb_build_object(
    'profile', (
      select jsonb_build_object(
        'id', p.id, 'display_name', p.display_name, 'username', p.username,
        'bio', p.bio, 'phone', p.phone, 'created_at', p.created_at,
        'community_id', p.community_id, 'community_name', c.name,
        'address_verified', p.address_verified, 'identity_verified', p.identity_verified,
        'phone_verified', p.phone_verified, 'allow_dm', p.allow_dm
      ) from public.profiles p left join public.communities c on c.id = p.community_id
      where p.id = _user
    ),
    'roles', coalesce((select jsonb_agg(jsonb_build_object(
        'id', r.id, 'role', r.role, 'community_id', r.community_id, 'community_name', c.name,
        'permissions', r.permissions, 'granted_at', r.granted_at))
      from public.admin_roles r left join public.communities c on c.id = r.community_id
      where r.user_id = _user and r.revoked_at is null), '[]'::jsonb),
    'is_owner', public.is_super_admin(_user),
    'counts', jsonb_build_object(
      'posts', (select count(*) from public.posts where author_id = _user),
      'comments', (select count(*) from public.comments where author_id = _user),
      'messages', (select count(*) from public.messages where sender_id = _user),
      'reports_against', (select count(*) from public.reports r join public.posts po on po.id = r.post_id
                          where po.author_id = _user and r.status = 'open')
    ),
    'enforcements', coalesce((select jsonb_agg(jsonb_build_object(
        'id', e.id, 'action', e.action, 'reason', e.reason, 'created_at', e.created_at,
        'expires_at', e.expires_at, 'revoked_at', e.revoked_at,
        'appeal_status', e.appeal_status, 'appeal_text', e.appeal_text))
      from public.account_enforcements e where e.user_id = _user
      order by e.created_at desc limit 30), '[]'::jsonb),
    'notes', coalesce((select jsonb_agg(jsonb_build_object(
        'id', n.id, 'body', n.body, 'created_at', n.created_at,
        'author', coalesce((select display_name from public.profiles where id = n.author_id), 'Administrator')))
      from public.admin_notes n where n.user_id = _user
      order by n.created_at desc limit 30), '[]'::jsonb),
    'verification', case when public.admin_can('verification') then coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', v.id, 'kind', v.kind, 'method', v.method, 'status', v.status,
        'reference', v.reference, 'review_note', v.review_note,
        'document_path', v.document_path, 'created_at', v.created_at, 'reviewed_at', v.reviewed_at))
      from public.verification_requests v where v.user_id = _user
      order by v.created_at desc limit 20), '[]'::jsonb) else '[]'::jsonb end
  ) into _out;
  return _out;
end $$;
revoke all on function public.admin_user_detail(uuid) from public;
grant execute on function public.admin_user_detail(uuid) to authenticated;

create or replace function public.admin_update_profile(
  _user uuid, _display_name text default null, _username text default null,
  _bio text default null, _community uuid default null, _reason text default ''
) returns void language plpgsql security definer set search_path = public as $$
declare _before jsonb; _after jsonb; _old_community uuid;
begin
  if not public.admin_can('users') then raise exception 'Not allowed'; end if;
  select community_id into _old_community from public.profiles where id = _user;
  if not found then raise exception 'Account not found'; end if;
  if not public.admin_scope_ok(_old_community) then raise exception 'This account is outside your streets'; end if;
  if public.is_super_admin(_user) then raise exception 'The platform owner account is protected'; end if;
  if char_length(btrim(coalesce(_reason, ''))) < 5 then
    raise exception 'Give a reason for the change';
  end if;
  if _username is not null and _username !~ '^[a-z0-9_]{3,20}$' then
    raise exception 'Username must be 3-20 letters, numbers or underscores';
  end if;
  if _username is not null and exists (
    select 1 from public.profiles where username = lower(_username) and id <> _user
  ) then
    raise exception 'That username is already taken';
  end if;

  select to_jsonb(p) into _before from public.profiles p where p.id = _user;
  perform set_config('my_street.admin_override', 'on', true);
  update public.profiles set
    display_name = coalesce(nullif(btrim(coalesce(_display_name, '')), ''), display_name),
    username = coalesce(lower(nullif(btrim(coalesce(_username, '')), '')), username),
    bio = coalesce(_bio, bio),
    community_id = coalesce(_community, community_id)
  where id = _user;
  if _community is not null and _community is distinct from _old_community then
    insert into public.memberships (user_id, community_id) values (_user, _community)
      on conflict do nothing;
  end if;
  select to_jsonb(p) into _after from public.profiles p where p.id = _user;

  perform public.admin_audit_write('user.profile_updated', 'profile', _user, _before, _after, _reason);
  insert into public.notifications (user_id, kind, title, body)
  values (_user, 'admin', 'Your profile was updated by an administrator', left(coalesce(_reason, ''), 300));
end $$;
revoke all on function public.admin_update_profile(uuid,text,text,text,uuid,text) from public;
grant execute on function public.admin_update_profile(uuid,text,text,text,uuid,text) to authenticated;

create or replace function public.admin_enforce(
  _user uuid, _action text, _reason text, _days integer default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare _id uuid; _expires timestamptz; _label text;
begin
  if not public.admin_can('users') then raise exception 'Not allowed'; end if;
  if _user = auth.uid() then raise exception 'You cannot action your own account'; end if;
  if not exists (select 1 from public.profiles where id = _user) then raise exception 'Account not found'; end if;
  if public.is_super_admin(_user) then raise exception 'The platform owner account is protected'; end if;
  if _action not in ('suspend','ban','restrict_posting','restrict_commenting','restrict_messaging','restrict_group_participation') then
    raise exception 'Unknown enforcement action';
  end if;
  if char_length(btrim(coalesce(_reason, ''))) < 5 then raise exception 'Give a reason of at least five characters'; end if;

  _expires := case
    when _action = 'ban' then null
    when _days is null or _days < 1 then now() + interval '7 days'
    else now() + make_interval(days => least(_days, 3650))
  end;
  _label := replace(_action, '_', ' ');

  insert into public.account_enforcements (user_id, action, reason, expires_at)
  values (_user, _action, btrim(_reason), _expires)
  returning id into _id;

  perform public.admin_audit_write('user.' || _action, 'profile', _user,
    null, jsonb_build_object('action', _action, 'expires_at', _expires, 'reason', _reason), _reason);
  insert into public.notifications (user_id, kind, title, body)
  values (_user, 'enforcement', 'Your account was ' || _label,
    left(btrim(_reason) || ' You can appeal from your profile.', 500));
  return _id;
end $$;
revoke all on function public.admin_enforce(uuid,text,text,integer) from public;
grant execute on function public.admin_enforce(uuid,text,text,integer) to authenticated;

create or replace function public.admin_lift_enforcement(_enforcement uuid, _reason text)
returns void language plpgsql security definer set search_path = public as $$
declare _row public.account_enforcements;
begin
  if not public.admin_can('users') then raise exception 'Not allowed'; end if;
  select * into _row from public.account_enforcements where id = _enforcement for update;
  if _row.id is null then raise exception 'Enforcement not found'; end if;
  if _row.revoked_at is not null then raise exception 'This action was already lifted'; end if;
  if char_length(btrim(coalesce(_reason, ''))) < 5 then raise exception 'Give a reason'; end if;
  update public.account_enforcements
    set revoked_at = now(), revoked_by = auth.uid(), revoked_reason = btrim(_reason)
    where id = _enforcement;
  perform public.admin_audit_write('user.enforcement_lifted', 'enforcement', _enforcement,
    to_jsonb(_row), null, _reason);
  insert into public.notifications (user_id, kind, title, body)
  values (_row.user_id, 'enforcement', 'Your account restriction was lifted', left(btrim(_reason), 500));
end $$;
revoke all on function public.admin_lift_enforcement(uuid,text) from public;
grant execute on function public.admin_lift_enforcement(uuid,text) to authenticated;

create or replace function public.admin_appeal(_enforcement uuid, _text text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if char_length(btrim(coalesce(_text, ''))) < 20 then
    raise exception 'Explain your appeal in at least twenty characters';
  end if;
  update public.account_enforcements
    set appeal_status = 'open', appeal_text = left(btrim(_text), 2000), appeal_at = now()
    where id = _enforcement and user_id = auth.uid()
      and revoked_at is null and appeal_status in ('none','open');
  if not found then raise exception 'No open restriction to appeal'; end if;
  insert into public.notifications (user_id, kind, title, body)
  select auth.uid(), 'appeal', 'Your appeal was received', 'A reviewer will look at it.'
  where exists (select 1 from public.account_enforcements where id = _enforcement);
end $$;
revoke all on function public.admin_appeal(uuid,text) from public;
grant execute on function public.admin_appeal(uuid,text) to authenticated;

create or replace function public.admin_decide_appeal(_enforcement uuid, _uphold boolean, _note text)
returns void language plpgsql security definer set search_path = public as $$
declare _row public.account_enforcements;
begin
  if not public.admin_can('users') then raise exception 'Not allowed'; end if;
  select * into _row from public.account_enforcements where id = _enforcement for update;
  if _row.id is null or _row.appeal_status <> 'open' then raise exception 'No open appeal'; end if;
  if char_length(btrim(coalesce(_note, ''))) < 5 then raise exception 'Give a decision note'; end if;
  update public.account_enforcements
    set appeal_status = case when _uphold then 'upheld' else 'overturned' end,
        appeal_decided_by = auth.uid(), appeal_decided_at = now(), appeal_note = left(btrim(_note), 500),
        revoked_at = case when _uphold then revoked_at else now() end,
        revoked_by = case when _uphold then revoked_by else auth.uid() end,
        revoked_reason = case when _uphold then revoked_reason else 'Appeal overturned: ' || left(btrim(_note), 400) end
    where id = _enforcement;
  perform public.admin_audit_write('user.appeal_decided', 'enforcement', _enforcement,
    to_jsonb(_row), jsonb_build_object('upheld', _uphold, 'note', _note), _note);
  insert into public.notifications (user_id, kind, title, body)
  values (_row.user_id, 'appeal',
    case when _uphold then 'Your appeal was reviewed' else 'Your appeal was upheld' end,
    left(btrim(_note), 500));
end $$;
revoke all on function public.admin_decide_appeal(uuid,boolean,text) from public;
grant execute on function public.admin_decide_appeal(uuid,boolean,text) to authenticated;

create or replace function public.admin_note_add(_user uuid, _body text)
returns uuid language plpgsql security definer set search_path = public as $$
declare _id uuid;
begin
  if not public.admin_can('users') then raise exception 'Not allowed'; end if;
  if not exists (select 1 from public.profiles where id = _user) then raise exception 'Account not found'; end if;
  insert into public.admin_notes (user_id, body) values (_user, btrim(_body)) returning id into _id;
  perform public.admin_audit_write('user.note_added', 'profile', _user, null, null, left(_body, 120));
  return _id;
end $$;
revoke all on function public.admin_note_add(uuid,text) from public;
grant execute on function public.admin_note_add(uuid,text) to authenticated;

/* ------------------------------------------------------------------ */
/* 13.8 Posts, comments and community issues                          */
/* ------------------------------------------------------------------ */

create or replace function public.admin_posts(
  _q text default '', _community uuid default null, _author uuid default null,
  _reported boolean default false, _from timestamptz default null, _to timestamptz default null,
  _limit integer default 25, _offset integer default 0
) returns table (
  id uuid, community_id uuid, community_name text, author_id uuid, author_name text,
  category text, body text, hidden boolean, comments_locked boolean, pinned_at timestamptz,
  issue_type text, issue_status text, report_count bigint, created_at timestamptz, total_count bigint
) language plpgsql stable security definer set search_path = public as $$
declare _scope uuid[] := public.admin_scopes(); _q2 text := btrim(coalesce(_q, ''));
begin
  if not public.admin_can('content') then raise exception 'Not allowed'; end if;
  return query
    select po.id, po.community_id, c.name, po.author_id,
           coalesce(pr.display_name, pr.username, 'Neighbour'), po.category, po.body,
           po.hidden, po.comments_locked, po.pinned_at, po.issue_type, po.issue_status,
           (select count(*) from public.reports r where r.post_id = po.id and r.status = 'open'),
           po.created_at, count(*) over()
    from public.posts po
    join public.communities c on c.id = po.community_id
    left join public.profiles pr on pr.id = po.author_id
    where (_scope is null or po.community_id = any(_scope))
      and (_community is null or po.community_id = _community)
      and (_author is null or po.author_id = _author)
      and (_from is null or po.created_at >= _from)
      and (_to is null or po.created_at <= _to)
      and (_q2 = '' or po.body ilike '%' || _q2 || '%')
      and (not _reported or exists (select 1 from public.reports r where r.post_id = po.id and r.status = 'open'))
    order by po.created_at desc
    limit greatest(1, least(coalesce(_limit, 25), 100))
    offset greatest(0, coalesce(_offset, 0));
end $$;
revoke all on function public.admin_posts(text,uuid,uuid,boolean,timestamptz,timestamptz,integer,integer) from public;
grant execute on function public.admin_posts(text,uuid,uuid,boolean,timestamptz,timestamptz,integer,integer) to authenticated;

create or replace function public.admin_post_action(_post uuid, _action text, _reason text default '')
returns void language plpgsql security definer set search_path = public as $$
declare _row public.posts; _before jsonb;
begin
  if not public.admin_can('content') then raise exception 'Not allowed'; end if;
  select * into _row from public.posts where id = _post for update;
  if _row.id is null then raise exception 'Post not found'; end if;
  if not public.admin_scope_ok(_row.community_id) then raise exception 'This post is outside your streets'; end if;
  _before := to_jsonb(_row);
  perform set_config('my_street.admin_override', 'on', true);

  if _action = 'hide' then
    update public.posts set hidden = true where id = _post;
  elsif _action = 'restore' then
    update public.posts set hidden = false where id = _post;
  elsif _action = 'lock' then
    update public.posts set comments_locked = true where id = _post;
  elsif _action = 'unlock' then
    update public.posts set comments_locked = false where id = _post;
  elsif _action = 'pin' then
    update public.posts set pinned_at = now() where id = _post;
  elsif _action = 'unpin' then
    update public.posts set pinned_at = null where id = _post;
  elsif _action = 'delete' then
    if char_length(btrim(coalesce(_reason, ''))) < 5 then raise exception 'Give a reason before removing a post'; end if;
    insert into public.content_archive (entity, entity_id, community_id, author_id, body, media_path, removed_by, reason)
    values ('post', _row.id, _row.community_id, _row.author_id, _row.body, _row.media_path, auth.uid(), btrim(_reason));
    delete from public.posts where id = _post;
  else
    raise exception 'Unknown post action';
  end if;

  perform public.admin_audit_write('post.' || _action, 'post', _post,
    _before, case when _action = 'delete' then null else (select to_jsonb(p) from public.posts p where p.id = _post) end,
    _reason);
  if _action = 'delete' then
    insert into public.notifications (user_id, kind, title, body)
    values (_row.author_id, 'moderation', 'A post was removed',
      left('Reason: ' || coalesce(nullif(btrim(_reason), ''), 'Community rules'), 500));
  end if;
end $$;
revoke all on function public.admin_post_action(uuid,text,text) from public;
grant execute on function public.admin_post_action(uuid,text,text) to authenticated;

create or replace function public.admin_comments(
  _q text default '', _post uuid default null, _limit integer default 30, _offset integer default 0
) returns table (
  id uuid, post_id uuid, community_id uuid, author_id uuid, author_name text,
  body text, hidden boolean, hidden_reason text, created_at timestamptz, total_count bigint
) language plpgsql stable security definer set search_path = public as $$
declare _scope uuid[] := public.admin_scopes(); _q2 text := btrim(coalesce(_q, ''));
begin
  if not public.admin_can('content') then raise exception 'Not allowed'; end if;
  return query
    select co.id, co.post_id, po.community_id, co.author_id,
           coalesce(pr.display_name, pr.username, 'Neighbour'), co.body,
           co.hidden, co.hidden_reason, co.created_at, count(*) over()
    from public.comments co
    join public.posts po on po.id = co.post_id
    left join public.profiles pr on pr.id = co.author_id
    where (_scope is null or po.community_id = any(_scope))
      and (_post is null or co.post_id = _post)
      and (_q2 = '' or co.body ilike '%' || _q2 || '%')
    order by co.created_at desc
    limit greatest(1, least(coalesce(_limit, 30), 100))
    offset greatest(0, coalesce(_offset, 0));
end $$;
revoke all on function public.admin_comments(text,uuid,integer,integer) from public;
grant execute on function public.admin_comments(text,uuid,integer,integer) to authenticated;

create or replace function public.admin_comment_action(_comment uuid, _action text, _reason text default '')
returns void language plpgsql security definer set search_path = public as $$
declare _row public.comments; _community uuid; _before jsonb;
begin
  if not public.admin_can('content') then raise exception 'Not allowed'; end if;
  select * into _row from public.comments where id = _comment for update;
  if _row.id is null then raise exception 'Comment not found'; end if;
  select community_id into _community from public.posts where id = _row.post_id;
  if not public.admin_scope_ok(_community) then raise exception 'This comment is outside your streets'; end if;
  _before := to_jsonb(_row);

  if _action = 'hide' then
    update public.comments set hidden = true, hidden_reason = left(coalesce(_reason, ''), 300) where id = _comment;
  elsif _action = 'restore' then
    update public.comments set hidden = false, hidden_reason = '' where id = _comment;
  elsif _action = 'delete' then
    if char_length(btrim(coalesce(_reason, ''))) < 5 then raise exception 'Give a reason before removing a comment'; end if;
    insert into public.content_archive (entity, entity_id, community_id, author_id, body, removed_by, reason)
    values ('comment', _row.id, _community, _row.author_id, _row.body, auth.uid(), btrim(_reason));
    delete from public.comments where id = _comment;
  else
    raise exception 'Unknown comment action';
  end if;

  perform public.admin_audit_write('comment.' || _action, 'comment', _comment,
    _before, case when _action = 'delete' then null else (select to_jsonb(x) from public.comments x where x.id = _comment) end,
    _reason);
end $$;
revoke all on function public.admin_comment_action(uuid,text,text) from public;
grant execute on function public.admin_comment_action(uuid,text,text) to authenticated;

create or replace function public.admin_issues(
  _status text default 'all', _limit integer default 40, _offset integer default 0
) returns table (
  id uuid, community_id uuid, community_name text, author_id uuid, author_name text,
  issue_type text, issue_status text, issue_reference text, body text,
  location_label text, created_at timestamptz, total_count bigint
) language plpgsql stable security definer set search_path = public as $$
declare _scope uuid[] := public.admin_scopes();
begin
  if not public.admin_can('content') then raise exception 'Not allowed'; end if;
  return query
    select po.id, po.community_id, c.name, po.author_id,
           coalesce(pr.display_name, pr.username, 'Neighbour'), po.issue_type, po.issue_status,
           po.issue_reference, po.body, po.location_label, po.created_at, count(*) over()
    from public.posts po
    join public.communities c on c.id = po.community_id
    left join public.profiles pr on pr.id = po.author_id
    where po.issue_type is not null
      and (_scope is null or po.community_id = any(_scope))
      and (_status = 'all' or po.issue_status = _status)
    order by po.created_at desc
    limit greatest(1, least(coalesce(_limit, 40), 100))
    offset greatest(0, coalesce(_offset, 0));
end $$;
revoke all on function public.admin_issues(text,integer,integer) from public;
grant execute on function public.admin_issues(text,integer,integer) to authenticated;

create or replace function public.admin_issue_status(_post uuid, _status text, _note text default '')
returns void language plpgsql security definer set search_path = public as $$
declare _row public.posts;
begin
  if not public.admin_can('content') then raise exception 'Not allowed'; end if;
  if _status not in ('submitted','acknowledged','in_progress','resolved') then
    raise exception 'Unknown issue status';
  end if;
  select * into _row from public.posts where id = _post for update;
  if _row.id is null or _row.issue_type is null then raise exception 'Issue report not found'; end if;
  if not public.admin_scope_ok(_row.community_id) then raise exception 'This issue is outside your streets'; end if;
  perform set_config('my_street.admin_override', 'on', true);
  update public.posts set issue_status = _status where id = _post;
  perform public.admin_audit_write('issue.status_changed', 'post', _post,
    jsonb_build_object('status', _row.issue_status), jsonb_build_object('status', _status), _note);
  insert into public.notifications (user_id, kind, title, body)
  values (_row.author_id, 'issue', 'Your report is now ' || replace(_status, '_', ' '),
    left(coalesce(nullif(btrim(_note), ''), 'Updated by an administrator.'), 500));
end $$;
revoke all on function public.admin_issue_status(uuid,text,text) from public;
grant execute on function public.admin_issue_status(uuid,text,text) to authenticated;

/* ------------------------------------------------------------------ */
/* 13.9 Streets                                                       */
/* ------------------------------------------------------------------ */

create or replace function public.admin_streets(_q text default '')
returns table (
  id uuid, name text, kind text, area text, status text, description text, rules text,
  members bigint, verified_residents bigint, posts bigint, followers bigint, admins bigint,
  created_at timestamptz, archived_at timestamptz
) language plpgsql stable security definer set search_path = public as $$
declare _scope uuid[] := public.admin_scopes(); _q2 text := btrim(coalesce(_q, ''));
begin
  if not public.admin_can('streets') then raise exception 'Not allowed'; end if;
  return query
    select c.id, c.name, c.kind, c.area, c.status, c.description, c.rules,
      (select count(*) from public.memberships m where m.community_id = c.id),
      (select count(*) from public.profiles p where p.community_id = c.id and p.address_verified),
      (select count(*) from public.posts po where po.community_id = c.id),
      (select count(*) from public.community_follows f where f.community_id = c.id),
      (select count(*) from public.admin_roles r where r.community_id = c.id and r.role = 'street_admin' and r.revoked_at is null),
      c.created_at, c.archived_at
    from public.communities c
    where (_scope is null or c.id = any(_scope))
      and (_q2 = '' or c.name ilike '%' || _q2 || '%' or c.area ilike '%' || _q2 || '%')
    order by c.archived_at nulls first, c.name
    limit 300;
end $$;
revoke all on function public.admin_streets(text) from public;
grant execute on function public.admin_streets(text) to authenticated;

create or replace function public.admin_street_create(
  _name text, _kind text default 'street', _area text default '',
  _latitude double precision default null, _longitude double precision default null,
  _radius integer default 1500
) returns uuid language plpgsql security definer set search_path = public as $$
declare _id uuid;
begin
  if not public.admin_can('streets') then raise exception 'Not allowed'; end if;
  if public.admin_scopes() is not null then raise exception 'Only a platform administrator can create streets'; end if;
  if char_length(btrim(coalesce(_name, ''))) < 2 then raise exception 'Give the street a name'; end if;
  if _kind not in ('street','neighbourhood','village','estate','layout','area','landmark') then
    raise exception 'Unknown street type';
  end if;
  if (_latitude is null) <> (_longitude is null) then raise exception 'Give both coordinates or neither'; end if;
  if exists (select 1 from public.communities where lower(btrim(name)) = lower(btrim(_name)) and archived_at is null) then
    raise exception 'A street with this name already exists';
  end if;
  insert into public.communities (name, kind, area, status, created_by, latitude, longitude, radius_m)
  values (btrim(_name), _kind, left(btrim(coalesce(_area, '')), 120), 'verified', auth.uid(),
          _latitude, _longitude, greatest(100, least(coalesce(_radius, 1500), 50000)))
  returning id into _id;
  perform public.admin_audit_write('street.created', 'community', _id, null,
    jsonb_build_object('name', _name, 'kind', _kind), '');
  return _id;
end $$;
revoke all on function public.admin_street_create(text,text,text,double precision,double precision,integer) from public;
grant execute on function public.admin_street_create(text,text,text,double precision,double precision,integer) to authenticated;

create or replace function public.admin_street_update(
  _community uuid, _name text default null, _area text default null,
  _description text default null, _rules text default null,
  _latitude double precision default null, _longitude double precision default null,
  _radius integer default null, _reason text default ''
) returns void language plpgsql security definer set search_path = public as $$
declare _row public.communities;
begin
  if not public.admin_can('streets') then raise exception 'Not allowed'; end if;
  if not public.admin_scope_ok(_community) then raise exception 'This street is outside your assignment'; end if;
  select * into _row from public.communities where id = _community for update;
  if _row.id is null then raise exception 'Street not found'; end if;
  if _row.archived_at is not null then raise exception 'Restore this street before editing it'; end if;
  update public.communities set
    name = coalesce(nullif(btrim(coalesce(_name, '')), ''), name),
    area = coalesce(_area, area),
    description = coalesce(left(_description, 2000), description),
    rules = coalesce(left(_rules, 2000), rules),
    latitude = coalesce(_latitude, latitude),
    longitude = coalesce(_longitude, longitude),
    radius_m = coalesce(greatest(100, least(_radius, 50000)), radius_m)
  where id = _community;
  perform public.admin_audit_write('street.updated', 'community', _community,
    to_jsonb(_row), (select to_jsonb(c) from public.communities c where c.id = _community), _reason);
end $$;
revoke all on function public.admin_street_update(uuid,text,text,text,text,double precision,double precision,integer,text) from public;
grant execute on function public.admin_street_update(uuid,text,text,text,text,double precision,double precision,integer,text) to authenticated;

create or replace function public.admin_street_archive(_community uuid, _reason text)
returns void language plpgsql security definer set search_path = public as $$
declare _row public.communities;
begin
  if not public.admin_can('streets') then raise exception 'Not allowed'; end if;
  if public.admin_scopes() is not null then raise exception 'Only a platform administrator can archive a street'; end if;
  if char_length(btrim(coalesce(_reason, ''))) < 10 then raise exception 'Explain why this street is being archived'; end if;
  select * into _row from public.communities where id = _community for update;
  if _row.id is null then raise exception 'Street not found'; end if;
  if _row.archived_at is not null then raise exception 'This street is already archived'; end if;
  update public.communities set archived_at = now(), archived_reason = left(btrim(_reason), 500) where id = _community;
  perform public.admin_audit_write('street.archived', 'community', _community, to_jsonb(_row),
    jsonb_build_object('archived_at', now()), _reason);
end $$;
revoke all on function public.admin_street_archive(uuid,text) from public;
grant execute on function public.admin_street_archive(uuid,text) to authenticated;

create or replace function public.admin_street_restore(_community uuid, _reason text default '')
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.admin_can('streets') then raise exception 'Not allowed'; end if;
  if public.admin_scopes() is not null then raise exception 'Only a platform administrator can restore a street'; end if;
  update public.communities set archived_at = null, archived_reason = '' where id = _community;
  if not found then raise exception 'Street not found'; end if;
  perform public.admin_audit_write('street.restored', 'community', _community, null,
    jsonb_build_object('archived_at', null), _reason);
end $$;
revoke all on function public.admin_street_restore(uuid,text) from public;
grant execute on function public.admin_street_restore(uuid,text) to authenticated;

/* Moving every record before archiving the source means no history is lost. */
create or replace function public.admin_street_merge(_from uuid, _into uuid, _reason text)
returns void language plpgsql security definer set search_path = public as $$
declare _source public.communities; _target public.communities;
begin
  if not public.admin_can('streets') then raise exception 'Not allowed'; end if;
  if public.admin_scopes() is not null then raise exception 'Only a platform administrator can merge streets'; end if;
  if _from = _into then raise exception 'Choose two different streets'; end if;
  if char_length(btrim(coalesce(_reason, ''))) < 10 then raise exception 'Explain the merge'; end if;
  select * into _source from public.communities where id = _from for update;
  select * into _target from public.communities where id = _into for update;
  if _source.id is null or _target.id is null then raise exception 'Street not found'; end if;
  if _target.archived_at is not null then raise exception 'The destination street is archived'; end if;

  perform set_config('my_street.admin_override', 'on', true);
  insert into public.memberships (user_id, community_id)
    select user_id, _into from public.memberships where community_id = _from
    on conflict do nothing;
  delete from public.memberships where community_id = _from;

  insert into public.community_follows (user_id, community_id)
    select user_id, _into from public.community_follows where community_id = _from
    on conflict do nothing;
  delete from public.community_follows where community_id = _from;

  update public.profiles set community_id = _into where community_id = _from;
  update public.posts set community_id = _into where community_id = _from;
  update public.community_places set community_id = _into where community_id = _from;
  update public.community_notices set community_id = _into where community_id = _from;
  update public.community_polls set community_id = _into where community_id = _from;
  update public.opportunity_posts set community_id = _into where community_id = _from;
  update public.conversations set community_id = _into where community_id = _from;
  update public.residency_checks set community_id = _into where community_id = _from;
  update public.map_contributors set community_id = _into where community_id = _from;
  update public.street_change_requests set to_community = _into where to_community = _from;

  update public.communities set archived_at = now(),
    archived_reason = 'Merged into ' || _target.name || ': ' || left(btrim(_reason), 400)
  where id = _from;

  perform public.admin_audit_write('street.merged', 'community', _from, to_jsonb(_source),
    jsonb_build_object('into', _into, 'into_name', _target.name), _reason);
end $$;
revoke all on function public.admin_street_merge(uuid,uuid,text) from public;
grant execute on function public.admin_street_merge(uuid,uuid,text) to authenticated;

create or replace function public.admin_publish_street_notice(
  _community uuid, _title text, _body text, _severity text default 'info'
) returns uuid language plpgsql security definer set search_path = public as $$
declare _id uuid;
begin
  if not public.admin_can('publish') and not public.admin_can('streets') then raise exception 'Not allowed'; end if;
  if not public.admin_scope_ok(_community) then raise exception 'This street is outside your assignment'; end if;
  if _severity not in ('info','warning','critical') then raise exception 'Unknown severity'; end if;
  if not exists (select 1 from public.communities where id = _community and archived_at is null) then
    raise exception 'Street not found';
  end if;
  insert into public.community_notices (community_id, author_id, kind, severity, title, body, official)
  values (_community, auth.uid(), 'notice', _severity, btrim(_title), btrim(_body), true)
  returning id into _id;
  perform public.admin_audit_write('street.notice_published', 'community_notice', _id,
    null, jsonb_build_object('community_id', _community, 'title', _title), '');
  return _id;
end $$;
revoke all on function public.admin_publish_street_notice(uuid,text,text,text) from public;
grant execute on function public.admin_publish_street_notice(uuid,text,text,text) to authenticated;

create or replace function public.admin_edit_street_notice(_notice uuid, _title text, _body text, _reason text default '')
returns void language plpgsql security definer set search_path = public as $$
declare _row public.community_notices;
begin
  if not public.admin_can('publish') and not public.admin_can('streets') then raise exception 'Not allowed'; end if;
  select * into _row from public.community_notices where id = _notice for update;
  if _row.id is null then raise exception 'Notice not found'; end if;
  if not _row.official then raise exception 'Resident notices belong to their author and are never rewritten'; end if;
  if not public.admin_scope_ok(_row.community_id) then raise exception 'This notice is outside your streets'; end if;
  perform set_config('my_street.admin_override', 'on', true);
  update public.community_notices set title = btrim(_title), body = btrim(_body) where id = _notice;
  perform public.admin_audit_write('street.notice_edited', 'community_notice', _notice,
    jsonb_build_object('title', _row.title, 'body', _row.body),
    jsonb_build_object('title', _title, 'body', _body), _reason);
end $$;
revoke all on function public.admin_edit_street_notice(uuid,text,text,text) from public;
grant execute on function public.admin_edit_street_notice(uuid,text,text,text) to authenticated;

create or replace function public.admin_retract_notice(_notice uuid, _reason text)
returns void language plpgsql security definer set search_path = public as $$
declare _row public.community_notices;
begin
  if not public.admin_can('publish') and not public.admin_can('streets') then raise exception 'Not allowed'; end if;
  select * into _row from public.community_notices where id = _notice for update;
  if _row.id is null then raise exception 'Notice not found'; end if;
  if not public.admin_scope_ok(_row.community_id) then raise exception 'This notice is outside your streets'; end if;
  perform set_config('my_street.admin_override', 'on', true);
  update public.community_notices set retracted_at = now() where id = _notice;
  perform public.admin_audit_write('street.notice_retracted', 'community_notice', _notice,
    to_jsonb(_row), jsonb_build_object('retracted_at', now()), _reason);
end $$;
revoke all on function public.admin_retract_notice(uuid,text) from public;
grant execute on function public.admin_retract_notice(uuid,text) to authenticated;

/* ------------------------------------------------------------------ */
/* 13.10 Groups and reported messages                                 */
/* ------------------------------------------------------------------ */

create or replace function public.admin_conversations(
  _q text default '', _community uuid default null, _limit integer default 30, _offset integer default 0
) returns table (
  id uuid, title text, kind text, community_id uuid, community_name text, category text,
  description text, join_mode text, official boolean, suspended_at timestamptz,
  members bigint, messages bigint, reported bigint, last_message_at timestamptz,
  created_at timestamptz, total_count bigint
) language plpgsql stable security definer set search_path = public as $$
declare _scope uuid[] := public.admin_scopes(); _q2 text := btrim(coalesce(_q, ''));
begin
  if not public.admin_can('chat') then raise exception 'Not allowed'; end if;
  return query
    select cv.id, cv.title, cv.kind, cv.community_id, c.name, cv.category, cv.description,
      cv.join_mode, cv.official, cv.suspended_at,
      (select count(*) from public.conversation_members m where m.conversation_id = cv.id and m.status = 'active'),
      (select count(*) from public.messages msg where msg.conversation_id = cv.id),
      (select count(*) from public.message_reports mr join public.messages msg on msg.id = mr.message_id
        where msg.conversation_id = cv.id and mr.status = 'open'),
      (select max(msg.created_at) from public.messages msg where msg.conversation_id = cv.id),
      cv.created_at, count(*) over()
    from public.conversations cv
    left join public.communities c on c.id = cv.community_id
    where cv.kind = 'community'
      and (_scope is null or cv.community_id = any(_scope))
      and (_community is null or cv.community_id = _community)
      and (_q2 = '' or cv.title ilike '%' || _q2 || '%')
    order by coalesce(cv.suspended_at, cv.created_at) desc
    limit greatest(1, least(coalesce(_limit, 30), 100))
    offset greatest(0, coalesce(_offset, 0));
end $$;
revoke all on function public.admin_conversations(text,uuid,integer,integer) from public;
grant execute on function public.admin_conversations(text,uuid,integer,integer) to authenticated;

/* Metadata plus reported messages only. No routine message browsing. */
create or replace function public.admin_conversation_detail(_conversation uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _row public.conversations; _out jsonb;
begin
  if not public.admin_can('chat') then raise exception 'Not allowed'; end if;
  select * into _row from public.conversations where id = _conversation;
  if _row.id is null then raise exception 'Group not found'; end if;
  if _row.kind = 'direct' then
    raise exception 'Private conversations are only opened through a reported message';
  end if;
  if not public.admin_scope_ok(_row.community_id) then raise exception 'This group is outside your streets'; end if;
  select jsonb_build_object(
    'conversation', jsonb_build_object(
      'id', _row.id, 'title', _row.title, 'kind', _row.kind, 'community_id', _row.community_id,
      'category', _row.category, 'description', _row.description, 'join_mode', _row.join_mode,
      'official', _row.official, 'suspended_at', _row.suspended_at, 'created_at', _row.created_at),
    'members', coalesce((select jsonb_agg(jsonb_build_object(
        'user_id', m.user_id, 'role', m.role, 'status', m.status,
        'name', coalesce(p.display_name, p.username, 'Neighbour')))
      from public.conversation_members m left join public.profiles p on p.id = m.user_id
      where m.conversation_id = _conversation order by m.joined_at limit 200), '[]'::jsonb),
    'reported_messages', coalesce((select jsonb_agg(jsonb_build_object(
        'report_id', mr.id, 'message_id', msg.id, 'reason', mr.reason, 'status', mr.status,
        'created_at', mr.created_at, 'excerpt', left(msg.body, 200)))
      from public.message_reports mr join public.messages msg on msg.id = mr.message_id
      where msg.conversation_id = _conversation
      order by mr.created_at desc limit 50), '[]'::jsonb),
    'message_count', (select count(*) from public.messages where conversation_id = _conversation)
  ) into _out;
  return _out;
end $$;
revoke all on function public.admin_conversation_detail(uuid) from public;
grant execute on function public.admin_conversation_detail(uuid) to authenticated;

create or replace function public.admin_group_action(
  _conversation uuid, _action text, _reason text default '',
  _member uuid default null, _title text default null, _description text default null,
  _join_mode text default null
) returns void language plpgsql security definer set search_path = public as $$
declare _row public.conversations;
begin
  if not public.admin_can('chat') then raise exception 'Not allowed'; end if;
  select * into _row from public.conversations where id = _conversation for update;
  if _row.id is null then raise exception 'Group not found'; end if;
  if not public.admin_scope_ok(_row.community_id) then raise exception 'This group is outside your streets'; end if;

  if _action = 'suspend' then
    if char_length(btrim(coalesce(_reason, ''))) < 5 then raise exception 'Give a reason'; end if;
    update public.conversations set suspended_at = now(), suspended_reason = left(btrim(_reason), 500) where id = _conversation;
  elsif _action = 'restore' then
    update public.conversations set suspended_at = null, suspended_reason = '' where id = _conversation;
  elsif _action = 'update' then
    if _row.kind <> 'community' then raise exception 'Private conversations cannot be edited as groups'; end if;
    if _join_mode is not null and _join_mode not in ('open','approval') then raise exception 'Unknown join mode'; end if;
    update public.conversations set
      title = coalesce(nullif(btrim(coalesce(_title, '')), ''), title),
      description = coalesce(left(_description, 500), description),
      join_mode = coalesce(_join_mode, join_mode)
    where id = _conversation;
  elsif _action in ('add_admin','remove_admin','remove_member') then
    if _member is null then raise exception 'Choose a member'; end if;
    if _action = 'remove_member' then
      delete from public.conversation_members where conversation_id = _conversation and user_id = _member;
    else
      update public.conversation_members
        set role = case when _action = 'add_admin' then 'admin' else 'member' end
        where conversation_id = _conversation and user_id = _member;
    end if;
    if not found then raise exception 'This person is not in the group'; end if;
  else
    raise exception 'Unknown group action';
  end if;

  perform public.admin_audit_write('group.' || _action, 'conversation', _conversation,
    to_jsonb(_row), (select to_jsonb(cv) from public.conversations cv where cv.id = _conversation), _reason);
end $$;
revoke all on function public.admin_group_action(uuid,text,text,uuid,text,text,text) from public;
grant execute on function public.admin_group_action(uuid,text,text,uuid,text,text,text) to authenticated;

create or replace function public.admin_create_group(
  _community uuid, _title text, _category text default 'community',
  _description text default '', _join_mode text default 'open'
) returns uuid language plpgsql security definer set search_path = public as $$
declare _id uuid;
begin
  if not public.admin_can('chat') then raise exception 'Not allowed'; end if;
  if not public.admin_scope_ok(_community) then raise exception 'This street is outside your assignment'; end if;
  if _category not in ('general','community','help','business','events') then raise exception 'Unknown category'; end if;
  if _join_mode not in ('open','approval') then raise exception 'Unknown join mode'; end if;
  if char_length(btrim(coalesce(_title, ''))) < 2 then raise exception 'Give the group a name'; end if;
  if not exists (select 1 from public.communities where id = _community and archived_at is null) then
    raise exception 'Street not found';
  end if;
  insert into public.conversations (community_id, kind, title, category, description, join_mode, official)
  values (_community, 'community', btrim(_title), _category, left(coalesce(_description, ''), 500), _join_mode, true)
  returning id into _id;
  insert into public.conversation_members (conversation_id, user_id, role, status)
  values (_id, auth.uid(), 'admin', 'active');
  perform public.admin_audit_write('group.created', 'conversation', _id, null,
    jsonb_build_object('community_id', _community, 'title', _title), '');
  return _id;
end $$;
revoke all on function public.admin_create_group(uuid,text,text,text,text) from public;
grant execute on function public.admin_create_group(uuid,text,text,text,text) to authenticated;

/* The documented abuse-investigation path: one reported message, a written
   reason, and an entry in conversation_access_log. */
create or replace function public.admin_read_reported_message(_message uuid, _reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _row public.messages; _conversation uuid; _report uuid; _out jsonb;
begin
  if not public.admin_can('chat') then raise exception 'Not allowed'; end if;
  if char_length(btrim(coalesce(_reason, ''))) < 10 then
    raise exception 'Record a reason of at least ten characters for opening a reported message';
  end if;
  select * into _row from public.messages where id = _message;
  if _row.id is null then raise exception 'Message not found'; end if;
  select mr.id, msg.conversation_id into _report, _conversation
    from public.message_reports mr join public.messages msg on msg.id = mr.message_id
    where mr.message_id = _message
    order by mr.created_at limit 1;
  if _report is null then
    raise exception 'Private messages are not browsable: an open report is required';
  end if;
  if not public.admin_scope_ok(_conversation) then raise exception 'This conversation is outside your streets'; end if;
  if exists (select 1 from public.conversations where id = _conversation and kind = 'direct')
     and public.admin_scopes() is not null then
    raise exception 'Private conversations are investigated by the Super Admin';
  end if;

  insert into public.conversation_access_log (admin_id, conversation_id, message_id, reason)
  values (auth.uid(), _conversation, _row.id, btrim(_reason));
  perform public.admin_audit_write('message.reported_read', 'message', _row.id, null,
    jsonb_build_object('conversation_id', _conversation, 'report_id', _report), _reason);

  select jsonb_build_object(
    'id', _row.id, 'conversation_id', _row.conversation_id, 'sender_id', _row.sender_id,
    'body', _row.body, 'attachment_path', _row.attachment_path, 'created_at', _row.created_at,
    'report_id', _report
  ) into _out;
  return _out;
end $$;
revoke all on function public.admin_read_reported_message(uuid,text) from public;
grant execute on function public.admin_read_reported_message(uuid,text) to authenticated;

/* ------------------------------------------------------------------ */
/* 13.11 Verification                                                 */
/* ------------------------------------------------------------------ */

create or replace function public.admin_verification_queue(
  _kind text default 'all', _status text default 'pending', _limit integer default 40, _offset integer default 0
) returns table (
  source text, id uuid, kind text, method text, status text, reference text,
  user_id uuid, user_name text, username text, business_id uuid, business_name text,
  has_document boolean, review_note text, created_at timestamptz, total_count bigint
) language plpgsql stable security definer set search_path = public as $$
declare _scope uuid[] := public.admin_scopes();
begin
  if not public.admin_can('verification') then raise exception 'Not allowed'; end if;
  return query
    with queue as (
      select 'request'::text as source, v.id, v.kind, v.method, v.status, v.reference,
        v.user_id, coalesce(p.display_name, p.username, 'Neighbour') as user_name, p.username,
        v.business_id, b.name as business_name,
        (v.document_path is not null) as has_document, v.review_note, v.created_at,
        p.community_id
      from public.verification_requests v
      left join public.profiles p on p.id = v.user_id
      left join public.businesses b on b.id = v.business_id
      union all
      select 'recommendation', r.id, 'neighbour', 'neighbour', r.status, '', r.subject_id,
        coalesce(p.display_name, p.username, 'Neighbour'), p.username, null, null,
        false, r.review_note, r.created_at, p.community_id
      from public.resident_recommendations r
      left join public.profiles p on p.id = r.subject_id
      union all
      select 'street_change', s.id, 'street_change', 'street_admin', s.status, '',
        s.user_id, coalesce(p.display_name, p.username, 'Neighbour'), p.username, null, null,
        false, s.review_note, s.created_at, s.from_community
      from public.street_change_requests s
      left join public.profiles p on p.id = s.user_id
      union all
      select 'map_contributor', mc.id, 'map_contributor', 'street_admin', mc.status, '',
        mc.user_id, coalesce(p.display_name, p.username, 'Neighbour'), p.username, null, null,
        false, mc.review_note, mc.created_at, mc.community_id
      from public.map_contributors mc
      left join public.profiles p on p.id = mc.user_id
    )
    select q.source, q.id, q.kind, q.method, q.status, q.reference,
      q.user_id, q.user_name, q.username, q.business_id, q.business_name,
      q.has_document, q.review_note, q.created_at, count(*) over()
    from queue q
    where (_scope is null or q.community_id = any(_scope))
      and (_kind = 'all'
        or (_kind = 'resident' and q.source = 'request' and q.kind in ('phone','address','identity'))
        or (_kind = 'business' and (q.source = 'request' and q.kind = 'business' or q.source = 'request' and q.business_id is not null))
        or (_kind = 'neighbour' and q.source = 'recommendation')
        or (_kind = 'street_change' and q.source = 'street_change')
        or (_kind = 'map_contributor' and q.source = 'map_contributor'))
      and (_status = 'all' or q.status = _status)
    order by q.created_at
    limit greatest(1, least(coalesce(_limit, 40), 100))
    offset greatest(0, coalesce(_offset, 0));
end $$;
revoke all on function public.admin_verification_queue(text,text,integer,integer) from public;
grant execute on function public.admin_verification_queue(text,text,integer,integer) to authenticated;

create or replace function public.admin_decide_verification(
  _request uuid, _decision text, _note text default '', _method text default null
) returns void language plpgsql security definer set search_path = public as $$
declare _row public.verification_requests; _before jsonb;
begin
  if not public.admin_can('verification') then raise exception 'Not allowed'; end if;
  select * into _row from public.verification_requests where id = _request for update;
  if _row.id is null then raise exception 'Request not found'; end if;
  if _row.user_id = auth.uid() then raise exception 'You cannot decide your own verification'; end if;
  if _decision not in ('approve','reject','info','reopen','revoke') then raise exception 'Unknown decision'; end if;
  if _decision in ('reject','info','revoke') and char_length(btrim(coalesce(_note, ''))) < 5 then
    raise exception 'Record a reason for this decision';
  end if;
  if _decision in ('approve','reject','info') and _row.status not in ('pending','info_requested') then
    raise exception 'This request is already %', _row.status;
  end if;
  _before := to_jsonb(_row);
  perform set_config('my_street.admin_override', 'on', true);

  if _decision = 'reopen' then
    update public.verification_requests set status = 'pending', reviewer_id = null,
      review_note = left(coalesce(_note, ''), 500), reviewed_at = null where id = _request;
  elsif _decision = 'info' then
    update public.verification_requests set status = 'info_requested', reviewer_id = auth.uid(),
      review_note = left(btrim(_note), 500), reviewed_at = now(),
      method = coalesce(_method, method) where id = _request;
  elsif _decision = 'revoke' then
    update public.verification_requests set status = 'revoked', reviewer_id = auth.uid(),
      review_note = left(btrim(_note), 500), reviewed_at = now() where id = _request;
    if _row.kind = 'phone' then update public.profiles set phone_verified = false where id = _row.user_id;
    elsif _row.kind = 'identity' then update public.profiles set identity_verified = false where id = _row.user_id;
    elsif _row.kind = 'address' then update public.profiles set address_verified = false where id = _row.user_id;
    elsif _row.kind = 'business' and _row.business_id is not null then
      update public.businesses set verification_status = 'rejected' where id = _row.business_id;
    end if;
  else
    update public.verification_requests set
      status = case when _decision = 'approve' then 'approved' else 'rejected' end,
      reviewer_id = auth.uid(), review_note = left(coalesce(_note, ''), 500),
      reviewed_at = now(), method = coalesce(_method, method)
    where id = _request;
    if _decision = 'approve' then
      if _row.kind = 'phone' then update public.profiles set phone_verified = true where id = _row.user_id;
      elsif _row.kind = 'identity' then update public.profiles set identity_verified = true where id = _row.user_id;
      elsif _row.kind = 'address' then update public.profiles set address_verified = true where id = _row.user_id;
      elsif _row.kind = 'business' and _row.business_id is not null then
        update public.businesses set verification_status = 'verified', verified_at = now() where id = _row.business_id;
      end if;
    elsif _row.kind = 'business' and _row.business_id is not null then
      update public.businesses set verification_status = 'rejected' where id = _row.business_id;
    end if;
  end if;

  perform public.admin_audit_write('verification.' || _decision, 'verification_request', _request,
    _before, (select to_jsonb(v) from public.verification_requests v where v.id = _request), _note);
  insert into public.notifications (user_id, kind, title, body)
  values (_row.user_id, 'verification',
    case _decision when 'approve' then 'Your verification was approved'
                   when 'reject' then 'Your verification was not approved'
                   when 'info' then 'More information is needed for your verification'
                   when 'reopen' then 'Your verification was reopened'
                   else 'Your verification was revoked' end,
    left(coalesce(nullif(btrim(_note), ''), 'Open Verification on your profile for details.'), 500));
end $$;
revoke all on function public.admin_decide_verification(uuid,text,text,text) from public;
grant execute on function public.admin_decide_verification(uuid,text,text,text) to authenticated;

create or replace function public.admin_recommendation_decide(_id uuid, _accept boolean, _note text default '')
returns void language plpgsql security definer set search_path = public as $$
declare _row public.resident_recommendations;
begin
  if not public.admin_can('verification') then raise exception 'Not allowed'; end if;
  select * into _row from public.resident_recommendations where id = _id for update;
  if _row.id is null then raise exception 'Recommendation not found'; end if;
  if _row.recommender_id = auth.uid() then raise exception 'You cannot decide a recommendation you wrote'; end if;
  update public.resident_recommendations set
    status = case when _accept then 'accepted' else 'rejected' end,
    reviewer_id = auth.uid(), review_note = left(coalesce(_note, ''), 500), reviewed_at = now()
  where id = _id;
  perform public.admin_audit_write('verification.recommendation_' || case when _accept then 'accepted' else 'rejected' end,
    'recommendation', _id, to_jsonb(_row), null, _note);
end $$;
revoke all on function public.admin_recommendation_decide(uuid,boolean,text) from public;
grant execute on function public.admin_recommendation_decide(uuid,boolean,text) to authenticated;

/* An attestation is evidence, never an automatic approval: the reviewer still
   decides. Only residents whose own address is verified may recommend. */
create or replace function public.recommend_resident(_subject uuid, _community uuid, _statement text)
returns uuid language plpgsql security definer set search_path = public as $$
declare _id uuid;
begin
  if auth.uid() is null then raise exception 'Sign in to recommend a neighbour'; end if;
  if _subject = auth.uid() then raise exception 'You cannot recommend yourself'; end if;
  if not public.is_member(_community) then raise exception 'You must belong to this street'; end if;
  if not exists (select 1 from public.memberships where user_id = _subject and community_id = _community) then
    raise exception 'That neighbour is not in this street';
  end if;
  if not exists (select 1 from public.profiles where id = auth.uid() and address_verified) then
    raise exception 'Only verified residents can recommend a neighbour';
  end if;
  insert into public.resident_recommendations (subject_id, recommender_id, community_id, statement)
  values (_subject, auth.uid(), _community, btrim(_statement))
  on conflict (subject_id, recommender_id, community_id) do update
    set statement = excluded.statement, status = 'pending', review_note = '', reviewed_at = null
  returning id into _id;
  return _id;
end $$;
revoke all on function public.recommend_resident(uuid,uuid,text) from public;
grant execute on function public.recommend_resident(uuid,uuid,text) to authenticated;

create or replace function public.request_street_change(_to_community uuid, _reason text)
returns uuid language plpgsql security definer set search_path = public as $$
declare _id uuid; _from uuid;
begin
  if auth.uid() is null then raise exception 'Sign in to request a street change'; end if;
  select community_id into _from from public.profiles where id = auth.uid();
  if _to_community = _from then raise exception 'You already belong to this street'; end if;
  if not exists (select 1 from public.communities where id = _to_community and archived_at is null) then
    raise exception 'Street not found';
  end if;
  insert into public.street_change_requests (user_id, from_community, to_community, reason)
  values (auth.uid(), _from, _to_community, btrim(_reason))
  returning id into _id;
  return _id;
end $$;
revoke all on function public.request_street_change(uuid,text) from public;
grant execute on function public.request_street_change(uuid,text) to authenticated;

/* Opening a private document is a justified, audited action, never a browse. */
create or replace function public.admin_document_path(_request uuid, _reason text)
returns text language plpgsql security definer set search_path = public as $$
declare _row public.verification_requests;
begin
  if not public.admin_can('verification') then raise exception 'Not allowed'; end if;
  if char_length(btrim(coalesce(_reason, ''))) < 10 then
    raise exception 'Record a reason of at least ten characters for opening a document';
  end if;
  select * into _row from public.verification_requests where id = _request;
  if _row.id is null or _row.document_path is null then raise exception 'This request has no document'; end if;
  if not public.admin_scope_ok(null) and not exists (
    select 1 from public.memberships m where m.user_id = _row.user_id and m.community_id = any(public.admin_scopes())
  ) then
    raise exception 'This document is outside your streets';
  end if;
  perform public.admin_audit_write('verification.document_viewed', 'verification_request', _request,
    null, jsonb_build_object('path', _row.document_path), _reason);
  return _row.document_path;
end $$;
revoke all on function public.admin_document_path(uuid,text) from public;
grant execute on function public.admin_document_path(uuid,text) to authenticated;

create or replace function public.admin_street_change_decide(_id uuid, _approve boolean, _note text default '')
returns void language plpgsql security definer set search_path = public as $$
declare _row public.street_change_requests; _old uuid;
begin
  if not public.admin_can('verification') then raise exception 'Not allowed'; end if;
  select * into _row from public.street_change_requests where id = _id for update;
  if _row.id is null or _row.status <> 'pending' then raise exception 'No open street change request'; end if;
  if _row.user_id = auth.uid() then raise exception 'You cannot decide your own request'; end if;
  if not public.admin_scope_ok(_row.to_community) then raise exception 'This street is outside your assignment'; end if;

  if _approve then
    select community_id into _old from public.profiles where id = _row.user_id;
    perform set_config('my_street.admin_override', 'on', true);
    update public.profiles set community_id = _row.to_community where id = _row.user_id;
    insert into public.memberships (user_id, community_id) values (_row.user_id, _row.to_community)
      on conflict do nothing;
    if _old is not null then delete from public.memberships where user_id = _row.user_id and community_id = _old; end if;
  end if;
  update public.street_change_requests set
    status = case when _approve then 'approved' else 'rejected' end,
    reviewer_id = auth.uid(), review_note = left(coalesce(_note, ''), 500), reviewed_at = now()
  where id = _id;
  perform public.admin_audit_write('verification.street_change_' || case when _approve then 'approved' else 'rejected' end,
    'street_change_request', _id, to_jsonb(_row), null, _note);
  insert into public.notifications (user_id, kind, title, body)
  values (_row.user_id, 'verification',
    case when _approve then 'Your street change was approved' else 'Your street change was not approved' end,
    left(coalesce(nullif(btrim(_note), ''), 'Open Verification on your profile for details.'), 500));
end $$;
revoke all on function public.admin_street_change_decide(uuid,boolean,text) from public;
grant execute on function public.admin_street_change_decide(uuid,boolean,text) to authenticated;

create or replace function public.request_map_contributor(_community uuid, _note text default '')
returns uuid language plpgsql security definer set search_path = public as $$
declare _id uuid;
begin
  if auth.uid() is null then raise exception 'Sign in to ask to help with the map'; end if;
  if not public.is_member(_community) then raise exception 'Join this street first'; end if;
  insert into public.map_contributors (user_id, community_id, note)
  values (auth.uid(), _community, left(coalesce(_note, ''), 300))
  on conflict (user_id, community_id) do update set note = excluded.note, status = 'pending'
  returning id into _id;
  return _id;
end $$;
revoke all on function public.request_map_contributor(uuid,text) from public;
grant execute on function public.request_map_contributor(uuid,text) to authenticated;

create or replace function public.admin_map_contributor_decide(_id uuid, _action text, _note text default '')
returns void language plpgsql security definer set search_path = public as $$
declare _row public.map_contributors;
begin
  if not public.admin_can('map') then raise exception 'Not allowed'; end if;
  select * into _row from public.map_contributors where id = _id for update;
  if _row.id is null then raise exception 'Contributor request not found'; end if;
  if not public.admin_scope_ok(_row.community_id) then raise exception 'This street is outside your assignment'; end if;
  if _action not in ('approve','reject','suspend') then raise exception 'Unknown decision'; end if;
  update public.map_contributors set
    status = case _action when 'approve' then 'approved' when 'reject' then 'rejected' else 'suspended' end,
    reviewer_id = auth.uid(), review_note = left(coalesce(_note, ''), 500), reviewed_at = now()
  where id = _id;
  if _action = 'approve' then
    insert into public.memberships (user_id, community_id) values (_row.user_id, _row.community_id)
      on conflict do nothing;
  end if;
  perform public.admin_audit_write('map.contributor_' || _action, 'map_contributor', _id,
    to_jsonb(_row), null, _note);
end $$;
revoke all on function public.admin_map_contributor_decide(uuid,text,text) from public;
grant execute on function public.admin_map_contributor_decide(uuid,text,text) to authenticated;

/* ------------------------------------------------------------------ */
/* 13.12 Businesses and map places                                    */
/* ------------------------------------------------------------------ */

create or replace function public.admin_businesses(
  _q text default '', _status text default 'all', _limit integer default 30, _offset integer default 0
) returns table (
  id uuid, name text, category text, owner_id uuid, owner_name text,
  verification_status text, suspended_at timestamptz, is_listed boolean,
  address_label text, created_at timestamptz, open_reports bigint, total_count bigint
) language plpgsql stable security definer set search_path = public as $$
declare _scope uuid[] := public.admin_scopes(); _q2 text := btrim(coalesce(_q, ''));
begin
  if not public.admin_can('businesses') then raise exception 'Not allowed'; end if;
  return query
    select b.id, b.name, b.category, b.owner_id,
      coalesce(p.display_name, p.username, 'Neighbour'), b.verification_status,
      b.suspended_at, b.is_listed, b.address_label, b.created_at,
      (select count(*) from public.moderation_actions ma
        where ma.action = 'report.filed' and ma.entity = 'business' and ma.entity_id = b.id),
      count(*) over()
    from public.businesses b
    left join public.profiles p on p.id = b.owner_id
    where (_scope is null or exists (
        select 1 from public.memberships m where m.user_id = b.owner_id and m.community_id = any(_scope)))
      and (_q2 = '' or b.name ilike '%' || _q2 || '%' or b.address_label ilike '%' || _q2 || '%')
      and (_status = 'all'
        or (_status = 'pending' and b.verification_status = 'pending')
        or (_status = 'verified' and b.verification_status = 'verified')
        or (_status = 'rejected' and b.verification_status = 'rejected')
        or (_status = 'suspended' and b.suspended_at is not null))
    order by b.created_at desc
    limit greatest(1, least(coalesce(_limit, 30), 100))
    offset greatest(0, coalesce(_offset, 0));
end $$;
revoke all on function public.admin_businesses(text,text,integer,integer) from public;
grant execute on function public.admin_businesses(text,text,integer,integer) to authenticated;

create or replace function public.admin_business_action(_business uuid, _action text, _reason text default '')
returns void language plpgsql security definer set search_path = public as $$
declare _row public.businesses;
begin
  if not public.admin_can('businesses') then raise exception 'Not allowed'; end if;
  select * into _row from public.businesses where id = _business for update;
  if _row.id is null then raise exception 'Business not found'; end if;
  if not public.admin_scope_ok(null) or (public.admin_scopes() is not null and not exists (
      select 1 from public.memberships m where m.user_id = _row.owner_id and m.community_id = any(public.admin_scopes()))) then
    raise exception 'This business is outside your streets';
  end if;
  if _action in ('suspend','unlist') and char_length(btrim(coalesce(_reason, ''))) < 5 then
    raise exception 'Give a reason';
  end if;
  perform set_config('my_street.admin_override', 'on', true);
  if _action = 'verify' then
    update public.businesses set verification_status = 'verified', verified_at = now() where id = _business;
  elsif _action = 'reject' then
    update public.businesses set verification_status = 'rejected', is_listed = false where id = _business;
  elsif _action = 'suspend' then
    update public.businesses set suspended_at = now(), suspended_reason = left(btrim(_reason), 500), is_listed = false
    where id = _business;
  elsif _action = 'restore' then
    update public.businesses set suspended_at = null, suspended_reason = '' where id = _business;
  elsif _action = 'unlist' then
    update public.businesses set is_listed = false where id = _business;
  else
    raise exception 'Unknown business action';
  end if;
  perform public.admin_audit_write('business.' || _action, 'business', _business,
    to_jsonb(_row), (select to_jsonb(b) from public.businesses b where b.id = _business), _reason);
  insert into public.notifications (user_id, kind, title, body)
  values (_row.owner_id, 'business', 'Your business listing was ' || replace(_action, '_', ' '),
    left(coalesce(nullif(btrim(_reason), ''), 'Open My Business for details.'), 500));
end $$;
revoke all on function public.admin_business_action(uuid,text,text) from public;
grant execute on function public.admin_business_action(uuid,text,text) to authenticated;

create or replace function public.admin_map_places(
  _q text default '', _limit integer default 40, _offset integer default 0
) returns table (
  id uuid, community_id uuid, community_name text, name text, category text,
  location_label text, review_status text, archived_at timestamptz,
  created_by uuid, creator_name text, created_at timestamptz, total_count bigint
) language plpgsql stable security definer set search_path = public as $$
declare _scope uuid[] := public.admin_scopes(); _q2 text := btrim(coalesce(_q, ''));
begin
  if not public.admin_can('map') then raise exception 'Not allowed'; end if;
  return query
    select pl.id, pl.community_id, c.name, pl.name, pl.category, pl.location_label,
      pl.review_status, pl.archived_at, pl.created_by,
      coalesce(p.display_name, p.username, 'Neighbour'), pl.created_at, count(*) over()
    from public.community_places pl
    join public.communities c on c.id = pl.community_id
    left join public.profiles p on p.id = pl.created_by
    where (_scope is null or pl.community_id = any(_scope))
      and (_q2 = '' or pl.name ilike '%' || _q2 || '%' or pl.location_label ilike '%' || _q2 || '%')
    order by pl.archived_at nulls first, pl.created_at desc
    limit greatest(1, least(coalesce(_limit, 40), 100))
    offset greatest(0, coalesce(_offset, 0));
end $$;
revoke all on function public.admin_map_places(text,integer,integer) from public;
grant execute on function public.admin_map_places(text,integer,integer) to authenticated;

create or replace function public.admin_map_place_action(_place uuid, _action text, _reason text default '')
returns void language plpgsql security definer set search_path = public as $$
declare _row public.community_places;
begin
  if not public.admin_can('map') then raise exception 'Not allowed'; end if;
  select * into _row from public.community_places where id = _place for update;
  if _row.id is null then raise exception 'Place not found'; end if;
  if not public.admin_scope_ok(_row.community_id) then raise exception 'This place is outside your streets'; end if;
  if _action = 'approve' then
    update public.community_places set review_status = 'published', reviewed_by = auth.uid(), reviewed_at = now()
    where id = _place;
  elsif _action = 'reject' then
    update public.community_places set review_status = 'rejected', reviewed_by = auth.uid(), reviewed_at = now()
    where id = _place;
  elsif _action = 'archive' then
    if char_length(btrim(coalesce(_reason, ''))) < 5 then raise exception 'Give a reason'; end if;
    update public.community_places set archived_at = now() where id = _place;
  elsif _action = 'restore' then
    update public.community_places set archived_at = null where id = _place;
  else
    raise exception 'Unknown place action';
  end if;
  perform public.admin_audit_write('map.place_' || _action, 'community_place', _place,
    to_jsonb(_row), (select to_jsonb(x) from public.community_places x where x.id = _place), _reason);
end $$;
revoke all on function public.admin_map_place_action(uuid,text,text) from public;
grant execute on function public.admin_map_place_action(uuid,text,text) to authenticated;

create or replace function public.admin_street_request_decide(_community uuid, _approve boolean, _note text default '')
returns void language plpgsql security definer set search_path = public as $$
declare _row public.communities;
begin
  if not public.admin_can('map') and not public.admin_can('streets') then raise exception 'Not allowed'; end if;
  select * into _row from public.communities where id = _community for update;
  if _row.id is null or _row.status <> 'requested' then raise exception 'No street request waiting'; end if;
  if _approve then
    update public.communities set status = 'verified' where id = _community;
  else
    update public.communities set archived_at = now(),
      archived_reason = 'Street request declined: ' || left(coalesce(_note, ''), 300)
    where id = _community;
  end if;
  perform public.admin_audit_write('map.street_request_' || case when _approve then 'approved' else 'declined' end,
    'community', _community, to_jsonb(_row), null, _note);
  insert into public.notifications (user_id, kind, title, body)
  values (_row.created_by, 'map',
    case when _approve then 'Your street was added to the map' else 'Your street request was not approved' end,
    left(coalesce(nullif(btrim(_note), ''), 'Open the map for nearby streets.'), 500));
end $$;
revoke all on function public.admin_street_request_decide(uuid,boolean,text) from public;
grant execute on function public.admin_street_request_decide(uuid,boolean,text) to authenticated;

/* ------------------------------------------------------------------ */
/* 13.13 Reports                                                      */
/* ------------------------------------------------------------------ */

create or replace function public.admin_reports(
  _source text default 'all', _status text default 'open', _limit integer default 40, _offset integer default 0
) returns table (
  source text, id uuid, kind text, target_id uuid, reason text, status text,
  reporter_id uuid, reporter_name text, excerpt text, community_id uuid,
  conversation_id uuid, created_at timestamptz, total_count bigint
) language plpgsql stable security definer set search_path = public as $$
declare _scope uuid[] := public.admin_scopes();
begin
  if not public.admin_can('reports') then raise exception 'Not allowed'; end if;
  return query
    with report_rows as (
      select 'post'::text as source, r.id, 'post'::text as kind, r.post_id as target_id,
        r.reason, r.status, r.reporter_id,
        coalesce(rp.display_name, rp.username, 'Neighbour') as reporter_name,
        left(po.body, 240) as excerpt, po.community_id, null::uuid as conversation_id, r.created_at
      from public.reports r
      join public.posts po on po.id = r.post_id
      left join public.profiles rp on rp.id = r.reporter_id
      union all
      select 'message', mr.id, 'message', mr.message_id, mr.reason, mr.status, mr.reporter_id,
        coalesce(rp.display_name, rp.username, 'Neighbour'), left(msg.body, 240),
        cv.community_id, cv.id, mr.created_at
      from public.message_reports mr
      join public.messages msg on msg.id = mr.message_id
      join public.conversations cv on cv.id = msg.conversation_id
      left join public.profiles rp on rp.id = mr.reporter_id
      union all
      select 'flag', ma.id, ma.entity, ma.entity_id, coalesce(ma.detail->>'reason', ''), 'open',
        ma.actor_id, coalesce(rp.display_name, rp.username, 'Neighbour'), null::text,
        null::uuid, null::uuid, ma.created_at
      from public.moderation_actions ma
      left join public.profiles rp on rp.id = ma.actor_id
      where ma.action = 'report.filed'
    )
    select rr.source, rr.id, rr.kind, rr.target_id, rr.reason, rr.status,
      rr.reporter_id, rr.reporter_name, rr.excerpt, rr.community_id, rr.conversation_id,
      rr.created_at, count(*) over()
    from report_rows rr
    where (_scope is null or (rr.community_id is not null and rr.community_id = any(_scope)))
      and (_source = 'all' or rr.source = _source)
      and (_status = 'all' or rr.status = _status)
    order by rr.created_at desc
    limit greatest(1, least(coalesce(_limit, 40), 100))
    offset greatest(0, coalesce(_offset, 0));
end $$;
revoke all on function public.admin_reports(text,text,integer,integer) from public;
grant execute on function public.admin_reports(text,text,integer,integer) to authenticated;

create or replace function public.admin_report_action(
  _source text, _id uuid, _action text, _reason text default ''
) returns void language plpgsql security definer set search_path = public as $$
declare _post uuid; _message uuid; _kind text;
begin
  if not public.admin_can('reports') then raise exception 'Not allowed'; end if;
  if _action not in ('dismiss','action') then raise exception 'Unknown report action'; end if;
  if _action = 'action' and char_length(btrim(coalesce(_reason, ''))) < 5 then
    raise exception 'Give a reason for acting on a report';
  end if;

  if _source = 'post' then
    select post_id into _post from public.reports where id = _id;
    if _post is null then raise exception 'Report not found'; end if;
    update public.reports set
      status = case when _action = 'dismiss' then 'dismissed' else 'actioned' end,
      handled_by = auth.uid(), handled_at = now()
    where id = _id;
    if _action = 'action' then perform public.admin_post_action(_post, 'hide', _reason); end if;
  elsif _source = 'message' then
    select message_id into _message from public.message_reports where id = _id;
    if _message is null then raise exception 'Report not found'; end if;
    update public.message_reports set
      status = case when _action = 'dismiss' then 'dismissed' else 'actioned' end,
      handled_by = auth.uid(), handled_at = now()
    where id = _id;
    if _action = 'action' then
      insert into public.content_archive (entity, entity_id, author_id, body, removed_by, reason)
      select 'message', m.id, m.sender_id, m.body, auth.uid(), btrim(_reason)
      from public.messages m where m.id = _message;
      delete from public.messages where id = _message;
    end if;
  elsif _source = 'flag' then
    select entity, entity_id into _kind, _post from public.moderation_actions where id = _id and action = 'report.filed';
    if _kind is null then raise exception 'Report not found'; end if;
  else
    raise exception 'Unknown report source';
  end if;

  perform public.admin_audit_write('report.' || _action, coalesce(_kind, _source), _id,
    null, jsonb_build_object('action', _action, 'target', coalesce(_post, _message)), _reason);
end $$;
revoke all on function public.admin_report_action(text,uuid,text,text) from public;
grant execute on function public.admin_report_action(text,uuid,text,text) to authenticated;

/* ------------------------------------------------------------------ */
/* 13.14 Settings, announcements and audit                            */
/* ------------------------------------------------------------------ */

insert into public.platform_settings (key, value, is_public) values
  ('platform_name', '"MY STREET"'::jsonb, true),
  ('tagline', '"One street, one people."'::jsonb, true),
  ('community_guidelines', '"Be kind. Report problems instead of arguing. Never share a neighbour''s address, phone or documents."'::jsonb, true),
  ('verification_requirements', '{"document_required": false, "accepts_alternatives": true}'::jsonb, true),
  ('resident_verification_methods', '["location","document","neighbour","street_admin","in_person","landlord"]'::jsonb, true),
  ('street_membership_rules', '"One home street per account. Street changes are reviewed by a verification reviewer."'::jsonb, true),
  ('post_restrictions', '{"max_length": 3000, "links_allowed": true}'::jsonb, true),
  ('upload_limits', '{"bytes": 8388608, "formats": ["image/jpeg","image/png","image/webp","image/gif"]}'::jsonb, true),
  ('business_categories', '["shop","service","restaurant","pharmacy","school","market","public_place","event","atm","hospital","petrol","mama_put","church","mosque"]'::jsonb, true),
  ('map_contribution_rules', '"Public places, landmarks and street records only. A resident''s home coordinates are never published."'::jsonb, true),
  ('moderation_thresholds', '{"auto_hide_reports": 3}'::jsonb, true),
  ('notification_defaults', '{"push": true, "email": false}'::jsonb, true),
  ('maintenance_notice', '""'::jsonb, true)
on conflict (key) do nothing;

create or replace function public.admin_settings()
returns table (key text, value jsonb, is_public boolean, updated_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.admin_can('settings') then raise exception 'Not allowed'; end if;
  return query select s.key, s.value, s.is_public, s.updated_at
    from public.platform_settings s order by s.key;
end $$;
revoke all on function public.admin_settings() from public;
grant execute on function public.admin_settings() to authenticated;

create or replace function public.admin_save_setting(_key text, _value jsonb, _reason text default '')
returns void language plpgsql security definer set search_path = public as $$
declare _row public.platform_settings;
begin
  if not public.admin_can('settings') then raise exception 'Not allowed'; end if;
  if _key in ('moderation_thresholds','verification_requirements','resident_verification_methods','street_membership_rules')
     and not public.is_super_admin() then
    raise exception 'Only the Super Admin can change verification and moderation thresholds';
  end if;
  if jsonb_typeof(_value) is null then raise exception 'A value is required'; end if;
  select * into _row from public.platform_settings where key = _key for update;
  if _row.key is null then raise exception 'Unknown setting'; end if;
  update public.platform_settings set value = _value, updated_by = auth.uid(), updated_at = now() where key = _key;
  perform public.admin_audit_write('setting.updated', 'platform_setting', null,
    jsonb_build_object('key', _key, 'value', _row.value), jsonb_build_object('key', _key, 'value', _value), _reason);
end $$;
revoke all on function public.admin_save_setting(text,jsonb,text) from public;
grant execute on function public.admin_save_setting(text,jsonb,text) to authenticated;

create or replace function public.admin_audit_log(
  _q text default '', _limit integer default 50, _offset integer default 0
) returns table (
  id uuid, actor_id uuid, actor_name text, action text, entity text, entity_id uuid,
  before_state jsonb, after_state jsonb, reason text, created_at timestamptz, total_count bigint
) language plpgsql stable security definer set search_path = public as $$
declare _q2 text := btrim(coalesce(_q, ''));
begin
  if not public.admin_can('audit') then raise exception 'Not allowed'; end if;
  return query
    select a.id, a.actor_id, coalesce(p.display_name, p.username, 'System'), a.action, a.entity,
      a.entity_id, a.before_state, a.after_state, a.reason, a.created_at, count(*) over()
    from public.admin_audit a
    left join public.profiles p on p.id = a.actor_id
    where (_q2 = '' or a.action ilike '%' || _q2 || '%' or a.entity ilike '%' || _q2 || '%'
      or a.reason ilike '%' || _q2 || '%')
    order by a.created_at desc
    limit greatest(1, least(coalesce(_limit, 50), 100))
    offset greatest(0, coalesce(_offset, 0));
end $$;
revoke all on function public.admin_audit_log(text,integer,integer) from public;
grant execute on function public.admin_audit_log(text,integer,integer) to authenticated;

create or replace function public.admin_announcements()
returns table (
  id uuid, audience text, community_id uuid, community_name text, kind text, severity text,
  title text, body text, published boolean, retracted_at timestamptz, expires_at timestamptz,
  created_at timestamptz
) language plpgsql stable security definer set search_path = public as $$
begin
  if not public.admin_can('publish') then raise exception 'Not allowed'; end if;
  return query
    select a.id, a.audience, a.community_id, c.name, a.kind, a.severity, a.title, a.body,
      a.published, a.retracted_at, a.expires_at, a.created_at
    from public.platform_announcements a
    left join public.communities c on c.id = a.community_id
    order by a.created_at desc limit 100;
end $$;
revoke all on function public.admin_announcements() from public;
grant execute on function public.admin_announcements() to authenticated;

create or replace function public.admin_publish_announcement(
  _audience text, _community uuid, _kind text, _severity text, _title text, _body text,
  _expires timestamp with time zone default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare _id uuid;
begin
  if not public.admin_can('publish') then raise exception 'Not allowed'; end if;
  if _audience not in ('all','street') then raise exception 'Unknown audience'; end if;
  if _audience = 'street' and (_community is null or not public.admin_scope_ok(_community)) then
    raise exception 'Choose a street you administer';
  end if;
  if _kind not in ('notice','announcement','service','maintenance','safety','policy','verification') then
    raise exception 'Unknown announcement type';
  end if;
  if _severity not in ('info','warning','critical') then raise exception 'Unknown severity'; end if;
  insert into public.platform_announcements (author_id, audience, community_id, kind, severity, title, body, expires_at)
  values (auth.uid(), _audience, case when _audience = 'street' then _community else null end,
          _kind, _severity, btrim(_title), btrim(_body), _expires)
  returning id into _id;
  perform public.admin_audit_write('announcement.published', 'platform_announcement', _id, null,
    jsonb_build_object('audience', _audience, 'title', _title, 'kind', _kind), '');
  return _id;
end $$;
revoke all on function public.admin_publish_announcement(text,uuid,text,text,text,text,timestamptz) from public;
grant execute on function public.admin_publish_announcement(text,uuid,text,text,text,text,timestamptz) to authenticated;

create or replace function public.admin_retract_announcement(_id uuid, _reason text default '')
returns void language plpgsql security definer set search_path = public as $$
declare _row public.platform_announcements;
begin
  if not public.admin_can('publish') then raise exception 'Not allowed'; end if;
  select * into _row from public.platform_announcements where id = _id for update;
  if _row.id is null then raise exception 'Announcement not found'; end if;
  update public.platform_announcements set retracted_at = now(), published = false where id = _id;
  perform public.admin_audit_write('announcement.retracted', 'platform_announcement', _id,
    to_jsonb(_row), null, _reason);
end $$;
revoke all on function public.admin_retract_announcement(uuid,text) from public;
grant execute on function public.admin_retract_announcement(uuid,text) to authenticated;

/* ------------------------------------------------------------------ */
/* 13.15 Administrative roles                                         */
/* ------------------------------------------------------------------ */

create or replace function public.admin_roles_all()
returns table (
  id uuid, user_id uuid, user_name text, username text, role text,
  community_id uuid, community_name text, permissions text[],
  granted_at timestamptz, note text
) language plpgsql stable security definer set search_path = public as $$
begin
  if not public.admin_can('roles') then raise exception 'Not allowed'; end if;
  return query
    select r.id, r.user_id, coalesce(p.display_name, p.username, 'Neighbour'), p.username,
      r.role, r.community_id, c.name, r.permissions, r.granted_at, r.note
    from public.admin_roles r
    left join public.profiles p on p.id = r.user_id
    left join public.communities c on c.id = r.community_id
    where r.revoked_at is null
    order by r.role, r.granted_at desc;
end $$;
revoke all on function public.admin_roles_all() from public;
grant execute on function public.admin_roles_all() to authenticated;

create or replace function public.admin_grant_role(
  _user uuid, _role text, _community uuid default null,
  _permissions text[] default '{}', _note text default ''
) returns uuid language plpgsql security definer set search_path = public as $$
declare _id uuid; _allowed text[] := array['overview','users','content','streets','chat','publish','verification','businesses','map','reports','settings','audit'];
begin
  if not public.is_super_admin() then raise exception 'Only the Super Admin can grant administrative roles'; end if;
  if _role not in ('platform_admin','moderator','verification_reviewer','street_admin') then
    raise exception 'This role cannot be granted from the control centre';
  end if;
  if _role = 'street_admin' and _community is null then raise exception 'Choose the street for this administrator'; end if;
  if _role <> 'street_admin' and _community is not null then raise exception 'Only a street administrator is scoped to a street'; end if;
  if _role = 'platform_admin' and exists (
    select 1 from unnest(coalesce(_permissions, '{}'::text[])) p where p <> all(_allowed)
  ) then raise exception 'Unknown permission in the list'; end if;
  if not exists (select 1 from public.profiles where id = _user) then raise exception 'Account not found'; end if;
  if public.is_super_admin(_user) then raise exception 'The platform owner already holds the highest role'; end if;

  insert into public.admin_roles (user_id, role, community_id, permissions, granted_by, note)
  values (_user, _role, _community,
    case when _role = 'platform_admin' then coalesce(_permissions, '{}'::text[]) else '{}'::text[] end,
    auth.uid(), left(coalesce(_note, ''), 300))
  returning id into _id;

  perform public.admin_audit_write('role.granted', 'admin_role', _id, null,
    jsonb_build_object('user_id', _user, 'role', _role, 'community_id', _community), _note);
  insert into public.notifications (user_id, kind, title, body)
  values (_user, 'admin', 'You were given an administrative role',
    left('Role: ' || replace(_role, '_', ' ') || case when _community is not null then ' for one street' else '' end, 500));
  return _id;
end $$;
revoke all on function public.admin_grant_role(uuid,text,uuid,text[],text) from public;
grant execute on function public.admin_grant_role(uuid,text,uuid,text[],text) to authenticated;

create or replace function public.admin_revoke_role(_id uuid, _reason text)
returns void language plpgsql security definer set search_path = public as $$
declare _row public.admin_roles;
begin
  if not public.is_super_admin() then raise exception 'Only the Super Admin can revoke administrative roles'; end if;
  select * into _row from public.admin_roles where id = _id for update;
  if _row.id is null then raise exception 'Role not found'; end if;
  if _row.role = 'super_admin' then raise exception 'The platform owner is provisioned separately'; end if;
  if char_length(btrim(coalesce(_reason, ''))) < 5 then raise exception 'Give a reason'; end if;
  update public.admin_roles set revoked_at = now(), revoked_by = auth.uid() where id = _id;
  perform public.admin_audit_write('role.revoked', 'admin_role', _id, to_jsonb(_row), null, _reason);
  insert into public.notifications (user_id, kind, title, body)
  values (_row.user_id, 'admin', 'Your administrative role ended', left(btrim(_reason), 500));
end $$;
revoke all on function public.admin_revoke_role(uuid,text) from public;
grant execute on function public.admin_revoke_role(uuid,text) to authenticated;

/* ------------------------------------------------------------------ */
/* 13.16 Owner provisioning exception                                 */
/* ------------------------------------------------------------------ */

create or replace function public.provision_platform_owner(_user uuid, _note text default '')
returns void language plpgsql security definer set search_path = public as $$
declare _existing uuid;
begin
  if not exists (select 1 from public.profiles where id = _user) then
    raise exception 'Create the owner account first, then provision it here';
  end if;
  select user_id into _existing from public.platform_owner where singleton;
  if _existing is not null and _existing <> _user then
    raise exception 'A different account is already the platform owner';
  end if;

  perform set_config('my_street.owner_provision', 'on', true);
  insert into public.platform_owner (singleton, user_id, note) values (true, _user, left(coalesce(_note, ''), 300))
    on conflict (singleton) do nothing;
  insert into public.admin_roles (user_id, role, permissions, granted_by, note)
  values (_user, 'super_admin', '{}'::text[], null, 'Platform owner provisioning')
  on conflict do nothing;

  insert into public.admin_audit (actor_id, action, entity, entity_id, after_state, reason)
  values (null, 'owner.provisioned', 'profile', _user,
    jsonb_build_object('user_id', _user, 'exception', 'owner_identity'), left(coalesce(_note, ''), 500));
end $$;
revoke all on function public.provision_platform_owner(uuid,text) from public;
revoke all on function public.provision_platform_owner(uuid,text) from authenticated;
revoke all on function public.provision_platform_owner(uuid,text) from anon;
grant execute on function public.provision_platform_owner(uuid,text) to service_role;

/* The owner's resident membership without residency documents. Only the
   provisioned owner can call it, and every use is audited. */
create or replace function public.owner_set_residency(_community uuid, _note text default '')
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not exists (select 1 from public.platform_owner where user_id = auth.uid()) then
    raise exception 'This is reserved for the provisioned platform owner';
  end if;
  if not exists (select 1 from public.communities where id = _community and archived_at is null) then
    raise exception 'Street not found';
  end if;
  perform set_config('my_street.admin_override', 'on', true);
  update public.profiles set community_id = _community, address_verified = true where id = auth.uid();
  insert into public.memberships (user_id, community_id) values (auth.uid(), _community)
    on conflict do nothing;
  perform public.admin_audit_write('owner.residency_assigned', 'community', _community, null,
    jsonb_build_object('method', 'owner_exception'), _note);
end $$;
revoke all on function public.owner_set_residency(uuid,text) from public;
grant execute on function public.owner_set_residency(uuid,text) to authenticated;

create or replace function public.owner_required()
returns boolean language sql stable security definer set search_path = public as $$
  select not exists (select 1 from public.platform_owner);
$$;
revoke all on function public.owner_required() from public;
grant execute on function public.owner_required() to service_role;

/* ------------------------------------------------------------------ */
/* 13.17 Guards that now understand administrative overrides          */
/* ------------------------------------------------------------------ */

create or replace function public.guard_post_edit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_mod() and current_setting('my_street.admin_override', true) is distinct from 'on' then
    new.hidden := old.hidden;
    new.community_id := old.community_id;
    new.author_id := old.author_id;
    new.issue_reference := old.issue_reference;
    new.issue_status := old.issue_status;
    new.issue_type := old.issue_type;
    new.category := old.category;
  end if;
  if new.body is distinct from old.body or new.media_path is distinct from old.media_path then
    new.edited_at := now();
  end if;
  return new;
end $$;

create or replace function public.guard_notice_edit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_mod() and current_setting('my_street.admin_override', true) is distinct from 'on' then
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

create or replace function public.guard_profile_flags() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_mod() and current_setting('my_street.admin_override', true) is distinct from 'on' then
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

create or replace function public.guard_business_flags() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_mod() and current_setting('my_street.admin_override', true) is distinct from 'on' then
    new.verification_status := old.verification_status;
    new.verified_at := old.verified_at;
    new.owner_id := old.owner_id;
    if old.verification_status <> 'verified' then
      new.is_listed := false;
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;

/* Auto-hide now follows the platform threshold instead of a hardcoded three. */
create or replace function public.auto_hide_reported() returns trigger
language plpgsql security definer set search_path = public as $$
declare _threshold integer := 3;
begin
  select coalesce((value->>'auto_hide_reports')::integer, 3) into _threshold
    from public.platform_settings where key = 'moderation_thresholds';
  _threshold := greatest(1, least(coalesce(_threshold, 3), 20));
  if (select count(*) from public.reports where post_id = new.post_id) >= _threshold then
    perform set_config('my_street.admin_override', 'on', true);
    update public.posts set hidden = true where id = new.post_id;
    perform set_config('my_street.admin_override', 'off', true);
  end if;
  return new;
end $$;

/* Archived streets and hidden comments leave public reads. */
drop policy if exists "read communities" on public.communities;
create policy "read communities" on public.communities
  for select to authenticated using (archived_at is null or public.admin_can('streets'));

drop policy if exists "read comments" on public.comments;
create policy "read comments" on public.comments
  for select to authenticated using (
    (not hidden or author_id = auth.uid() or public.admin_can('content'))
    and exists (select 1 from public.posts p where p.id = post_id)
  );

drop policy if exists "members read community places" on public.community_places;
create policy "members read community places" on public.community_places
  for select to authenticated using (
    (archived_at is null and review_status <> 'rejected' and (public.is_member(community_id) or public.is_mod()))
    or public.admin_can('map')
  );
drop policy if exists "followers read places" on public.community_places;
create policy "followers read places" on public.community_places
  for select to authenticated using (
    archived_at is null and review_status <> 'rejected' and exists (
      select 1 from public.community_follows f
      where f.user_id = auth.uid() and f.community_id = community_places.community_id
    )
  );

/* A suspended group keeps its history readable but accepts no new messages. */
create or replace function public.can_send_message(_conversation uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.conversations c
    join public.conversation_members mine on mine.conversation_id = c.id and mine.user_id = auth.uid()
    where c.id = _conversation and c.suspended_at is null and mine.status = 'active' and (
      (c.kind = 'community' and public.is_member(c.community_id))
      or (c.kind = 'direct' and not exists (
        select 1 from public.conversation_members other
        join public.user_blocks b on (b.blocker_id = auth.uid() and b.blocked_id = other.user_id) or (b.blocker_id = other.user_id and b.blocked_id = auth.uid())
        where other.conversation_id = c.id and other.user_id <> auth.uid()
      ))
    )
  );
$$;

/* Comments cannot be added to a locked post. */
create or replace function public.guard_locked_comments() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.posts where id = new.post_id and comments_locked)
     and current_setting('my_street.admin_override', true) is distinct from 'on' then
    raise exception 'Comments are closed on this post';
  end if;
  return new;
end $$;
drop trigger if exists comments_locked on public.comments;
create trigger comments_locked before insert on public.comments
  for each row execute function public.guard_locked_comments();
