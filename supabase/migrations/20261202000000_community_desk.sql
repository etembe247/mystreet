-- MY STREET — community desk: structured posts, problem references, notices,
-- polls and the opportunity board.
--
-- Run AFTER 20261201000000_my_street_backend.sql on an existing database.
-- Fresh projects use supabase/install_full_backend.sql, which already contains
-- this file. Everything here is additive: no existing row is rewritten.

begin;

/* ------------------------------------------------------------------ */
/* 1. Structured posts: intent, availability, price                   */
/* ------------------------------------------------------------------ */
alter table public.posts
  add column post_type text,
  add column status text not null default 'open',
  add column price numeric(12,2),
  add column issue_reference text,
  add column issue_status text not null default 'submitted';

alter table public.posts
  add constraint posts_post_type_valid check (
    post_type is null or post_type in ('buy','sell','service','have','need_help','can_help','announce','discuss')
  ),
  add constraint posts_status_valid check (
    status in ('open','available','sold','fulfilled','resolved','closed')
  ),
  add constraint posts_price_valid check (
    price is null or (price >= 0 and price <= 1000000000)
  ),
  add constraint posts_issue_status_valid check (
    issue_status in ('submitted','acknowledged','in_progress','resolved')
  );

create unique index posts_issue_reference_key
  on public.posts (issue_reference) where issue_reference is not null;
create index posts_community_issue
  on public.posts (community_id, issue_status) where issue_type is not null;

-- A reference number is issued by the database, never by the browser, so two
-- reports cannot claim the same reference and a client cannot invent one.
create sequence if not exists public.community_issue_reference_seq;

create or replace function public.issue_reference_for(_category text, _issue_type text)
returns text language plpgsql security definer set search_path = public as $$
begin
  if _issue_type is null and _category not in ('road','flood','water','electricity') then
    return null;
  end if;
  return 'MS-' || to_char(now(), 'YYMM') || '-' ||
    lpad(nextval('public.community_issue_reference_seq')::text, 5, '0');
end $$;

create or replace function public.set_issue_reference() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.issue_reference := public.issue_reference_for(new.category, new.issue_type);
  if new.issue_reference is null then
    new.issue_status := 'submitted';
  end if;
  return new;
end $$;

create trigger posts_issue_reference
  before insert on public.posts
  for each row execute function public.set_issue_reference();

-- The author keeps control of their own words, price and availability, but a
-- report reference and its resolution state belong to moderation.
create or replace function public.guard_post_edit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_mod() then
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

/* ------------------------------------------------------------------ */
/* 2. Community notices and alerts                                    */
/* ------------------------------------------------------------------ */
create table public.community_notices (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete cascade,
  author_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  kind text not null default 'notice' check (kind in ('notice','alert')),
  severity text not null default 'info' check (severity in ('info','warning','critical')),
  title text not null check (char_length(btrim(title)) between 3 and 120),
  body text not null check (char_length(btrim(body)) between 3 and 2000),
  official boolean not null default false,
  expires_at timestamptz,
  retracted_at timestamptz,
  created_at timestamptz not null default now()
);
create index community_notices_live on public.community_notices (community_id, created_at desc);
grant select, insert, update, delete on public.community_notices to authenticated;
grant all on public.community_notices to service_role;
alter table public.community_notices enable row level security;

create policy "members and followers read notices" on public.community_notices
  for select to authenticated using (
    public.is_member(community_id)
    or public.is_mod()
    or exists (
      select 1 from public.community_follows f
      where f.user_id = auth.uid() and f.community_id = community_notices.community_id
    )
  );
create policy "moderators publish notices" on public.community_notices
  for insert to authenticated with check (public.is_mod() and author_id = auth.uid());
create policy "moderators update notices" on public.community_notices
  for update to authenticated using (public.is_mod()) with check (public.is_mod());
create policy "moderators delete notices" on public.community_notices
  for delete to authenticated using (public.is_mod());

/* ------------------------------------------------------------------ */
/* 3. Community voice: polls                                          */
/* ------------------------------------------------------------------ */
create table public.community_polls (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete cascade,
  author_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  question text not null check (char_length(btrim(question)) between 5 and 200),
  resident_only boolean not null default true,
  closes_at timestamptz,
  created_at timestamptz not null default now()
);
create index community_polls_community on public.community_polls (community_id, created_at desc);
grant select, insert, delete on public.community_polls to authenticated;
grant all on public.community_polls to service_role;
alter table public.community_polls enable row level security;

create policy "members read polls" on public.community_polls
  for select to authenticated using (public.is_member(community_id) or public.is_mod());
create policy "members start polls" on public.community_polls
  for insert to authenticated with check (author_id = auth.uid() and public.is_member(community_id));
create policy "authors and moderators delete polls" on public.community_polls
  for delete to authenticated using (author_id = auth.uid() or public.is_mod());

create table public.poll_options (
  id uuid primary key default gen_random_uuid(),
  poll_id uuid not null references public.community_polls(id) on delete cascade,
  label text not null check (char_length(btrim(label)) between 1 and 80),
  position integer not null default 0
);
grant select on public.poll_options to authenticated;
grant all on public.poll_options to service_role;
alter table public.poll_options enable row level security;
create policy "members read poll options" on public.poll_options
  for select to authenticated using (
    exists (
      select 1 from public.community_polls p
      where p.id = poll_options.poll_id and (public.is_member(p.community_id) or public.is_mod())
    )
  );

create table public.poll_votes (
  poll_id uuid not null references public.community_polls(id) on delete cascade,
  option_id uuid not null references public.poll_options(id) on delete cascade,
  user_id uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  primary key (poll_id, user_id)
);
grant select, insert, delete on public.poll_votes to authenticated;
grant all on public.poll_votes to service_role;
alter table public.poll_votes enable row level security;

create policy "members read votes" on public.poll_votes
  for select to authenticated using (
    exists (
      select 1 from public.community_polls p
      where p.id = poll_votes.poll_id and (public.is_member(p.community_id) or public.is_mod())
    )
  );
create policy "members vote once" on public.poll_votes
  for insert to authenticated with check (
    user_id = auth.uid()
    and exists (
      select 1 from public.poll_options o
      join public.community_polls p on p.id = o.poll_id
      where o.id = option_id
        and o.poll_id = poll_votes.poll_id
        and public.is_member(p.community_id)
        and (p.closes_at is null or p.closes_at > now())
    )
  );
create policy "voters withdraw their vote" on public.poll_votes
  for delete to authenticated using (
    user_id = auth.uid()
    and exists (
      select 1 from public.community_polls p
      where p.id = poll_votes.poll_id and (p.closes_at is null or p.closes_at > now())
    )
  );

-- A poll and its options are written together, so a poll can never exist with
-- fewer than two choices.
create or replace function public.create_poll(
  _community uuid,
  _question text,
  _options text[],
  _resident_only boolean default true,
  _closes_at timestamptz default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare _poll uuid; _label text; _position integer := 0;
begin
  if not public.is_member(_community) then
    raise exception 'Join this community before starting a poll.';
  end if;
  if char_length(btrim(coalesce(_question, ''))) < 5 then
    raise exception 'Ask a question of at least five characters.';
  end if;
  if coalesce(array_length(_options, 1), 0) < 2 or coalesce(array_length(_options, 1), 0) > 6 then
    raise exception 'A poll needs between two and six options.';
  end if;
  if _closes_at is not null and _closes_at <= now() then
    raise exception 'The closing time must be in the future.';
  end if;

  insert into public.community_polls (community_id, question, resident_only, closes_at)
  values (_community, btrim(_question), coalesce(_resident_only, true), _closes_at)
  returning id into _poll;

  foreach _label in array _options loop
    if char_length(btrim(coalesce(_label, ''))) > 0 then
      insert into public.poll_options (poll_id, label, position)
      values (_poll, left(btrim(_label), 80), _position);
      _position := _position + 1;
    end if;
  end loop;

  if _position < 2 then
    raise exception 'A poll needs at least two non-empty options.';
  end if;
  return _poll;
end $$;
revoke all on function public.create_poll(uuid, text, text[], boolean, timestamptz) from public;
grant execute on function public.create_poll(uuid, text, text[], boolean, timestamptz) to authenticated;

/* ------------------------------------------------------------------ */
/* 4. Opportunity board                                               */
/* ------------------------------------------------------------------ */
create table public.opportunity_posts (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete cascade,
  author_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  category text not null check (category in ('job','apprenticeship','scholarship','skill','service','volunteer','request')),
  title text not null check (char_length(btrim(title)) between 3 and 120),
  body text not null check (char_length(btrim(body)) between 5 and 2000),
  location_label text not null default '' check (char_length(location_label) <= 160),
  contact_note text not null default '' check (char_length(contact_note) <= 200),
  status text not null default 'open' check (status in ('open','closed')),
  closes_at timestamptz,
  created_at timestamptz not null default now()
);
create index opportunity_posts_community on public.opportunity_posts (community_id, created_at desc);
grant select, insert, update, delete on public.opportunity_posts to authenticated;
grant all on public.opportunity_posts to service_role;
alter table public.opportunity_posts enable row level security;

create policy "members and followers read opportunities" on public.opportunity_posts
  for select to authenticated using (
    public.is_member(community_id)
    or public.is_mod()
    or exists (
      select 1 from public.community_follows f
      where f.user_id = auth.uid() and f.community_id = opportunity_posts.community_id
    )
  );
create policy "members add opportunities" on public.opportunity_posts
  for insert to authenticated with check (author_id = auth.uid() and public.is_member(community_id));
create policy "authors edit opportunities" on public.opportunity_posts
  for update to authenticated
  using (author_id = auth.uid() or public.is_mod())
  with check (author_id = auth.uid() or public.is_mod());
create policy "authors and moderators delete opportunities" on public.opportunity_posts
  for delete to authenticated using (author_id = auth.uid() or public.is_mod());

commit;
