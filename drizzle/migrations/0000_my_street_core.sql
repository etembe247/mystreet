create type public.app_role as enum ('admin','moderator','user');
create table public.user_roles (id uuid primary key default gen_random_uuid(), user_id uuid references auth.users(id) on delete cascade not null, role app_role not null, unique(user_id, role));
grant select on public.user_roles to authenticated; grant all on public.user_roles to service_role;
alter table public.user_roles enable row level security;
create policy "own roles" on public.user_roles for select to authenticated using (user_id = auth.uid());
create or replace function public.has_role(_user_id uuid, _role app_role) returns boolean language sql stable security definer set search_path = public as $$ select exists (select 1 from public.user_roles where user_id=_user_id and role=_role) $$;

create table public.communities (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 80),
  kind text not null default 'street' check (kind in ('street','neighbourhood','village','estate','layout','area','landmark')),
  area text not null default '' check (char_length(area) <= 120),
  status text not null default 'requested' check (status in ('requested','verified')),
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now()
);
grant select, insert on public.communities to authenticated; grant all on public.communities to service_role;
alter table public.communities enable row level security;
create policy "read communities" on public.communities for select to authenticated using (true);
create policy "request community" on public.communities for insert to authenticated with check (created_by = auth.uid() and status = 'requested');
create policy "mods update communities" on public.communities for update to authenticated using (public.has_role(auth.uid(),'moderator') or public.has_role(auth.uid(),'admin'));
grant update on public.communities to authenticated;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default '' check (char_length(display_name) <= 40),
  community_id uuid references public.communities(id) on delete set null,
  created_at timestamptz not null default now()
);
grant select, insert, update on public.profiles to authenticated; grant all on public.profiles to service_role;
alter table public.profiles enable row level security;
create policy "read profiles" on public.profiles for select to authenticated using (true);
create policy "insert own profile" on public.profiles for insert to authenticated with check (id = auth.uid());
create policy "update own profile" on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

create or replace function public.handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, display_name) values (new.id, left(coalesce(new.raw_user_meta_data->>'display_name', new.raw_user_meta_data->>'full_name', split_part(new.email,'@',1), ''), 40)) on conflict do nothing;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

create table public.memberships (
  user_id uuid not null default auth.uid(),
  community_id uuid not null references public.communities(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, community_id)
);
grant select, insert, delete on public.memberships to authenticated; grant all on public.memberships to service_role;
alter table public.memberships enable row level security;
create policy "read own memberships" on public.memberships for select to authenticated using (user_id = auth.uid());
create policy "join" on public.memberships for insert to authenticated with check (user_id = auth.uid());
create policy "leave" on public.memberships for delete to authenticated using (user_id = auth.uid());

create or replace function public.is_member(_community uuid) returns boolean language sql stable security definer set search_path = public as $$ select exists (select 1 from public.memberships where user_id = auth.uid() and community_id = _community) $$;
create or replace function public.is_mod() returns boolean language sql stable security definer set search_path = public as $$ select public.has_role(auth.uid(),'moderator') or public.has_role(auth.uid(),'admin') $$;

create table public.posts (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete cascade,
  author_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  category text not null default 'community' check (category in ('community','news','buy_sell','services','help','events','business','electricity','water','traffic','flood','road')),
  body text not null check (char_length(body) between 1 and 3000),
  hidden boolean not null default false,
  created_at timestamptz not null default now()
);
create index posts_community_created on public.posts (community_id, created_at desc);
grant select, insert, delete, update on public.posts to authenticated; grant all on public.posts to service_role;
alter table public.posts enable row level security;
create policy "members read posts" on public.posts for select to authenticated using ((public.is_member(community_id) and (not hidden or author_id = auth.uid())) or public.is_mod());
create policy "members post" on public.posts for insert to authenticated with check (author_id = auth.uid() and public.is_member(community_id) and hidden = false);
create policy "delete own post" on public.posts for delete to authenticated using (author_id = auth.uid() or public.is_mod());
create policy "mods moderate" on public.posts for update to authenticated using (public.is_mod());

create table public.comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts(id) on delete cascade,
  parent_id uuid references public.comments(id) on delete cascade,
  author_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index comments_post on public.comments (post_id, created_at);
grant select, insert, delete on public.comments to authenticated; grant all on public.comments to service_role;
alter table public.comments enable row level security;
create policy "read comments" on public.comments for select to authenticated using (exists (select 1 from public.posts p where p.id = post_id));
create policy "add comment" on public.comments for insert to authenticated with check (author_id = auth.uid() and exists (select 1 from public.posts p where p.id = post_id and public.is_member(p.community_id)));
create policy "delete own comment" on public.comments for delete to authenticated using (author_id = auth.uid() or public.is_mod());

create table public.reactions (post_id uuid not null references public.posts(id) on delete cascade, user_id uuid not null default auth.uid(), created_at timestamptz not null default now(), primary key (post_id, user_id));
grant select, insert, delete on public.reactions to authenticated; grant all on public.reactions to service_role;
alter table public.reactions enable row level security;
create policy "read reactions" on public.reactions for select to authenticated using (exists (select 1 from public.posts p where p.id = post_id));
create policy "react" on public.reactions for insert to authenticated with check (user_id = auth.uid() and exists (select 1 from public.posts p where p.id = post_id));
create policy "unreact" on public.reactions for delete to authenticated using (user_id = auth.uid());

create table public.saves (post_id uuid not null references public.posts(id) on delete cascade, user_id uuid not null default auth.uid(), created_at timestamptz not null default now(), primary key (post_id, user_id));
grant select, insert, delete on public.saves to authenticated; grant all on public.saves to service_role;
alter table public.saves enable row level security;
create policy "own saves" on public.saves for select to authenticated using (user_id = auth.uid());
create policy "save" on public.saves for insert to authenticated with check (user_id = auth.uid());
create policy "unsave" on public.saves for delete to authenticated using (user_id = auth.uid());

create table public.reports (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts(id) on delete cascade,
  reporter_id uuid not null default auth.uid(),
  reason text not null check (char_length(reason) between 1 and 300),
  created_at timestamptz not null default now(),
  unique (post_id, reporter_id)
);
grant select, insert on public.reports to authenticated; grant all on public.reports to service_role;
alter table public.reports enable row level security;
create policy "file report" on public.reports for insert to authenticated with check (reporter_id = auth.uid() and exists (select 1 from public.posts p where p.id = post_id));
create policy "mods read reports" on public.reports for select to authenticated using (public.is_mod() or reporter_id = auth.uid());

create or replace function public.auto_hide_reported() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from public.reports where post_id = new.post_id) >= 3 then
    update public.posts set hidden = true where id = new.post_id;
  end if;
  return new;
end $$;
create trigger reports_auto_hide after insert on public.reports for each row execute function public.auto_hide_reported();