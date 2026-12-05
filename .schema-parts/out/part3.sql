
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
