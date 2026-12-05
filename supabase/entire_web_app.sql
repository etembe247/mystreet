-- ============================================================
-- MY STREET — entire web app schema (standalone, idempotent)
-- Run this whole file once in the Supabase SQL editor.
-- It is safe to run again on a partially installed database.
-- ============================================================

do $type_guard$
begin
  if not exists (
    select 1
    from pg_type t
    join pg_namespace n on n.oid = t.typnamespace
    where n.nspname = 'public' and t.typname = 'app_role'
  ) then
    create type public.app_role as enum ('admin','moderator','user');
  end if;
end $type_guard$;
create table if not exists public.user_roles (id uuid primary key default gen_random_uuid(), user_id uuid references auth.users(id) on delete cascade not null, role app_role not null, unique(user_id, role));
grant select on public.user_roles to authenticated; grant all on public.user_roles to service_role;
alter table public.user_roles enable row level security;
drop policy if exists "own roles" on public.user_roles;
create policy "own roles" on public.user_roles for select to authenticated using (user_id = auth.uid());
create or replace function public.has_role(_user_id uuid, _role app_role) returns boolean language sql stable security definer set search_path = public as $$ select exists (select 1 from public.user_roles where user_id=_user_id and role=_role) $$;

create table if not exists public.communities (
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
drop policy if exists "read communities" on public.communities;
alter table public.communities add column if not exists kind text not null default 'street';
create policy "read communities" on public.communities for select to authenticated using (true);
drop policy if exists "request community" on public.communities;
create policy "request community" on public.communities for insert to authenticated with check (created_by = auth.uid() and status = 'requested');
drop policy if exists "mods update communities" on public.communities;
create policy "mods update communities" on public.communities for update to authenticated using (public.has_role(auth.uid(),'moderator') or public.has_role(auth.uid(),'admin'));
grant update on public.communities to authenticated;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default '' check (char_length(display_name) <= 40),
  community_id uuid references public.communities(id) on delete set null,
  created_at timestamptz not null default now()
);
grant select, insert, update on public.profiles to authenticated; grant all on public.profiles to service_role;
alter table public.profiles enable row level security;
drop policy if exists "read profiles" on public.profiles;
create policy "read profiles" on public.profiles for select to authenticated using (true);
drop policy if exists "insert own profile" on public.profiles;
create policy "insert own profile" on public.profiles for insert to authenticated with check (id = auth.uid());
drop policy if exists "update own profile" on public.profiles;
create policy "update own profile" on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

create or replace function public.handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, display_name) values (new.id, left(coalesce(new.raw_user_meta_data->>'display_name', new.raw_user_meta_data->>'full_name', split_part(new.email,'@',1), ''), 40)) on conflict do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

create table if not exists public.memberships (
  user_id uuid not null default auth.uid(),
  community_id uuid not null references public.communities(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, community_id)
);
grant select, insert, delete on public.memberships to authenticated; grant all on public.memberships to service_role;
alter table public.memberships enable row level security;
drop policy if exists "read own memberships" on public.memberships;
create policy "read own memberships" on public.memberships for select to authenticated using (user_id = auth.uid());
drop policy if exists "join" on public.memberships;
create policy "join" on public.memberships for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "leave" on public.memberships;
create policy "leave" on public.memberships for delete to authenticated using (user_id = auth.uid());

create or replace function public.is_member(_community uuid) returns boolean language sql stable security definer set search_path = public as $$ select exists (select 1 from public.memberships where user_id = auth.uid() and community_id = _community) $$;
create or replace function public.is_mod() returns boolean language sql stable security definer set search_path = public as $$ select public.has_role(auth.uid(),'moderator') or public.has_role(auth.uid(),'admin') $$;

create table if not exists public.posts (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete cascade,
  author_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  category text not null default 'community' check (category in ('community','news','buy_sell','services','help','events','business','electricity','water','traffic','flood','road')),
  body text not null check (char_length(body) between 1 and 3000),
  hidden boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists posts_community_created on public.posts (community_id, created_at desc);
grant select, insert, delete, update on public.posts to authenticated; grant all on public.posts to service_role;
alter table public.posts enable row level security;
drop policy if exists "members read posts" on public.posts;
create policy "members read posts" on public.posts for select to authenticated using ((public.is_member(community_id) and (not hidden or author_id = auth.uid())) or public.is_mod());
drop policy if exists "members post" on public.posts;
create policy "members post" on public.posts for insert to authenticated with check (author_id = auth.uid() and public.is_member(community_id) and hidden = false);
drop policy if exists "delete own post" on public.posts;
create policy "delete own post" on public.posts for delete to authenticated using (author_id = auth.uid() or public.is_mod());
drop policy if exists "mods moderate" on public.posts;
create policy "mods moderate" on public.posts for update to authenticated using (public.is_mod());

create table if not exists public.comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts(id) on delete cascade,
  parent_id uuid references public.comments(id) on delete cascade,
  author_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index if not exists comments_post on public.comments (post_id, created_at);
grant select, insert, delete on public.comments to authenticated; grant all on public.comments to service_role;
alter table public.comments enable row level security;
drop policy if exists "read comments" on public.comments;
create policy "read comments" on public.comments for select to authenticated using (exists (select 1 from public.posts p where p.id = post_id));
drop policy if exists "add comment" on public.comments;
create policy "add comment" on public.comments for insert to authenticated with check (author_id = auth.uid() and exists (select 1 from public.posts p where p.id = post_id and public.is_member(p.community_id)));
drop policy if exists "delete own comment" on public.comments;
create policy "delete own comment" on public.comments for delete to authenticated using (author_id = auth.uid() or public.is_mod());

create table if not exists public.reactions (post_id uuid not null references public.posts(id) on delete cascade, user_id uuid not null default auth.uid(), created_at timestamptz not null default now(), primary key (post_id, user_id));
grant select, insert, delete on public.reactions to authenticated; grant all on public.reactions to service_role;
alter table public.reactions enable row level security;
drop policy if exists "read reactions" on public.reactions;
create policy "read reactions" on public.reactions for select to authenticated using (exists (select 1 from public.posts p where p.id = post_id));
drop policy if exists "react" on public.reactions;
create policy "react" on public.reactions for insert to authenticated with check (user_id = auth.uid() and exists (select 1 from public.posts p where p.id = post_id));
drop policy if exists "unreact" on public.reactions;
create policy "unreact" on public.reactions for delete to authenticated using (user_id = auth.uid());

create table if not exists public.saves (post_id uuid not null references public.posts(id) on delete cascade, user_id uuid not null default auth.uid(), created_at timestamptz not null default now(), primary key (post_id, user_id));
grant select, insert, delete on public.saves to authenticated; grant all on public.saves to service_role;
alter table public.saves enable row level security;
drop policy if exists "own saves" on public.saves;
create policy "own saves" on public.saves for select to authenticated using (user_id = auth.uid());
drop policy if exists "save" on public.saves;
create policy "save" on public.saves for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "unsave" on public.saves;
create policy "unsave" on public.saves for delete to authenticated using (user_id = auth.uid());

create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts(id) on delete cascade,
  reporter_id uuid not null default auth.uid(),
  reason text not null check (char_length(reason) between 1 and 300),
  created_at timestamptz not null default now(),
  unique (post_id, reporter_id)
);
grant select, insert on public.reports to authenticated; grant all on public.reports to service_role;
alter table public.reports enable row level security;
drop policy if exists "file report" on public.reports;
create policy "file report" on public.reports for insert to authenticated with check (reporter_id = auth.uid() and exists (select 1 from public.posts p where p.id = post_id));
drop policy if exists "mods read reports" on public.reports;
create policy "mods read reports" on public.reports for select to authenticated using (public.is_mod() or reporter_id = auth.uid());

create or replace function public.auto_hide_reported() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from public.reports where post_id = new.post_id) >= 3 then
    update public.posts set hidden = true where id = new.post_id;
  end if;
  return new;
end $$;
drop trigger if exists reports_auto_hide on public.reports;
create trigger reports_auto_hide after insert on public.reports for each row execute function public.auto_hide_reported();

ALTER TABLE public.posts
  add column if not exists latitude double precision,
  add column if not exists longitude double precision,
  add column if not exists location_label text;

ALTER TABLE public.posts DROP CONSTRAINT IF EXISTS posts_map_coordinates_complete;
ALTER TABLE public.posts ADD CONSTRAINT posts_map_coordinates_complete CHECK (
  (latitude IS NULL AND longitude IS NULL)
  OR (latitude IS NOT NULL AND longitude IS NOT NULL AND location_label IS NOT NULL AND btrim(location_label) <> '')
);
ALTER TABLE public.posts DROP CONSTRAINT IF EXISTS posts_latitude_valid;
ALTER TABLE public.posts ADD CONSTRAINT posts_latitude_valid CHECK (latitude IS NULL OR latitude BETWEEN -90 AND 90);
ALTER TABLE public.posts DROP CONSTRAINT IF EXISTS posts_longitude_valid;
ALTER TABLE public.posts ADD CONSTRAINT posts_longitude_valid CHECK (longitude IS NULL OR longitude BETWEEN -180 AND 180);

create table if not exists public.community_places (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id uuid NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  created_by uuid NOT NULL DEFAULT auth.uid(),
  name text NOT NULL,
  category text NOT NULL,
  description text NOT NULL DEFAULT '',
  location_label text NOT NULL,
  latitude double precision NOT NULL,
  longitude double precision NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT community_places_name_length CHECK (char_length(btrim(name)) BETWEEN 2 AND 100),
  CONSTRAINT community_places_category_valid CHECK (category IN ('business','shop','service','restaurant','pharmacy','school','market','public_place','event')),
  CONSTRAINT community_places_description_length CHECK (char_length(description) <= 1000),
  CONSTRAINT community_places_label_length CHECK (char_length(btrim(location_label)) BETWEEN 2 AND 160),
  CONSTRAINT community_places_latitude_valid CHECK (latitude BETWEEN -90 AND 90),
  CONSTRAINT community_places_longitude_valid CHECK (longitude BETWEEN -180 AND 180)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.community_places TO authenticated;
GRANT ALL ON public.community_places TO service_role;
ALTER TABLE public.community_places ENABLE ROW LEVEL SECURITY;
drop policy if exists "members read community places" on public.community_places;
CREATE POLICY "members read community places" ON public.community_places FOR SELECT TO authenticated USING (public.is_member(community_id) OR public.is_mod());
drop policy if exists "members add community places" on public.community_places;
CREATE POLICY "members add community places" ON public.community_places FOR INSERT TO authenticated WITH CHECK (created_by = auth.uid() AND public.is_member(community_id));
drop policy if exists "creators update community places" on public.community_places;
CREATE POLICY "creators update community places" ON public.community_places FOR UPDATE TO authenticated USING (created_by = auth.uid() OR public.is_mod()) WITH CHECK (created_by = auth.uid() OR public.is_mod());
drop policy if exists "creators delete community places" on public.community_places;
CREATE POLICY "creators delete community places" ON public.community_places FOR DELETE TO authenticated USING (created_by = auth.uid() OR public.is_mod());

create table if not exists public.conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id uuid REFERENCES public.communities(id) ON DELETE CASCADE,
  kind text NOT NULL,
  title text NOT NULL DEFAULT '',
  category text NOT NULL DEFAULT 'general',
  created_by uuid NOT NULL DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT conversations_kind_valid CHECK (kind IN ('community','direct')),
  CONSTRAINT conversations_category_valid CHECK (category IN ('general','community','help','business','events')),
  CONSTRAINT conversations_title_length CHECK (char_length(title) <= 100),
  CONSTRAINT conversations_shape_valid CHECK ((kind = 'community' AND community_id IS NOT NULL AND char_length(btrim(title)) >= 2) OR (kind = 'direct' AND community_id IS NULL))
);
GRANT SELECT ON public.conversations TO authenticated;
GRANT ALL ON public.conversations TO service_role;

create table if not exists public.conversation_members (
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL DEFAULT auth.uid(),
  joined_at timestamptz NOT NULL DEFAULT now(),
  last_read_at timestamptz,
  PRIMARY KEY (conversation_id, user_id)
);
GRANT SELECT, UPDATE (last_read_at) ON public.conversation_members TO authenticated;
GRANT ALL ON public.conversation_members TO service_role;

CREATE OR REPLACE FUNCTION public.is_conversation_member(_conversation uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.conversation_members WHERE conversation_id = _conversation AND user_id = auth.uid());
$$;
REVOKE ALL ON FUNCTION public.is_conversation_member(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_conversation_member(uuid) TO authenticated;

ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
drop policy if exists "members read conversations" on public.conversations;
CREATE POLICY "members read conversations" ON public.conversations FOR SELECT TO authenticated USING (public.is_conversation_member(id) OR public.is_mod());
ALTER TABLE public.conversation_members ENABLE ROW LEVEL SECURITY;
drop policy if exists "members read conversation membership" on public.conversation_members;
CREATE POLICY "members read conversation membership" ON public.conversation_members FOR SELECT TO authenticated USING (public.is_conversation_member(conversation_id) OR public.is_mod());
drop policy if exists "members update own read state" on public.conversation_members;
CREATE POLICY "members update own read state" ON public.conversation_members FOR UPDATE TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

CREATE OR REPLACE FUNCTION public.create_community_conversation(_name text, _category text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _id uuid; _community uuid;
BEGIN
  SELECT community_id INTO _community FROM public.profiles WHERE id = auth.uid();
  IF _community IS NULL OR NOT public.is_member(_community) THEN RAISE EXCEPTION 'Join this community first'; END IF;
  IF char_length(btrim(_name)) < 2 OR char_length(_name) > 100 THEN RAISE EXCEPTION 'Group name must be 2 to 100 characters'; END IF;
  IF _category NOT IN ('general','community','help','business','events') THEN RAISE EXCEPTION 'Invalid group category'; END IF;
  INSERT INTO public.conversations (community_id, kind, title, category) VALUES (_community, 'community', btrim(_name), _category) RETURNING id INTO _id;
  INSERT INTO public.conversation_members (conversation_id, user_id) VALUES (_id, auth.uid());
  RETURN _id;
END;
$$;
REVOKE ALL ON FUNCTION public.create_community_conversation(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_community_conversation(text,text) TO authenticated;

drop function if exists public.join_community_conversation(uuid);
CREATE OR REPLACE FUNCTION public.join_community_conversation(_conversation uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _community uuid;
BEGIN
  SELECT community_id INTO _community FROM public.conversations WHERE id = _conversation AND kind = 'community';
  IF _community IS NULL OR NOT public.is_member(_community) THEN RAISE EXCEPTION 'This group is not available to you'; END IF;
  INSERT INTO public.conversation_members (conversation_id, user_id) VALUES (_conversation, auth.uid()) ON CONFLICT DO NOTHING;
END;
$$;
REVOKE ALL ON FUNCTION public.join_community_conversation(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.join_community_conversation(uuid) TO authenticated;

create table if not exists public.user_blocks (
  blocker_id uuid NOT NULL DEFAULT auth.uid(),
  blocked_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_id, blocked_id),
  CONSTRAINT user_blocks_not_self CHECK (blocker_id <> blocked_id)
);
GRANT SELECT, INSERT, DELETE ON public.user_blocks TO authenticated;
GRANT ALL ON public.user_blocks TO service_role;
ALTER TABLE public.user_blocks ENABLE ROW LEVEL SECURITY;
drop policy if exists "read own blocks" on public.user_blocks;
CREATE POLICY "read own blocks" ON public.user_blocks FOR SELECT TO authenticated USING (blocker_id = auth.uid());
drop policy if exists "block another user" on public.user_blocks;
CREATE POLICY "block another user" ON public.user_blocks FOR INSERT TO authenticated WITH CHECK (blocker_id = auth.uid());
drop policy if exists "remove own block" on public.user_blocks;
CREATE POLICY "remove own block" ON public.user_blocks FOR DELETE TO authenticated USING (blocker_id = auth.uid());

CREATE OR REPLACE FUNCTION public.create_direct_conversation(_other uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _id uuid;
BEGIN
  IF _other = auth.uid() THEN RAISE EXCEPTION 'Choose another neighbour'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.memberships mine JOIN public.memberships theirs ON theirs.community_id = mine.community_id
    WHERE mine.user_id = auth.uid() AND theirs.user_id = _other
  ) THEN RAISE EXCEPTION 'Personal messages require a shared community'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.user_blocks WHERE (blocker_id = auth.uid() AND blocked_id = _other) OR (blocker_id = _other AND blocked_id = auth.uid())
  ) THEN RAISE EXCEPTION 'Personal messages are unavailable between these accounts'; END IF;
  SELECT c.id INTO _id FROM public.conversations c
    JOIN public.conversation_members mine ON mine.conversation_id = c.id AND mine.user_id = auth.uid()
    JOIN public.conversation_members theirs ON theirs.conversation_id = c.id AND theirs.user_id = _other
    WHERE c.kind = 'direct' LIMIT 1;
  IF _id IS NOT NULL THEN RETURN _id; END IF;
  INSERT INTO public.conversations (kind, title) VALUES ('direct', '') RETURNING id INTO _id;
  INSERT INTO public.conversation_members (conversation_id, user_id) VALUES (_id, auth.uid()), (_id, _other);
  RETURN _id;
END;
$$;
REVOKE ALL ON FUNCTION public.create_direct_conversation(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_direct_conversation(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.can_send_message(_conversation uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.conversations c
    JOIN public.conversation_members mine ON mine.conversation_id = c.id AND mine.user_id = auth.uid()
    WHERE c.id = _conversation AND (
      (c.kind = 'community' AND public.is_member(c.community_id))
      OR (c.kind = 'direct' AND NOT EXISTS (
        SELECT 1 FROM public.conversation_members other
        JOIN public.user_blocks b ON (b.blocker_id = auth.uid() AND b.blocked_id = other.user_id) OR (b.blocker_id = other.user_id AND b.blocked_id = auth.uid())
        WHERE other.conversation_id = c.id AND other.user_id <> auth.uid()
      ))
    )
  );
$$;
REVOKE ALL ON FUNCTION public.can_send_message(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_send_message(uuid) TO authenticated;

create table if not exists public.messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  sender_id uuid NOT NULL DEFAULT auth.uid(),
  body text NOT NULL DEFAULT '',
  reply_to uuid REFERENCES public.messages(id) ON DELETE SET NULL,
  attachment_path text,
  attachment_kind text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT messages_body_length CHECK (char_length(body) <= 4000),
  CONSTRAINT messages_content_present CHECK (char_length(btrim(body)) > 0 OR attachment_path IS NOT NULL),
  CONSTRAINT messages_attachment_valid CHECK ((attachment_path IS NULL AND attachment_kind IS NULL) OR (attachment_path IS NOT NULL AND attachment_kind IN ('image','voice')))
);
GRANT SELECT, INSERT, DELETE ON public.messages TO authenticated;
GRANT ALL ON public.messages TO service_role;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
drop policy if exists "members read messages" on public.messages;
CREATE POLICY "members read messages" ON public.messages FOR SELECT TO authenticated USING (public.is_conversation_member(conversation_id) OR public.is_mod());
drop policy if exists "members send messages" on public.messages;
CREATE POLICY "members send messages" ON public.messages FOR INSERT TO authenticated WITH CHECK (sender_id = auth.uid() AND public.can_send_message(conversation_id));
drop policy if exists "senders delete messages" on public.messages;
CREATE POLICY "senders delete messages" ON public.messages FOR DELETE TO authenticated USING (sender_id = auth.uid() OR public.is_mod());

create table if not exists public.message_reactions (
  message_id uuid NOT NULL REFERENCES public.messages(id) ON DELETE CASCADE,
  user_id uuid NOT NULL DEFAULT auth.uid(),
  reaction text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, user_id, reaction),
  CONSTRAINT message_reactions_valid CHECK (reaction IN ('👍','❤️','😂','😮','🙏'))
);
GRANT SELECT, INSERT, DELETE ON public.message_reactions TO authenticated;
GRANT ALL ON public.message_reactions TO service_role;
ALTER TABLE public.message_reactions ENABLE ROW LEVEL SECURITY;
drop policy if exists "members read message reactions" on public.message_reactions;
CREATE POLICY "members read message reactions" ON public.message_reactions FOR SELECT TO authenticated USING (EXISTS (SELECT 1 FROM public.messages m WHERE m.id = message_id));
drop policy if exists "members react to messages" on public.message_reactions;
CREATE POLICY "members react to messages" ON public.message_reactions FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid() AND EXISTS (SELECT 1 FROM public.messages m WHERE m.id = message_id));
drop policy if exists "remove own message reactions" on public.message_reactions;
CREATE POLICY "remove own message reactions" ON public.message_reactions FOR DELETE TO authenticated USING (user_id = auth.uid());

create table if not exists public.message_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id uuid NOT NULL REFERENCES public.messages(id) ON DELETE CASCADE,
  reporter_id uuid NOT NULL DEFAULT auth.uid(),
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (message_id, reporter_id),
  CONSTRAINT message_reports_reason_length CHECK (char_length(btrim(reason)) BETWEEN 2 AND 500)
);
GRANT SELECT, INSERT ON public.message_reports TO authenticated;
GRANT ALL ON public.message_reports TO service_role;
ALTER TABLE public.message_reports ENABLE ROW LEVEL SECURITY;
drop policy if exists "read own message reports" on public.message_reports;
CREATE POLICY "read own message reports" ON public.message_reports FOR SELECT TO authenticated USING (reporter_id = auth.uid() OR public.is_mod());
drop policy if exists "members report messages" on public.message_reports;
CREATE POLICY "members report messages" ON public.message_reports FOR INSERT TO authenticated WITH CHECK (reporter_id = auth.uid() AND EXISTS (SELECT 1 FROM public.messages m WHERE m.id = message_id));

drop policy if exists "members read chat media" on storage.objects;
CREATE POLICY "members read chat media" ON storage.objects FOR SELECT TO authenticated USING (bucket_id = 'chat-media' AND public.is_conversation_member(((storage.foldername(name))[1])::uuid));
drop policy if exists "members upload chat media" on storage.objects;
CREATE POLICY "members upload chat media" ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = 'chat-media' AND public.can_send_message(((storage.foldername(name))[1])::uuid));
drop policy if exists "senders delete chat media" on storage.objects;
CREATE POLICY "senders delete chat media" ON storage.objects FOR DELETE TO authenticated USING (bucket_id = 'chat-media' AND owner_id = auth.uid()::text);

-- Supabase creates the supabase_realtime publication; a plain Postgres does not.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'messages'
    ) then
      alter publication supabase_realtime add table public.messages;
    end if;
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'message_reactions'
    ) then
      alter publication supabase_realtime add table public.message_reactions;
    end if;
  end if;
end $$;

alter table public.conversations add column if not exists kind text not null default 'community';
drop policy if exists "members read conversations" ON public.conversations;
drop policy if exists "members read conversations" on public.conversations;
CREATE POLICY "members read conversations" ON public.conversations FOR SELECT TO authenticated USING (
  public.is_conversation_member(id)
  OR (kind = 'community' AND public.is_member(community_id))
  OR public.is_mod()
);

drop function if exists public.search_neighbours(text);
CREATE OR REPLACE FUNCTION public.search_neighbours(_query text)
RETURNS TABLE (id uuid, display_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p.id, p.display_name
  FROM public.memberships mine
  JOIN public.memberships theirs ON theirs.community_id = mine.community_id
  JOIN public.profiles p ON p.id = theirs.user_id
  WHERE mine.user_id = auth.uid()
    AND theirs.user_id <> auth.uid()
    AND char_length(btrim(_query)) >= 2
    AND p.display_name ILIKE '%' || btrim(_query) || '%'
    AND NOT EXISTS (
      SELECT 1 FROM public.user_blocks b
      WHERE (b.blocker_id = auth.uid() AND b.blocked_id = p.id) OR (b.blocker_id = p.id AND b.blocked_id = auth.uid())
    )
  GROUP BY p.id, p.display_name
  ORDER BY p.display_name
  LIMIT 20;
$$;
REVOKE ALL ON FUNCTION public.search_neighbours(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.search_neighbours(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.validate_message_reply()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.reply_to IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.messages WHERE id = NEW.reply_to AND conversation_id = NEW.conversation_id
  ) THEN
    RAISE EXCEPTION 'Reply must belong to the same conversation';
  END IF;
  RETURN NEW;
END;
$$;
drop trigger if exists messages_validate_reply on public.messages;
CREATE TRIGGER messages_validate_reply BEFORE INSERT ON public.messages FOR EACH ROW EXECUTE FUNCTION public.validate_message_reply();

ALTER TABLE public.community_places
  add column if not exists photo_path text,
  add column if not exists hours text NOT NULL DEFAULT '',
  add column if not exists phone text NOT NULL DEFAULT '';
ALTER TABLE public.community_places drop constraint if exists community_places_category_valid;
alter table public.community_places drop constraint if exists community_places_category_valid;
ALTER TABLE public.community_places ADD CONSTRAINT community_places_category_valid CHECK (category IN ('business','shop','service','restaurant','pharmacy','school','market','public_place','event','atm','hospital','petrol','mama_put','church','mosque'));
alter table public.community_places drop constraint if exists community_places_hours_length;
ALTER TABLE public.community_places ADD CONSTRAINT community_places_hours_length CHECK (char_length(hours) <= 160);
alter table public.community_places drop constraint if exists community_places_phone_length;
ALTER TABLE public.community_places ADD CONSTRAINT community_places_phone_length CHECK (char_length(phone) <= 30);

ALTER TABLE public.posts add column if not exists issue_type text;
alter table public.posts drop constraint if exists posts_issue_type_valid;
ALTER TABLE public.posts ADD CONSTRAINT posts_issue_type_valid CHECK (issue_type IS NULL OR issue_type IN ('free','slow','heavy','blocked','checkpoint','accident','flood','road_blocked'));

drop policy if exists "members read place photos" on storage.objects;
CREATE POLICY "members read place photos" ON storage.objects FOR SELECT TO authenticated USING (bucket_id = 'place-photos' AND public.is_member(((storage.foldername(name))[1])::uuid));
drop policy if exists "members upload place photos" on storage.objects;
CREATE POLICY "members upload place photos" ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = 'place-photos' AND public.is_member(((storage.foldername(name))[1])::uuid));
drop policy if exists "owners delete place photos" on storage.objects;
CREATE POLICY "owners delete place photos" ON storage.objects FOR DELETE TO authenticated USING (bucket_id = 'place-photos' AND owner_id = auth.uid()::text);

CREATE OR REPLACE FUNCTION public.report_map_issue(_issue_type text, _body text, _latitude double precision, _longitude double precision, _location_label text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _community uuid; _post uuid; _conversation uuid; _category text; _title text;
BEGIN
  SELECT community_id INTO _community FROM public.profiles WHERE id = auth.uid();
  IF _community IS NULL OR NOT public.is_member(_community) THEN RAISE EXCEPTION 'Join a community first'; END IF;
  IF _issue_type NOT IN ('free','slow','heavy','blocked','checkpoint','accident','flood','road_blocked') THEN RAISE EXCEPTION 'Invalid issue type'; END IF;
  IF _latitude NOT BETWEEN -90 AND 90 OR _longitude NOT BETWEEN -180 AND 180 THEN RAISE EXCEPTION 'Invalid location'; END IF;
  IF char_length(btrim(_body)) < 2 OR char_length(_body) > 1000 THEN RAISE EXCEPTION 'Description must be 2 to 1000 characters'; END IF;
  IF char_length(btrim(_location_label)) < 2 OR char_length(_location_label) > 160 THEN RAISE EXCEPTION 'Invalid public location label'; END IF;
  _category := CASE WHEN _issue_type = 'flood' THEN 'flood' WHEN _issue_type IN ('blocked','road_blocked') THEN 'road' ELSE 'traffic' END;
  _title := CASE _issue_type WHEN 'free' THEN 'Traffic free' WHEN 'slow' THEN 'Slow traffic' WHEN 'heavy' THEN 'Heavy traffic' WHEN 'blocked' THEN 'Road blocked' WHEN 'checkpoint' THEN 'Checkpoint' WHEN 'accident' THEN 'Accident' WHEN 'flood' THEN 'Flood' ELSE 'Road blocked' END;
  INSERT INTO public.posts (community_id, author_id, category, body, latitude, longitude, location_label, issue_type)
    VALUES (_community, auth.uid(), _category, _title || ': ' || btrim(_body), _latitude, _longitude, btrim(_location_label), _issue_type) RETURNING id INTO _post;
  SELECT id INTO _conversation FROM public.conversations WHERE community_id = _community AND kind = 'community' AND title = 'Community alerts' LIMIT 1;
  IF _conversation IS NULL THEN
    INSERT INTO public.conversations (community_id, kind, title, category) VALUES (_community, 'community', 'Community alerts', 'community') RETURNING id INTO _conversation;
  END IF;
  INSERT INTO public.conversation_members (conversation_id, user_id) SELECT _conversation, user_id FROM public.memberships WHERE community_id = _community ON CONFLICT DO NOTHING;
  INSERT INTO public.messages (conversation_id, sender_id, body) VALUES (_conversation, auth.uid(), _title || ': ' || btrim(_body) || ' — approximate area: ' || btrim(_location_label));
  RETURN _post;
END;
$$;
REVOKE ALL ON FUNCTION public.report_map_issue(text,text,double precision,double precision,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.report_map_issue(text,text,double precision,double precision,text) TO authenticated;

-- MY STREET — completes the feature set on top of 0000-0003.
-- Every table is protected by row level security. Private business records
-- (stock, invoices, receipts, reports) are never readable by other accounts.
-- Public catalogue and shared document access go through SECURITY DEFINER
-- functions that return only the fields the owner chose to publish.

/* ------------------------------------------------------------------ */
/* 1. Profiles: usernames, privacy, verification state                 */
/* ------------------------------------------------------------------ */
alter table public.profiles
  add column if not exists username text,
  add column if not exists avatar_path text,
  add column if not exists bio text not null default '',
  add column if not exists phone text,
  add column if not exists phone_verified boolean not null default false,
  add column if not exists address_verified boolean not null default false,
  add column if not exists identity_verified boolean not null default false,
  add column if not exists nearby_opt_in boolean not null default false,
  add column if not exists allow_dm boolean not null default true,
  add column if not exists phone_public boolean not null default false,
  add column if not exists birth_year integer,
  add column if not exists username_changed_at timestamptz;

update public.profiles
  set username = 'user_' || substr(replace(id::text, '-', ''), 1, 10)
  where username is null;

alter table public.profiles alter column username set not null;
alter table public.profiles drop constraint if exists profiles_username_format;
alter table public.profiles add constraint profiles_username_format check (username ~ '^[a-z0-9_]{3,20}$');
alter table public.profiles drop constraint if exists profiles_bio_length;
alter table public.profiles add constraint profiles_bio_length check (char_length(bio) <= 280);
alter table public.profiles drop constraint if exists profiles_birth_year_valid;
alter table public.profiles add constraint profiles_birth_year_valid check (birth_year is null or birth_year between 1900 and extract(year from now())::integer);
create unique index if not exists profiles_username_key on public.profiles (username);

-- 'unverified' instead of a guessed age: unknown age is treated as a minor.
create or replace function public.is_adult(_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select birth_year is not null and birth_year <= extract(year from now())::integer - 18
                   from public.profiles where id = _user), false);
$$;
revoke all on function public.is_adult(uuid) from public;
grant execute on function public.is_adult(uuid) to authenticated;

create or replace function public.username_available(_username text)
returns boolean language sql stable security definer set search_path = public as $$
  select btrim(_username) ~ '^[a-z0-9_]{3,20}$'
     and not exists (select 1 from public.profiles where username = btrim(_username));
$$;
revoke all on function public.username_available(text) from public;
grant execute on function public.username_available(text) to authenticated;

create or replace function public.claim_username(_username text)
returns text language plpgsql security definer set search_path = public as $$
declare _clean text := lower(btrim(_username));
begin
  if _clean !~ '^[a-z0-9_]{3,20}$' then
    raise exception 'Username must be 3-20 letters, numbers or underscores';
  end if;
  if exists (select 1 from public.profiles where username = _clean and id <> auth.uid()) then
    raise exception 'That username is already taken';
  end if;
  if exists (select 1 from public.profiles where id = auth.uid() and username_changed_at > now() - interval '30 days') then
    raise exception 'You can change your username once every 30 days';
  end if;
  update public.profiles set username = _clean, username_changed_at = now() where id = auth.uid();
  return _clean;
end $$;
revoke all on function public.claim_username(text) from public;
grant execute on function public.claim_username(text) to authenticated;

create or replace function public.handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, display_name, username)
  values (
    new.id,
    left(coalesce(new.raw_user_meta_data->>'display_name', new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1), ''), 40),
    'user_' || substr(replace(new.id::text, '-', ''), 1, 10)
  )
  on conflict do nothing;
  return new;
end $$;

/* ------------------------------------------------------------------ */
/* 2. Community follows (read the streets you care about)              */
/* ------------------------------------------------------------------ */
create table if not exists public.community_follows (
  user_id uuid not null default auth.uid(),
  community_id uuid not null references public.communities(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, community_id)
);
grant select, insert, delete on public.community_follows to authenticated;
grant all on public.community_follows to service_role;
alter table public.community_follows enable row level security;
drop policy if exists "own follows" on public.community_follows;
create policy "own follows" on public.community_follows for select to authenticated using (user_id = auth.uid());
drop policy if exists "follow a community" on public.community_follows;
create policy "follow a community" on public.community_follows for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "unfollow a community" on public.community_follows;
create policy "unfollow a community" on public.community_follows for delete to authenticated using (user_id = auth.uid());

drop policy if exists "followers read posts" on public.posts;
create policy "followers read posts" on public.posts for select to authenticated using (
  not hidden and exists (
    select 1 from public.community_follows f
    where f.user_id = auth.uid() and f.community_id = posts.community_id
  )
);

drop policy if exists "followers read places" on public.community_places;
create policy "followers read places" on public.community_places for select to authenticated using (
  exists (
    select 1 from public.community_follows f
    where f.user_id = auth.uid() and f.community_id = community_places.community_id
  )
);

/* ------------------------------------------------------------------ */
/* 3. Posts: images, edits                                             */
/* ------------------------------------------------------------------ */
alter table public.posts
  add column if not exists media_path text,
  add column if not exists edited_at timestamptz;

drop policy if exists "authors edit own posts" on public.posts;
create policy "authors edit own posts" on public.posts for update to authenticated
  using (author_id = auth.uid()) with check (author_id = auth.uid());

create or replace function public.guard_post_edit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_mod() then
    new.hidden := old.hidden;
    new.community_id := old.community_id;
    new.author_id := old.author_id;
  end if;
  if new.body is distinct from old.body or new.media_path is distinct from old.media_path then
    new.edited_at := now();
  end if;
  return new;
end $$;
drop trigger if exists posts_guard_edit on public.posts;
create trigger posts_guard_edit before update on public.posts
  for each row execute function public.guard_post_edit();

insert into storage.buckets (id, name, public) values ('post-media', 'post-media', false)
  on conflict (id) do nothing;
drop policy if exists "members read post media" on storage.objects;
create policy "members read post media" on storage.objects for select to authenticated
  using (bucket_id = 'post-media' and public.is_member(((storage.foldername(name))[1])::uuid));
drop policy if exists "members upload post media" on storage.objects;
create policy "members upload post media" on storage.objects for insert to authenticated
  with check (bucket_id = 'post-media' and public.is_member(((storage.foldername(name))[1])::uuid));
drop policy if exists "authors delete post media" on storage.objects;
create policy "authors delete post media" on storage.objects for delete to authenticated
  using (bucket_id = 'post-media' and owner_id = auth.uid()::text);

/* ------------------------------------------------------------------ */
/* 4. Businesses and the business toolkit                              */
/* ------------------------------------------------------------------ */
create table if not exists public.businesses (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  name text not null,
  category text not null default 'business',
  description text not null default '',
  phone text not null default '',
  email text not null default '',
  address_label text not null default '',
  latitude double precision,
  longitude double precision,
  hours text not null default '',
  logo_path text,
  cover_path text,
  currency text not null default 'NGN',
  is_listed boolean not null default false,
  catalogue_published boolean not null default false,
  verification_status text not null default 'unverified',
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint businesses_name_length check (char_length(btrim(name)) between 2 and 100),
  constraint businesses_description_length check (char_length(description) <= 2000),
  constraint businesses_category_valid check (category in ('business','shop','service','restaurant','pharmacy','school','market','public_place','event','atm','hospital','petrol','mama_put','church','mosque')),
  constraint businesses_verification_valid check (verification_status in ('unverified','pending','verified','rejected')),
  constraint businesses_coordinates_valid check (
    (latitude is null and longitude is null)
    or (latitude is not null and longitude is not null and latitude between -90 and 90 and longitude between -180 and 180)
  ),
  constraint businesses_phone_length check (char_length(phone) <= 30),
  constraint businesses_hours_length check (char_length(hours) <= 160)
);
create index if not exists businesses_owner on public.businesses (owner_id);
create index if not exists businesses_listed on public.businesses (is_listed) where is_listed;
grant select, insert, update, delete on public.businesses to authenticated;
grant all on public.businesses to service_role;
alter table public.businesses enable row level security;

create or replace function public.is_business_owner(_business uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.businesses where id = _business and owner_id = auth.uid());
$$;
revoke all on function public.is_business_owner(uuid) from public;
grant execute on function public.is_business_owner(uuid) to authenticated;

drop policy if exists "owners read their business" on public.businesses;
create policy "owners read their business" on public.businesses for select to authenticated
  using (owner_id = auth.uid() or public.is_mod());
drop policy if exists "published businesses are public" on public.businesses;
create policy "published businesses are public" on public.businesses for select to authenticated
  using (is_listed and verification_status = 'verified');
drop policy if exists "owners create their business" on public.businesses;
create policy "owners create their business" on public.businesses for insert to authenticated
  with check (owner_id = auth.uid() and verification_status in ('unverified','pending'));
drop policy if exists "owners update their business" on public.businesses;
create policy "owners update their business" on public.businesses for update to authenticated
  using (owner_id = auth.uid() or public.is_mod())
  with check (owner_id = auth.uid() or public.is_mod());
drop policy if exists "owners delete their business" on public.businesses;
create policy "owners delete their business" on public.businesses for delete to authenticated
  using (owner_id = auth.uid());

create or replace function public.guard_business_flags() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_mod() then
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
drop trigger if exists businesses_guard_flags on public.businesses;
create trigger businesses_guard_flags before update on public.businesses
  for each row execute function public.guard_business_flags();

create table if not exists public.business_products (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  name text not null,
  sku text not null default '',
  barcode text not null default '',
  category text not null default '',
  description text not null default '',
  price numeric(12,2) not null default 0,
  cost_price numeric(12,2),
  discount numeric(12,2) not null default 0,
  stock integer not null default 0,
  low_stock_threshold integer not null default 0,
  variants text not null default '',
  image_path text,
  published boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint business_products_name_length check (char_length(btrim(name)) between 1 and 120),
  constraint business_products_amounts check (price >= 0 and (cost_price is null or cost_price >= 0) and discount >= 0),
  constraint business_products_stock check (stock >= 0 and low_stock_threshold >= 0),
  constraint business_products_description_length check (char_length(description) <= 2000)
);
create index if not exists business_products_business on public.business_products (business_id, name);
create index if not exists business_products_barcode on public.business_products (business_id, barcode);
grant select, insert, update, delete on public.business_products to authenticated;
grant all on public.business_products to service_role;
alter table public.business_products enable row level security;
drop policy if exists "owners manage products" on public.business_products;
create policy "owners manage products" on public.business_products for select to authenticated using (public.is_business_owner(business_id) or public.is_mod());
drop policy if exists "owners add products" on public.business_products;
create policy "owners add products" on public.business_products for insert to authenticated with check (public.is_business_owner(business_id));
drop policy if exists "owners edit products" on public.business_products;
create policy "owners edit products" on public.business_products for update to authenticated using (public.is_business_owner(business_id)) with check (public.is_business_owner(business_id));
drop policy if exists "owners remove products" on public.business_products;
create policy "owners remove products" on public.business_products for delete to authenticated using (public.is_business_owner(business_id));

create table if not exists public.inventory_movements (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  product_id uuid not null references public.business_products(id) on delete cascade,
  delta integer not null,
  reason text not null default 'adjustment',
  note text not null default '',
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  constraint inventory_movements_reason_valid check (reason in ('received','sold','adjustment','return','initial')),
  constraint inventory_movements_delta_nonzero check (delta <> 0)
);
create index if not exists inventory_movements_product on public.inventory_movements (product_id, created_at desc);
grant select, insert on public.inventory_movements to authenticated;
grant all on public.inventory_movements to service_role;
alter table public.inventory_movements enable row level security;
drop policy if exists "owners read stock history" on public.inventory_movements;
create policy "owners read stock history" on public.inventory_movements for select to authenticated using (public.is_business_owner(business_id) or public.is_mod());
drop policy if exists "owners record stock" on public.inventory_movements;
create policy "owners record stock" on public.inventory_movements for insert to authenticated with check (public.is_business_owner(business_id) and created_by = auth.uid());

create or replace function public.adjust_stock(_product uuid, _delta integer, _reason text, _note text default '')
returns integer language plpgsql security definer set search_path = public as $$
declare _business uuid; _stock integer;
begin
  select business_id into _business from public.business_products where id = _product;
  if _business is null or not public.is_business_owner(_business) then
    raise exception 'You do not manage this product';
  end if;
  -- 'initial' is what the product editor sends for opening stock.
  if _reason not in ('received','sold','adjustment','return','initial') then
    raise exception 'Invalid stock reason';
  end if;
  if _delta = 0 then
    raise exception 'Enter a quantity';
  end if;
  update public.business_products
    set stock = greatest(0, stock + _delta), updated_at = now()
    where id = _product
    returning stock into _stock;
  insert into public.inventory_movements (business_id, product_id, delta, reason, note)
    values (_business, _product, _delta, _reason, left(coalesce(_note, ''), 200));
  return _stock;
end $$;
revoke all on function public.adjust_stock(uuid, integer, text, text) from public;
grant execute on function public.adjust_stock(uuid, integer, text, text) to authenticated;

create table if not exists public.sales (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  receipt_number text not null,
  subtotal numeric(12,2) not null default 0,
  discount numeric(12,2) not null default 0,
  tax numeric(12,2) not null default 0,
  total numeric(12,2) not null default 0,
  paid numeric(12,2) not null default 0,
  change_due numeric(12,2) not null default 0,
  payment_method text not null default 'cash',
  customer_name text not null default '',
  customer_phone text not null default '',
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  constraint sales_amounts check (subtotal >= 0 and discount >= 0 and tax >= 0 and total >= 0 and paid >= 0 and change_due >= 0),
  constraint sales_payment_method_valid check (payment_method in ('cash','transfer','card','pos','other')),
  unique (business_id, receipt_number)
);
create index if not exists sales_business_created on public.sales (business_id, created_at desc);
grant select, insert, delete on public.sales to authenticated;
grant all on public.sales to service_role;
alter table public.sales enable row level security;
drop policy if exists "owners read sales" on public.sales;
create policy "owners read sales" on public.sales for select to authenticated using (public.is_business_owner(business_id));
drop policy if exists "owners record sales" on public.sales;
create policy "owners record sales" on public.sales for insert to authenticated with check (public.is_business_owner(business_id) and created_by = auth.uid());
drop policy if exists "owners delete sales" on public.sales;
create policy "owners delete sales" on public.sales for delete to authenticated using (public.is_business_owner(business_id));

create table if not exists public.sale_items (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references public.sales(id) on delete cascade,
  product_id uuid references public.business_products(id) on delete set null,
  name text not null,
  quantity integer not null,
  unit_price numeric(12,2) not null,
  line_total numeric(12,2) not null,
  constraint sale_items_quantity check (quantity > 0),
  constraint sale_items_amounts check (unit_price >= 0 and line_total >= 0)
);
create index if not exists sale_items_sale on public.sale_items (sale_id);
grant select, insert, delete on public.sale_items to authenticated;
grant all on public.sale_items to service_role;
alter table public.sale_items enable row level security;
drop policy if exists "owners read sale items" on public.sale_items;
create policy "owners read sale items" on public.sale_items for select to authenticated
  using (exists (select 1 from public.sales s where s.id = sale_id and public.is_business_owner(s.business_id)));
drop policy if exists "owners add sale items" on public.sale_items;
create policy "owners add sale items" on public.sale_items for insert to authenticated
  with check (exists (select 1 from public.sales s where s.id = sale_id and public.is_business_owner(s.business_id)));
drop policy if exists "owners remove sale items" on public.sale_items;
create policy "owners remove sale items" on public.sale_items for delete to authenticated
  using (exists (select 1 from public.sales s where s.id = sale_id and public.is_business_owner(s.business_id)));

create table if not exists public.invoices (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  number text not null,
  customer_name text not null default '',
  customer_phone text not null default '',
  customer_note text not null default '',
  subtotal numeric(12,2) not null default 0,
  discount numeric(12,2) not null default 0,
  tax_rate numeric(5,2) not null default 0,
  tax_amount numeric(12,2) not null default 0,
  total numeric(12,2) not null default 0,
  status text not null default 'draft',
  note text not null default '',
  due_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint invoices_status_valid check (status in ('draft','sent','paid','void')),
  constraint invoices_amounts check (subtotal >= 0 and discount >= 0 and tax_amount >= 0 and total >= 0 and tax_rate >= 0 and tax_rate <= 100),
  unique (business_id, number)
);
create index if not exists invoices_business_created on public.invoices (business_id, created_at desc);
grant select, insert, update, delete on public.invoices to authenticated;
grant all on public.invoices to service_role;
alter table public.invoices enable row level security;
drop policy if exists "owners read invoices" on public.invoices;
create policy "owners read invoices" on public.invoices for select to authenticated using (public.is_business_owner(business_id));
drop policy if exists "owners create invoices" on public.invoices;
create policy "owners create invoices" on public.invoices for insert to authenticated with check (public.is_business_owner(business_id));
drop policy if exists "owners update invoices" on public.invoices;
create policy "owners update invoices" on public.invoices for update to authenticated using (public.is_business_owner(business_id)) with check (public.is_business_owner(business_id));
drop policy if exists "owners delete invoices" on public.invoices;
create policy "owners delete invoices" on public.invoices for delete to authenticated using (public.is_business_owner(business_id));

create table if not exists public.invoice_items (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  product_id uuid references public.business_products(id) on delete set null,
  description text not null,
  quantity numeric(12,2) not null default 1,
  unit_price numeric(12,2) not null default 0,
  line_total numeric(12,2) not null default 0,
  constraint invoice_items_quantity check (quantity > 0),
  constraint invoice_items_amounts check (unit_price >= 0 and line_total >= 0)
);
create index if not exists invoice_items_invoice on public.invoice_items (invoice_id);
grant select, insert, update, delete on public.invoice_items to authenticated;
grant all on public.invoice_items to service_role;
alter table public.invoice_items enable row level security;
drop policy if exists "owners read invoice items" on public.invoice_items;
create policy "owners read invoice items" on public.invoice_items for select to authenticated
  using (exists (select 1 from public.invoices i where i.id = invoice_id and public.is_business_owner(i.business_id)));
drop policy if exists "owners write invoice items" on public.invoice_items;
create policy "owners write invoice items" on public.invoice_items for insert to authenticated
  with check (exists (select 1 from public.invoices i where i.id = invoice_id and public.is_business_owner(i.business_id)));
drop policy if exists "owners update invoice items" on public.invoice_items;
create policy "owners update invoice items" on public.invoice_items for update to authenticated
  using (exists (select 1 from public.invoices i where i.id = invoice_id and public.is_business_owner(i.business_id)))
  with check (exists (select 1 from public.invoices i where i.id = invoice_id and public.is_business_owner(i.business_id)));
drop policy if exists "owners delete invoice items" on public.invoice_items;
create policy "owners delete invoice items" on public.invoice_items for delete to authenticated
  using (exists (select 1 from public.invoices i where i.id = invoice_id and public.is_business_owner(i.business_id)));

create table if not exists public.share_links (
  token uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  kind text not null,
  ref_id uuid not null,
  created_by uuid not null default auth.uid(),
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  constraint share_links_kind_valid check (kind in ('invoice','receipt'))
);
grant select, insert, update, delete on public.share_links to authenticated;
grant all on public.share_links to service_role;
alter table public.share_links enable row level security;
drop policy if exists "owners manage share links" on public.share_links;
alter table public.share_links add column if not exists kind text not null default 'invoice';
create policy "owners manage share links" on public.share_links for select to authenticated using (public.is_business_owner(business_id));
drop policy if exists "owners create share links" on public.share_links;
create policy "owners create share links" on public.share_links for insert to authenticated with check (public.is_business_owner(business_id));
drop policy if exists "owners revoke share links" on public.share_links;
create policy "owners revoke share links" on public.share_links for update to authenticated using (public.is_business_owner(business_id)) with check (public.is_business_owner(business_id));
drop policy if exists "owners delete share links" on public.share_links;
create policy "owners delete share links" on public.share_links for delete to authenticated using (public.is_business_owner(business_id));

insert into storage.buckets (id, name, public) values ('business-media', 'business-media', false)
  on conflict (id) do nothing;
drop policy if exists "public reads listed business media" on storage.objects;
create policy "public reads listed business media" on storage.objects for select to authenticated
  using (
    bucket_id = 'business-media' and exists (
      select 1 from public.businesses b
      where b.id::text = (storage.foldername(name))[1] and b.is_listed and b.verification_status = 'verified'
    )
  );
drop policy if exists "owners read business media" on storage.objects;
create policy "owners read business media" on storage.objects for select to authenticated
  using (bucket_id = 'business-media' and public.is_business_owner(((storage.foldername(name))[1])::uuid));
drop policy if exists "owners upload business media" on storage.objects;
create policy "owners upload business media" on storage.objects for insert to authenticated
  with check (bucket_id = 'business-media' and public.is_business_owner(((storage.foldername(name))[1])::uuid));
drop policy if exists "owners delete business media" on storage.objects;
create policy "owners delete business media" on storage.objects for delete to authenticated
  using (bucket_id = 'business-media' and public.is_business_owner(((storage.foldername(name))[1])::uuid));

/* Public catalogue: published products only, never stock or cost prices. */
create or replace function public.public_catalogue(_business uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare _result jsonb;
begin
  select jsonb_build_object(
    'business', jsonb_build_object(
      'id', b.id, 'name', b.name, 'category', b.category, 'description', b.description,
      'phone', b.phone, 'email', b.email, 'address_label', b.address_label,
      'hours', b.hours, 'logo_path', b.logo_path, 'currency', b.currency,
      'verification_status', b.verification_status
    ),
    'products', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.name, 'category', p.category, 'description', p.description,
        'price', p.price, 'discount', p.discount, 'image_path', p.image_path,
        'sku', p.sku, 'variants', p.variants
      ) order by p.name)
      from public.business_products p
      where p.business_id = b.id and p.published
    ), '[]'::jsonb)
  ) into _result
  from public.businesses b
  where b.id = _business and b.catalogue_published;
  return _result;
end $$;
revoke all on function public.public_catalogue(uuid) from public;
grant execute on function public.public_catalogue(uuid) to anon, authenticated;

/* Shared invoices and receipts: reachable only with the owner's token. */
create or replace function public.shared_document(_token uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare _link public.share_links; _business public.businesses; _body jsonb;
begin
  select * into _link from public.share_links where token = _token and revoked_at is null;
  -- share_links is keyed by token; it has no id column.
  if _link.token is null then return null; end if;
  select * into _business from public.businesses where id = _link.business_id;
  if _link.kind = 'invoice' then
    select jsonb_build_object(
      'kind', 'invoice',
      'business', jsonb_build_object('name', _business.name, 'phone', _business.phone, 'address_label', _business.address_label, 'currency', _business.currency),
      'document', to_jsonb(i),
      'items', coalesce((select jsonb_agg(to_jsonb(it) order by it.description) from public.invoice_items it where it.invoice_id = i.id), '[]'::jsonb)
    ) into _body
    from public.invoices i where i.id = _link.ref_id;
  else
    select jsonb_build_object(
      'kind', 'receipt',
      'business', jsonb_build_object('name', _business.name, 'phone', _business.phone, 'address_label', _business.address_label, 'currency', _business.currency),
      'document', to_jsonb(s),
      'items', coalesce((select jsonb_agg(to_jsonb(si) order by si.name) from public.sale_items si where si.sale_id = s.id), '[]'::jsonb)
    ) into _body
    from public.sales s where s.id = _link.ref_id;
  end if;
  return _body;
end $$;
revoke all on function public.shared_document(uuid) from public;
grant execute on function public.shared_document(uuid) to anon, authenticated;

/* ------------------------------------------------------------------ */
/* 5. Verification: phone, address, identity, business                 */
/* ------------------------------------------------------------------ */
create table if not exists public.verification_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  kind text not null,
  business_id uuid references public.businesses(id) on delete set null,
  reference text not null default '',
  document_path text,
  status text not null default 'pending',
  reviewer_id uuid,
  review_note text not null default '',
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint verification_kind_valid check (kind in ('phone','address','identity','business')),
  constraint verification_status_valid check (status in ('pending','approved','rejected')),
  constraint verification_reference_length check (char_length(reference) <= 200)
);
create index if not exists verification_requests_status on public.verification_requests (status, created_at desc);
grant select, insert on public.verification_requests to authenticated;
grant update on public.verification_requests to authenticated;
grant all on public.verification_requests to service_role;
alter table public.verification_requests enable row level security;
drop policy if exists "own verification requests" on public.verification_requests;
alter table public.verification_requests add column if not exists kind text not null default 'identity';
create policy "own verification requests" on public.verification_requests for select to authenticated
  using (user_id = auth.uid() or public.is_mod());
drop policy if exists "request verification" on public.verification_requests;
create policy "request verification" on public.verification_requests for insert to authenticated
  with check (user_id = auth.uid() and status = 'pending' and reviewer_id is null);
drop policy if exists "mods review verification" on public.verification_requests;
create policy "mods review verification" on public.verification_requests for update to authenticated
  using (public.is_mod()) with check (public.is_mod());

insert into storage.buckets (id, name, public) values ('verification', 'verification', false)
  on conflict (id) do nothing;
drop policy if exists "owners read verification files" on storage.objects;
create policy "owners read verification files" on storage.objects for select to authenticated
  using (bucket_id = 'verification' and ((storage.foldername(name))[1])::uuid = auth.uid());
drop policy if exists "mods read verification files" on storage.objects;
create policy "mods read verification files" on storage.objects for select to authenticated
  using (bucket_id = 'verification' and public.is_mod());
drop policy if exists "owners upload verification files" on storage.objects;
create policy "owners upload verification files" on storage.objects for insert to authenticated
  with check (bucket_id = 'verification' and ((storage.foldername(name))[1])::uuid = auth.uid());
drop policy if exists "owners delete verification files" on storage.objects;
create policy "owners delete verification files" on storage.objects for delete to authenticated
  using (bucket_id = 'verification' and owner_id = auth.uid()::text);

create or replace function public.review_verification(_request uuid, _approve boolean, _note text default '')
returns void language plpgsql security definer set search_path = public as $$
declare _req public.verification_requests;
begin
  if not public.is_mod() then raise exception 'Not allowed'; end if;
  select * into _req from public.verification_requests where id = _request and status = 'pending';
  if _req.id is null then raise exception 'This request is already reviewed'; end if;
  update public.verification_requests
    set status = case when _approve then 'approved' else 'rejected' end,
        reviewer_id = auth.uid(), review_note = left(coalesce(_note, ''), 500), reviewed_at = now()
    where id = _request;
  if _approve then
    if _req.kind = 'phone' then
      update public.profiles set phone_verified = true where id = _req.user_id;
    elsif _req.kind = 'address' then
      update public.profiles set address_verified = true where id = _req.user_id;
    elsif _req.kind = 'identity' then
      update public.profiles set identity_verified = true where id = _req.user_id;
    elsif _req.kind = 'business' and _req.business_id is not null then
      update public.businesses set verification_status = 'verified', verified_at = now() where id = _req.business_id;
    end if;
  elsif _req.kind = 'business' and _req.business_id is not null then
    update public.businesses set verification_status = 'rejected' where id = _req.business_id;
  end if;
  insert into public.moderation_actions (actor_id, action, entity, entity_id, detail)
    values (auth.uid(), case when _approve then 'verification.approved' else 'verification.rejected' end,
            'verification_request', _req.id, jsonb_build_object('kind', _req.kind, 'note', _note));
end $$;
revoke all on function public.review_verification(uuid, boolean, text) from public;
grant execute on function public.review_verification(uuid, boolean, text) to authenticated;

/* ------------------------------------------------------------------ */
/* 6. Chat: group admins, join requests, pinned messages, DMs          */
/* ------------------------------------------------------------------ */
alter table public.conversations
  add column if not exists description text not null default '',
  add column if not exists join_mode text not null default 'open',
  add column if not exists pinned_message_id uuid;
alter table public.conversations drop constraint if exists conversations_join_mode_valid;
alter table public.conversations add constraint conversations_join_mode_valid check (join_mode in ('open','approval'));
alter table public.conversations drop constraint if exists conversations_description_length;
alter table public.conversations add constraint conversations_description_length check (char_length(description) <= 500);

alter table public.conversation_members
  add column if not exists role text not null default 'member',
  add column if not exists status text not null default 'active';
alter table public.conversation_members drop constraint if exists conversation_members_role_valid;
alter table public.conversation_members add constraint conversation_members_role_valid check (role in ('member','moderator','admin'));
alter table public.conversation_members drop constraint if exists conversation_members_status_valid;
alter table public.conversation_members add constraint conversation_members_status_valid check (status in ('active','pending'));

update public.conversation_members m
  set role = 'admin'
  where exists (
    select 1 from public.conversations c
    where c.id = m.conversation_id and c.created_by = m.user_id
  );

-- Pending members must not read a conversation before an admin approves them.
create or replace function public.is_conversation_member(_conversation uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.conversation_members
    where conversation_id = _conversation and user_id = auth.uid() and status = 'active'
  );
$$;
revoke all on function public.is_conversation_member(uuid) from public;
grant execute on function public.is_conversation_member(uuid) to authenticated;

create or replace function public.is_conversation_admin(_conversation uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.conversation_members
    where conversation_id = _conversation and user_id = auth.uid()
      and status = 'active' and role in ('admin','moderator')
  ) or public.is_mod();
$$;
revoke all on function public.is_conversation_admin(uuid) from public;
grant execute on function public.is_conversation_admin(uuid) to authenticated;

-- The table-level privilege was never granted on conversations, so the policy
-- alone could not let a group admin save changes.
grant update on public.conversations to authenticated;
drop policy if exists "admins update groups" on public.conversations;
create policy "admins update groups" on public.conversations for update to authenticated
  using (public.is_conversation_admin(id)) with check (public.is_conversation_admin(id));

grant delete on public.conversation_members to authenticated;
drop policy if exists "leave a group" on public.conversation_members;
create policy "leave a group" on public.conversation_members for delete to authenticated
  using (user_id = auth.uid());

create or replace function public.add_group_member(_conversation uuid, _member uuid)
returns void language plpgsql security definer set search_path = public as $$
declare _community uuid;
begin
  if not public.is_conversation_admin(_conversation) then raise exception 'Only group admins can invite people'; end if;
  select community_id into _community from public.conversations where id = _conversation and kind = 'community';
  if _community is null or not exists (select 1 from public.memberships where user_id = _member and community_id = _community) then
    raise exception 'Only people in this community can be invited';
  end if;
  insert into public.conversation_members (conversation_id, user_id, status)
    values (_conversation, _member, 'active')
    on conflict (conversation_id, user_id) do update set status = 'active';
  insert into public.notifications (user_id, kind, title, body, link)
    values (_member, 'group', 'You were added to a group',
            coalesce((select title from public.conversations where id = _conversation), 'Community group'),
            'chat:' || _conversation::text);
end $$;
revoke all on function public.add_group_member(uuid, uuid) from public;
grant execute on function public.add_group_member(uuid, uuid) to authenticated;

create or replace function public.moderate_message(_message uuid)
returns void language plpgsql security definer set search_path = public as $$
declare _conversation uuid;
begin
  select conversation_id into _conversation from public.messages where id = _message;
  if _conversation is null then raise exception 'Message not found'; end if;
  if not public.is_conversation_admin(_conversation) then raise exception 'Only group admins can remove this message'; end if;
  delete from public.messages where id = _message;
  insert into public.moderation_actions (actor_id, action, entity, entity_id, detail)
    values (auth.uid(), 'message.removed', 'message', _message, jsonb_build_object('conversation', _conversation));
end $$;
revoke all on function public.moderate_message(uuid) from public;
grant execute on function public.moderate_message(uuid) to authenticated;

insert into storage.buckets (id, name, public) values ('avatars', 'avatars', true)
  on conflict (id) do nothing;
drop policy if exists "owners write avatars" on storage.objects;
create policy "owners write avatars" on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and ((storage.foldername(name))[1])::uuid = auth.uid());
drop policy if exists "owners replace avatars" on storage.objects;
create policy "owners replace avatars" on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and ((storage.foldername(name))[1])::uuid = auth.uid());
drop policy if exists "owners delete avatars" on storage.objects;
create policy "owners delete avatars" on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and ((storage.foldername(name))[1])::uuid = auth.uid());

-- The 2-argument version from 0001 would make every 4-argument call ambiguous
-- (the new signature has defaults), so it is replaced rather than overloaded.
drop function if exists public.create_community_conversation(text, text);
create or replace function public.create_community_conversation(_name text, _category text, _description text default '', _join_mode text default 'open')
returns uuid language plpgsql security definer set search_path = public as $$
declare _id uuid; _community uuid;
begin
  select community_id into _community from public.profiles where id = auth.uid();
  if _community is null or not public.is_member(_community) then raise exception 'Join this community first'; end if;
  if char_length(btrim(_name)) < 2 or char_length(_name) > 100 then raise exception 'Group name must be 2 to 100 characters'; end if;
  if _category not in ('general','community','help','business','events') then raise exception 'Invalid group category'; end if;
  if _join_mode not in ('open','approval') then raise exception 'Invalid join mode'; end if;
  if exists (
    select 1 from public.conversations
    where community_id = _community and kind = 'community'
      and lower(btrim(title)) = lower(btrim(_name)) and category = _category
  ) then raise exception 'A group with this name already exists on your street'; end if;
  insert into public.conversations (community_id, kind, title, category, description, join_mode)
    values (_community, 'community', btrim(_name), _category, left(coalesce(_description,''),500), _join_mode)
    returning id into _id;
  insert into public.conversation_members (conversation_id, user_id, role) values (_id, auth.uid(), 'admin');
  return _id;
end $$;
revoke all on function public.create_community_conversation(text,text,text,text) from public;
grant execute on function public.create_community_conversation(text,text,text,text) to authenticated;

-- 0001 returned void; a return type cannot be changed in place.
drop function if exists public.join_community_conversation(uuid);
create or replace function public.join_community_conversation(_conversation uuid)
returns text language plpgsql security definer set search_path = public as $$
declare _community uuid; _mode text;
begin
  select community_id, join_mode into _community, _mode
    from public.conversations where id = _conversation and kind = 'community';
  if _community is null or not public.is_member(_community) then raise exception 'This group is not available to you'; end if;
  if exists (select 1 from public.conversation_members where conversation_id = _conversation and user_id = auth.uid() and status = 'active') then
    return 'joined';
  end if;
  if _mode = 'approval' then
    insert into public.conversation_members (conversation_id, user_id, status)
      values (_conversation, auth.uid(), 'pending')
      on conflict (conversation_id, user_id) do update set status = 'pending';
    return 'pending';
  end if;
  insert into public.conversation_members (conversation_id, user_id, status)
    values (_conversation, auth.uid(), 'active')
    on conflict (conversation_id, user_id) do update set status = 'active';
  return 'joined';
end $$;
revoke all on function public.join_community_conversation(uuid) from public;
grant execute on function public.join_community_conversation(uuid) to authenticated;

create or replace function public.decide_group_membership(_conversation uuid, _member uuid, _approve boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_conversation_admin(_conversation) then raise exception 'Only group admins can do this'; end if;
  if _approve then
    update public.conversation_members set status = 'active' where conversation_id = _conversation and user_id = _member;
  else
    delete from public.conversation_members where conversation_id = _conversation and user_id = _member and role = 'member';
  end if;
end $$;
revoke all on function public.decide_group_membership(uuid, uuid, boolean) from public;
grant execute on function public.decide_group_membership(uuid, uuid, boolean) to authenticated;

create or replace function public.set_group_role(_conversation uuid, _member uuid, _role text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_conversation_admin(_conversation) then raise exception 'Only group admins can do this'; end if;
  if _role not in ('member','moderator','admin') then raise exception 'Invalid role'; end if;
  if not exists (select 1 from public.conversations where id = _conversation and created_by = auth.uid()) and not public.is_mod() then
    raise exception 'Only the group creator can change roles';
  end if;
  update public.conversation_members set role = _role where conversation_id = _conversation and user_id = _member;
end $$;
revoke all on function public.set_group_role(uuid, uuid, text) from public;
grant execute on function public.set_group_role(uuid, uuid, text) to authenticated;

create or replace function public.can_send_message(_conversation uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.conversations c
    join public.conversation_members mine on mine.conversation_id = c.id and mine.user_id = auth.uid()
    where c.id = _conversation and mine.status = 'active' and (
      (c.kind = 'community' and public.is_member(c.community_id))
      or (c.kind = 'direct' and not exists (
        select 1 from public.conversation_members other
        join public.user_blocks b on (b.blocker_id = auth.uid() and b.blocked_id = other.user_id) or (b.blocker_id = other.user_id and b.blocked_id = auth.uid())
        where other.conversation_id = c.id and other.user_id <> auth.uid()
      ))
    )
  );
$$;

create or replace function public.create_direct_conversation(_other uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare _id uuid; _allowed boolean;
begin
  if _other = auth.uid() then raise exception 'Choose another neighbour'; end if;
  select allow_dm into _allowed from public.profiles where id = _other;
  if not coalesce(_allowed, false) then raise exception 'This neighbour is not accepting personal messages'; end if;
  if not exists (
    select 1 from public.memberships mine join public.memberships theirs on theirs.community_id = mine.community_id
    where mine.user_id = auth.uid() and theirs.user_id = _other
  ) then raise exception 'Personal messages require a shared community'; end if;
  if public.is_adult(auth.uid()) <> public.is_adult(_other) then
    raise exception 'Personal messages between adults and minors are not allowed';
  end if;
  if exists (
    select 1 from public.user_blocks where (blocker_id = auth.uid() and blocked_id = _other) or (blocker_id = _other and blocked_id = auth.uid())
  ) then raise exception 'Personal messages are unavailable between these accounts'; end if;
  select c.id into _id from public.conversations c
    join public.conversation_members mine on mine.conversation_id = c.id and mine.user_id = auth.uid()
    join public.conversation_members theirs on theirs.conversation_id = c.id and theirs.user_id = _other
    where c.kind = 'direct' limit 1;
  if _id is not null then return _id; end if;
  insert into public.conversations (kind, title) values ('direct', '') returning id into _id;
  insert into public.conversation_members (conversation_id, user_id, status) values (_id, auth.uid(), 'active'), (_id, _other, 'active');
  return _id;
end $$;
revoke all on function public.create_direct_conversation(uuid) from public;
grant execute on function public.create_direct_conversation(uuid) to authenticated;

-- 0002 returned only (id, display_name); a return type cannot be changed in place.
drop function if exists public.search_neighbours(text);
create or replace function public.search_neighbours(_query text)
returns table (id uuid, display_name text, username text, phone_verified boolean)
language sql stable security definer set search_path = public as $$
  select p.id, p.display_name, p.username, p.phone_verified
  from public.memberships mine
  join public.memberships theirs on theirs.community_id = mine.community_id
  join public.profiles p on p.id = theirs.user_id
  where mine.user_id = auth.uid()
    and theirs.user_id <> auth.uid()
    and char_length(btrim(_query)) >= 2
    and (p.display_name ilike '%' || btrim(_query) || '%' or p.username ilike '%' || btrim(_query) || '%')
    and not exists (
      select 1 from public.user_blocks b
      where (b.blocker_id = auth.uid() and b.blocked_id = p.id) or (b.blocker_id = p.id and b.blocked_id = auth.uid())
    )
  group by p.id, p.display_name, p.username, p.phone_verified
  order by p.display_name
  limit 20;
$$;
revoke all on function public.search_neighbours(text) from public;
grant execute on function public.search_neighbours(text) to authenticated;

create or replace function public.find_by_username(_username text)
returns table (id uuid, display_name text, username text, phone_verified boolean)
language sql stable security definer set search_path = public as $$
  select p.id, p.display_name, p.username, p.phone_verified
  from public.profiles p
  where lower(p.username) = lower(btrim(_username))
    and p.id <> auth.uid()
    and not exists (
      select 1 from public.user_blocks b
      where (b.blocker_id = auth.uid() and b.blocked_id = p.id) or (b.blocker_id = p.id and b.blocked_id = auth.uid())
    )
  limit 1;
$$;
revoke all on function public.find_by_username(text) from public;
grant execute on function public.find_by_username(text) to authenticated;

/* ------------------------------------------------------------------ */
/* 7. Notifications, moderation log and admin helpers                  */
/* ------------------------------------------------------------------ */
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  kind text not null default 'general',
  title text not null,
  body text not null default '',
  link text not null default '',
  read_at timestamptz,
  created_at timestamptz not null default now(),
  constraint notifications_title_length check (char_length(title) between 1 and 120)
);
grant select, insert, update, delete on public.notifications to authenticated;
grant all on public.notifications to service_role;
alter table public.notifications add column if not exists kind text not null default 'general';
alter table public.notifications enable row level security;
drop policy if exists "own notifications" on public.notifications;
create policy "own notifications" on public.notifications for select to authenticated using (user_id = auth.uid());
drop policy if exists "own notifications update" on public.notifications;
create policy "own notifications update" on public.notifications for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "own notifications delete" on public.notifications;
create policy "own notifications delete" on public.notifications for delete to authenticated using (user_id = auth.uid());

create table if not exists public.moderation_actions (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null default auth.uid(),
  action text not null,
  entity text not null,
  entity_id uuid,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint moderation_actions_label check (char_length(action) between 2 and 80)
);
grant select, insert on public.moderation_actions to authenticated;
grant all on public.moderation_actions to service_role;
alter table public.moderation_actions enable row level security;
drop policy if exists "mods read audit log" on public.moderation_actions;
create policy "mods read audit log" on public.moderation_actions for select to authenticated using (public.is_mod());
drop policy if exists "mods write audit log" on public.moderation_actions;
create policy "mods write audit log" on public.moderation_actions for insert to authenticated with check (actor_id = auth.uid() and public.is_mod());

create or replace function public.report_content(_entity text, _entity_id uuid, _reason text)
returns uuid language plpgsql security definer set search_path = public as $$
declare _id uuid;
begin
  if char_length(btrim(_reason)) < 2 or char_length(_reason) > 300 then raise exception 'Describe the problem'; end if;
  if _entity not in ('user','post','message','group','business','place') then raise exception 'Invalid report type'; end if;
  if _entity = 'user' and _entity_id = auth.uid() then raise exception 'You cannot report yourself'; end if;
  if _entity = 'post' then
    insert into public.reports (post_id, reporter_id, reason) values (_entity_id, auth.uid(), btrim(_reason))
      on conflict (post_id, reporter_id) do update set reason = btrim(_reason)
      returning id into _id;
  elsif _entity = 'message' then
    insert into public.message_reports (message_id, reporter_id, reason) values (_entity_id, auth.uid(), btrim(_reason))
      on conflict (message_id, reporter_id) do update set reason = btrim(_reason)
      returning id into _id;
  else
    insert into public.moderation_actions (actor_id, action, entity, entity_id, detail)
      values (auth.uid(), 'report.filed', _entity, _entity_id, jsonb_build_object('reason', btrim(_reason)))
      returning id into _id;
  end if;
  return _id;
end $$;
revoke all on function public.report_content(text, uuid, text) from public;
grant execute on function public.report_content(text, uuid, text) to authenticated;

create or replace function public.notify(_user uuid, _kind text, _title text, _body text, _link text default '')
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_mod() then raise exception 'Not allowed'; end if;
  insert into public.notifications (user_id, kind, title, body, link)
  values (_user, _kind, left(_title, 120), left(coalesce(_body, ''), 500), left(coalesce(_link, ''), 200));
end $$;
revoke all on function public.notify(uuid, text, text, text, text) from public;
grant execute on function public.notify(uuid, text, text, text, text) to authenticated;

/* Direct message notifications are created by the database, never by the browser. */
create or replace function public.notify_direct_message() returns trigger
language plpgsql security definer set search_path = public as $$
declare _kind text; _sender text;
begin
  select kind into _kind from public.conversations where id = new.conversation_id;
  if _kind <> 'direct' then return new; end if;
  select coalesce(nullif(display_name, ''), username) into _sender from public.profiles where id = new.sender_id;
  insert into public.notifications (user_id, kind, title, body, link)
    select m.user_id, 'message', coalesce(_sender, 'Neighbour') || ' sent you a message',
           left(coalesce(new.body, ''), 120), 'chat:' || new.conversation_id::text
    from public.conversation_members m
    where m.conversation_id = new.conversation_id and m.user_id <> new.sender_id and m.status = 'active';
  return new;
end $$;
drop trigger if exists messages_notify_direct on public.messages;
create trigger messages_notify_direct after insert on public.messages
  for each row execute function public.notify_direct_message();

/* Group admins hear about join requests. */
create or replace function public.notify_group_request() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status <> 'pending' then return new; end if;
  insert into public.notifications (user_id, kind, title, body, link)
    select m.user_id, 'group', 'New group join request',
           coalesce((select display_name from public.profiles where id = new.user_id), 'A neighbour') || ' asked to join your group',
           'chat:' || new.conversation_id::text
    from public.conversation_members m
    where m.conversation_id = new.conversation_id and m.role in ('admin','moderator') and m.status = 'active';
  return new;
end $$;
drop trigger if exists conversation_members_request on public.conversation_members;
create trigger conversation_members_request after insert or update of status on public.conversation_members
  for each row execute function public.notify_group_request();

-- Adding a table twice to a publication raises an error, so check first.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notifications'
  ) then
    alter publication supabase_realtime add table public.notifications;
  end if;
end $$;

/* ------------------------------------------------------------------ */
/* 8. Transactional sale completion and document numbering            */
/* ------------------------------------------------------------------ */
create or replace function public.complete_sale(
  _business uuid,
  _items jsonb,
  _discount numeric default 0,
  _tax numeric default 0,
  _paid numeric default 0,
  _payment_method text default 'cash',
  _customer_name text default '',
  _customer_phone text default '',
  _receipt text default null
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  _sale uuid; _subtotal numeric := 0; _total numeric; _receipt_number text;
  _item jsonb; _product public.business_products; _qty integer; _price numeric;
begin
  if not public.is_business_owner(_business) then raise exception 'You do not manage this business'; end if;
  if jsonb_typeof(_items) <> 'array' or jsonb_array_length(_items) = 0 then raise exception 'Add at least one item'; end if;
  if _payment_method not in ('cash','transfer','card','pos','other') then raise exception 'Invalid payment method'; end if;
  if _discount < 0 or _tax < 0 or _paid < 0 then raise exception 'Amounts cannot be negative'; end if;
  for _item in select * from jsonb_array_elements(_items) loop
    _qty := coalesce((_item->>'quantity')::integer, 0);
    _price := coalesce((_item->>'unit_price')::numeric, 0);
    if _qty <= 0 or _price < 0 then raise exception 'Check quantities and prices'; end if;
    _subtotal := _subtotal + _qty * _price;
  end loop;
  _total := greatest(0, _subtotal - _discount + _tax);
  _receipt_number := nullif(btrim(coalesce(_receipt, '')), '');
  if _receipt_number is null then
    _receipt_number := 'R-' || to_char(now(), 'YYMMDD') || '-' || lpad((floor(random() * 100000))::text, 5, '0');
  end if;
  insert into public.sales (business_id, receipt_number, subtotal, discount, tax, total, paid, change_due, payment_method, customer_name, customer_phone)
  values (_business, _receipt_number, _subtotal, _discount, _tax, _total, _paid, greatest(0, _paid - _total), _payment_method, left(_customer_name, 120), left(_customer_phone, 30))
  returning id into _sale;
  for _item in select * from jsonb_array_elements(_items) loop
    _qty := (_item->>'quantity')::integer;
    _price := (_item->>'unit_price')::numeric;
    if nullif(_item->>'product_id', '') is not null then
      select * into _product from public.business_products
        where id = (_item->>'product_id')::uuid and business_id = _business for update;
      if _product.id is null then raise exception 'A product in this sale no longer exists'; end if;
      if _product.stock < _qty then raise exception 'Not enough stock for %', _product.name; end if;
      update public.business_products set stock = stock - _qty, updated_at = now() where id = _product.id;
      insert into public.inventory_movements (business_id, product_id, delta, reason, note)
        values (_business, _product.id, -_qty, 'sold', 'Receipt ' || _receipt_number);
    end if;
    insert into public.sale_items (sale_id, product_id, name, quantity, unit_price, line_total)
      values (_sale, nullif(_item->>'product_id', '')::uuid, left(coalesce(_item->>'name', ''), 120), _qty, _price, _qty * _price);
  end loop;
  return jsonb_build_object('sale_id', _sale, 'receipt_number', _receipt_number, 'subtotal', _subtotal, 'total', _total, 'change', greatest(0, _paid - _total));
end $$;
revoke all on function public.complete_sale(uuid, jsonb, numeric, numeric, numeric, text, text, text, text) from public;
grant execute on function public.complete_sale(uuid, jsonb, numeric, numeric, numeric, text, text, text, text) to authenticated;

create or replace function public.next_invoice_number(_business uuid)
returns text language sql stable security definer set search_path = public as $$
  select 'INV-' || to_char(now(), 'YYYYMM') || '-' || lpad(
    (coalesce(count(*), 0) + 1)::text, 4, '0')
  from public.invoices
  where business_id = _business and number like 'INV-' || to_char(now(), 'YYYYMM') || '-%';
$$;
revoke all on function public.next_invoice_number(uuid) from public;
grant execute on function public.next_invoice_number(uuid) to authenticated;

/* ------------------------------------------------------------------ */
/* 9. Profile guards: users cannot self-approve verification flags    */
/* ------------------------------------------------------------------ */
create or replace function public.guard_profile_flags() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_mod() then
    new.phone_verified := old.phone_verified;
    new.address_verified := old.address_verified;
    new.identity_verified := old.identity_verified;
    if current_setting('my_street.username_change', true) is distinct from 'on' then
      new.username := old.username;
      new.username_changed_at := old.username_changed_at;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists profiles_guard_flags on public.profiles;
create trigger profiles_guard_flags before update on public.profiles
  for each row execute function public.guard_profile_flags();

create or replace function public.claim_username(_username text)
returns text language plpgsql security definer set search_path = public as $$
declare _clean text := lower(btrim(_username));
begin
  if _clean !~ '^[a-z0-9_]{3,20}$' then
    raise exception 'Username must be 3-20 letters, numbers or underscores';
  end if;
  if exists (select 1 from public.profiles where username = _clean and id <> auth.uid()) then
    raise exception 'That username is already taken';
  end if;
  if exists (select 1 from public.profiles where id = auth.uid() and username_changed_at > now() - interval '30 days') then
    raise exception 'You can change your username once every 30 days';
  end if;
  perform set_config('my_street.username_change', 'on', true);
  update public.profiles set username = _clean, username_changed_at = now() where id = auth.uid();
  return _clean;
end $$;
revoke all on function public.claim_username(text) from public;
grant execute on function public.claim_username(text) to authenticated;

/* Phone verification is only confirmed by Supabase Auth itself. */
create or replace function public.sync_phone_verification()
returns boolean language plpgsql security definer set search_path = public as $$
declare _phone text; _confirmed timestamptz;
begin
  select phone, phone_confirmed_at into _phone, _confirmed from auth.users where id = auth.uid();
  if _confirmed is null then return false; end if;
  update public.profiles set phone_verified = true, phone = _phone where id = auth.uid();
  return true;
end $$;
revoke all on function public.sync_phone_verification() from public;
grant execute on function public.sync_phone_verification() to authenticated;

/* ------------------------------------------------------------------ */
/* 9b. Comment reactions, business follows, contacts and discovery      */
/* ------------------------------------------------------------------ */
create table if not exists public.comment_reactions (
  id uuid primary key default gen_random_uuid(),
  comment_id uuid not null references public.comments(id) on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  reaction text not null check (char_length(reaction) between 1 and 8),
  created_at timestamptz not null default now(),
  unique (comment_id, user_id, reaction)
);
grant select, insert, delete on public.comment_reactions to authenticated;
grant all on public.comment_reactions to service_role;
alter table public.comment_reactions enable row level security;

drop policy if exists "read comment reactions" on public.comment_reactions;
drop policy if exists "read comment reactions" on public.comment_reactions;
create policy "read comment reactions" on public.comment_reactions for select to authenticated
  using (exists (
    select 1 from public.comments c join public.posts p on p.id = c.post_id
    where c.id = comment_id and (public.is_member(p.community_id) or public.is_mod())
  ));
drop policy if exists "react to comments" on public.comment_reactions;
drop policy if exists "react to comments" on public.comment_reactions;
create policy "react to comments" on public.comment_reactions for insert to authenticated
  with check (user_id = auth.uid() and exists (
    select 1 from public.comments c join public.posts p on p.id = c.post_id
    where c.id = comment_id and public.is_member(p.community_id)
  ));
drop policy if exists "remove own comment reaction" on public.comment_reactions;
drop policy if exists "remove own comment reaction" on public.comment_reactions;
create policy "remove own comment reaction" on public.comment_reactions for delete to authenticated
  using (user_id = auth.uid());

create index if not exists comments_post_created_idx on public.comments (post_id, created_at);

/* ------------------------------------------------------------------ */
/* 2. Message edits                                                    */
/* ------------------------------------------------------------------ */
alter table public.messages add column if not exists edited_at timestamptz;

-- 0001 granted select/insert/delete only; editing needs update.
grant update on public.messages to authenticated;

drop policy if exists "senders edit own messages" on public.messages;
drop policy if exists "senders edit own messages" on public.messages;
create policy "senders edit own messages" on public.messages for update to authenticated
  using (sender_id = auth.uid()) with check (sender_id = auth.uid());

create or replace function public.guard_message_edit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.sender_id := old.sender_id;
  new.conversation_id := old.conversation_id;
  new.attachment_path := old.attachment_path;
  new.attachment_kind := old.attachment_kind;
  new.reply_to := old.reply_to;
  if new.body is distinct from old.body then
    new.edited_at := now();
  end if;
  return new;
end $$;
drop trigger if exists messages_guard_edit on public.messages;
drop trigger if exists messages_guard_edit on public.messages;
create trigger messages_guard_edit before update on public.messages
  for each row execute function public.guard_message_edit();

create index if not exists messages_conversation_created_idx on public.messages (conversation_id, created_at desc);

/* ------------------------------------------------------------------ */
/* 3. Businesses people follow                                         */
/* ------------------------------------------------------------------ */
create table if not exists public.business_follows (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  follower_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (business_id, follower_id)
);
grant select, insert, delete on public.business_follows to authenticated;
grant all on public.business_follows to service_role;
alter table public.business_follows enable row level security;

drop policy if exists "read own business follows" on public.business_follows;
drop policy if exists "read own business follows" on public.business_follows;
create policy "read own business follows" on public.business_follows for select to authenticated
  using (follower_id = auth.uid());
drop policy if exists "follow business" on public.business_follows;
drop policy if exists "follow business" on public.business_follows;
create policy "follow business" on public.business_follows for insert to authenticated
  with check (follower_id = auth.uid() and exists (
    select 1 from public.businesses b where b.id = business_id and (b.catalogue_published or b.is_listed)
  ));
drop policy if exists "unfollow business" on public.business_follows;
drop policy if exists "unfollow business" on public.business_follows;
create policy "unfollow business" on public.business_follows for delete to authenticated
  using (follower_id = auth.uid());

/* ------------------------------------------------------------------ */
/* 4. Product price history                                            */
/* ------------------------------------------------------------------ */
create table if not exists public.product_price_history (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  product_id uuid not null references public.business_products(id) on delete cascade,
  old_price numeric(12, 2),
  new_price numeric(12, 2) not null,
  changed_by uuid default auth.uid(),
  changed_at timestamptz not null default now()
);
grant select on public.product_price_history to authenticated;
grant all on public.product_price_history to service_role;
alter table public.product_price_history enable row level security;

drop policy if exists "owners read price history" on public.product_price_history;
drop policy if exists "owners read price history" on public.product_price_history;
create policy "owners read price history" on public.product_price_history for select to authenticated
  using (public.is_business_owner(business_id) or public.is_mod());

create or replace function public.record_product_price() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.price is distinct from old.price then
    insert into public.product_price_history (business_id, product_id, old_price, new_price, changed_by)
    values (new.business_id, new.id, old.price, new.price, auth.uid());
  end if;
  return new;
end $$;
drop trigger if exists business_products_record_price on public.business_products;
drop trigger if exists business_products_record_price on public.business_products;
create trigger business_products_record_price after update on public.business_products
  for each row execute function public.record_product_price();

create index if not exists product_price_history_product_idx on public.product_price_history (product_id, changed_at desc);

/* ------------------------------------------------------------------ */
/* 5. Customers, suppliers and staff (private to the business)         */
/* ------------------------------------------------------------------ */
create table if not exists public.business_contacts (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  kind text not null check (kind in ('customer', 'supplier', 'staff')),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  phone text not null default '',
  email text not null default '',
  note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
grant select, insert, update, delete on public.business_contacts to authenticated;
grant all on public.business_contacts to service_role;
alter table public.business_contacts enable row level security;

drop policy if exists "owners read contacts" on public.business_contacts;
drop policy if exists "owners read contacts" on public.business_contacts;
create policy "owners read contacts" on public.business_contacts for select to authenticated
  using (public.is_business_owner(business_id));
drop policy if exists "owners add contacts" on public.business_contacts;
drop policy if exists "owners add contacts" on public.business_contacts;
create policy "owners add contacts" on public.business_contacts for insert to authenticated
  with check (public.is_business_owner(business_id));
drop policy if exists "owners update contacts" on public.business_contacts;
drop policy if exists "owners update contacts" on public.business_contacts;
create policy "owners update contacts" on public.business_contacts for update to authenticated
  using (public.is_business_owner(business_id)) with check (public.is_business_owner(business_id));
drop policy if exists "owners delete contacts" on public.business_contacts;
drop policy if exists "owners delete contacts" on public.business_contacts;
create policy "owners delete contacts" on public.business_contacts for delete to authenticated
  using (public.is_business_owner(business_id));

alter table public.business_contacts add column if not exists kind text not null default 'customer';
create index if not exists business_contacts_business_idx on public.business_contacts (business_id, kind);

/* ------------------------------------------------------------------ */
/* 6. Nearby neighbours (opt-in only, no coordinates returned)         */
/* ------------------------------------------------------------------ */
create or replace function public.nearby_neighbours()
returns table (id uuid, display_name text, username text, bio text, community_name text)
language sql stable security definer set search_path = public as $$
  select p.id, p.display_name, p.username, coalesce(p.bio, ''), c.name
  from public.profiles p
  join public.memberships mine on mine.user_id = auth.uid()
  join public.memberships theirs on theirs.community_id = mine.community_id and theirs.user_id = p.id
  join public.communities c on c.id = mine.community_id
  where p.nearby_opt_in
    and p.id <> auth.uid()
    and not exists (
      select 1 from public.user_blocks b
      where (b.blocker_id = auth.uid() and b.blocked_id = p.id)
         or (b.blocker_id = p.id and b.blocked_id = auth.uid())
    )
  group by p.id, p.display_name, p.username, p.bio, c.name
  order by p.display_name
  limit 50;
$$;
revoke all on function public.nearby_neighbours() from public;
grant execute on function public.nearby_neighbours() to authenticated;

/* ------------------------------------------------------------------ */
/* 7. Public profile of people you share a community or chat with      */
/* ------------------------------------------------------------------ */
create or replace function public.public_profile(_user uuid)
returns table (
  id uuid,
  display_name text,
  username text,
  bio text,
  avatar_path text,
  community_id uuid,
  community_name text,
  phone text,
  phone_verified boolean,
  address_verified boolean,
  identity_verified boolean,
  created_at timestamptz
)
language sql stable security definer set search_path = public as $$
  select p.id,
         p.display_name,
         p.username,
         coalesce(p.bio, ''),
         p.avatar_path,
         p.community_id,
         c.name,
         case when p.phone_public and p.phone_verified then p.phone else null end,
         p.phone_verified,
         p.address_verified,
         p.identity_verified,
         p.created_at
  from public.profiles p
  left join public.communities c on c.id = p.community_id
  where p.id = _user
    and (
      p.id = auth.uid()
      or exists (
        select 1 from public.memberships mine
        join public.memberships theirs on theirs.community_id = mine.community_id
        where mine.user_id = auth.uid() and theirs.user_id = p.id
      )
      or exists (
        select 1 from public.conversation_members a
        join public.conversation_members b on b.conversation_id = a.conversation_id
        where a.user_id = auth.uid() and b.user_id = p.id
      )
    )
  limit 1;
$$;
revoke all on function public.public_profile(uuid) from public;
grant execute on function public.public_profile(uuid) to authenticated;

/* ------------------------------------------------------------------ */
/* 8. Storage buckets for the media the earlier migrations policed     */
/* ------------------------------------------------------------------ */
-- 0001 and 0003 wrote policies against 'chat-media' and 'place-photos'
-- but never created the buckets themselves, so uploads failed.
insert into storage.buckets (id, name, public)
values ('chat-media', 'chat-media', false), ('place-photos', 'place-photos', false)
on conflict (id) do nothing;

/* ------------------------------------------------------------------ */
/* 10. Community desk: notices, reports, polls, opportunities         */
/* ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ */
/* 1. Structured posts: intent, availability, price                   */
/* ------------------------------------------------------------------ */
alter table public.posts
  add column if not exists post_type text,
  add column if not exists status text not null default 'open',
  add column if not exists price numeric(12,2),
  add column if not exists issue_reference text,
  add column if not exists issue_status text not null default 'submitted';

alter table public.posts drop constraint if exists posts_post_type_valid;
alter table public.posts add constraint posts_post_type_valid check (
  post_type is null or post_type in ('buy','sell','service','have','need_help','can_help','announce','discuss')
);
alter table public.posts drop constraint if exists posts_status_valid;
alter table public.posts add constraint posts_status_valid check (
  status in ('open','available','sold','fulfilled','resolved','closed')
);
alter table public.posts drop constraint if exists posts_price_valid;
alter table public.posts add constraint posts_price_valid check (
  price is null or (price >= 0 and price <= 1000000000)
);
alter table public.posts drop constraint if exists posts_issue_status_valid;
alter table public.posts add constraint posts_issue_status_valid check (
  issue_status in ('submitted','acknowledged','in_progress','resolved')
);

create unique index if not exists posts_issue_reference_key
  on public.posts (issue_reference) where issue_reference is not null;
create index if not exists posts_community_issue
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

drop trigger if exists posts_issue_reference on public.posts;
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
create table if not exists public.community_notices (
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
create index if not exists community_notices_live on public.community_notices (community_id, created_at desc);
grant select, insert, update, delete on public.community_notices to authenticated;
grant all on public.community_notices to service_role;
alter table public.community_notices add column if not exists kind text not null default 'notice';
alter table public.community_notices enable row level security;

drop policy if exists "members and followers read notices" on public.community_notices;
create policy "members and followers read notices" on public.community_notices
  for select to authenticated using (
    public.is_member(community_id)
    or public.is_mod()
    or exists (
      select 1 from public.community_follows f
      where f.user_id = auth.uid() and f.community_id = community_notices.community_id
    )
  );
drop policy if exists "moderators publish notices" on public.community_notices;
create policy "moderators publish notices" on public.community_notices
  for insert to authenticated with check (public.is_mod() and author_id = auth.uid());
drop policy if exists "moderators update notices" on public.community_notices;
create policy "moderators update notices" on public.community_notices
  for update to authenticated using (public.is_mod()) with check (public.is_mod());
drop policy if exists "moderators delete notices" on public.community_notices;
create policy "moderators delete notices" on public.community_notices
  for delete to authenticated using (public.is_mod());

/* ------------------------------------------------------------------ */
/* 3. Community voice: polls                                          */
/* ------------------------------------------------------------------ */
create table if not exists public.community_polls (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete cascade,
  author_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  question text not null check (char_length(btrim(question)) between 5 and 200),
  resident_only boolean not null default true,
  closes_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists community_polls_community on public.community_polls (community_id, created_at desc);
grant select, insert, delete on public.community_polls to authenticated;
grant all on public.community_polls to service_role;
alter table public.community_polls enable row level security;

drop policy if exists "members read polls" on public.community_polls;
create policy "members read polls" on public.community_polls
  for select to authenticated using (public.is_member(community_id) or public.is_mod());
drop policy if exists "members start polls" on public.community_polls;
create policy "members start polls" on public.community_polls
  for insert to authenticated with check (author_id = auth.uid() and public.is_member(community_id));
drop policy if exists "authors and moderators delete polls" on public.community_polls;
create policy "authors and moderators delete polls" on public.community_polls
  for delete to authenticated using (author_id = auth.uid() or public.is_mod());

create table if not exists public.poll_options (
  id uuid primary key default gen_random_uuid(),
  poll_id uuid not null references public.community_polls(id) on delete cascade,
  label text not null check (char_length(btrim(label)) between 1 and 80),
  position integer not null default 0
);
grant select on public.poll_options to authenticated;
grant all on public.poll_options to service_role;
alter table public.poll_options enable row level security;
drop policy if exists "members read poll options" on public.poll_options;
create policy "members read poll options" on public.poll_options
  for select to authenticated using (
    exists (
      select 1 from public.community_polls p
      where p.id = poll_options.poll_id and (public.is_member(p.community_id) or public.is_mod())
    )
  );

create table if not exists public.poll_votes (
  poll_id uuid not null references public.community_polls(id) on delete cascade,
  option_id uuid not null references public.poll_options(id) on delete cascade,
  user_id uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  primary key (poll_id, user_id)
);
grant select, insert, delete on public.poll_votes to authenticated;
grant all on public.poll_votes to service_role;
alter table public.poll_votes enable row level security;

drop policy if exists "members read votes" on public.poll_votes;
create policy "members read votes" on public.poll_votes
  for select to authenticated using (
    exists (
      select 1 from public.community_polls p
      where p.id = poll_votes.poll_id and (public.is_member(p.community_id) or public.is_mod())
    )
  );
drop policy if exists "members vote once" on public.poll_votes;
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
drop policy if exists "voters withdraw their vote" on public.poll_votes;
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
create table if not exists public.opportunity_posts (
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
create index if not exists opportunity_posts_community on public.opportunity_posts (community_id, created_at desc);
grant select, insert, update, delete on public.opportunity_posts to authenticated;
grant all on public.opportunity_posts to service_role;
alter table public.opportunity_posts enable row level security;

drop policy if exists "members and followers read opportunities" on public.opportunity_posts;
create policy "members and followers read opportunities" on public.opportunity_posts
  for select to authenticated using (
    public.is_member(community_id)
    or public.is_mod()
    or exists (
      select 1 from public.community_follows f
      where f.user_id = auth.uid() and f.community_id = opportunity_posts.community_id
    )
  );
drop policy if exists "members add opportunities" on public.opportunity_posts;
create policy "members add opportunities" on public.opportunity_posts
  for insert to authenticated with check (author_id = auth.uid() and public.is_member(community_id));
drop policy if exists "authors edit opportunities" on public.opportunity_posts;
create policy "authors edit opportunities" on public.opportunity_posts
  for update to authenticated
  using (author_id = auth.uid() or public.is_mod())
  with check (author_id = auth.uid() or public.is_mod());
drop policy if exists "authors and moderators delete opportunities" on public.opportunity_posts;
create policy "authors and moderators delete opportunities" on public.opportunity_posts
  for delete to authenticated using (author_id = auth.uid() or public.is_mod());

/* ------------------------------------------------------------------ */
/* 11. Open community updates, realtime and residency checks          */
/* ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ */
/* 1. Every member can share information; moderators stay official     */
/* ------------------------------------------------------------------ */
drop policy if exists "moderators publish notices" on public.community_notices;
drop policy if exists "members publish community updates" on public.community_notices;
create policy "members publish community updates" on public.community_notices
  for insert to authenticated with check (
    author_id = auth.uid()
    and (public.is_mod() or (not official and public.is_member(community_id)))
  );

-- A neighbour can take back their own information, but cannot rewrite it after
-- posting and cannot touch an official moderator notice.
drop policy if exists "authors retract their updates" on public.community_notices;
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

drop policy if exists "own or moderated residency checks" on public.residency_checks;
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

drop policy if exists "own or moderated residency pings" on public.residency_pings;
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

/* ------------------------------------------------------------------ */
/* 12. Cloudflare R2 media gateway                                     */
/* ------------------------------------------------------------------ */
-- The browser uploads private media through a Cloudflare Worker that stores
-- bytes in R2. The Worker never decides access on its own: it asks these
-- functions, which mirror the storage.objects policies exactly, using the
-- caller's Supabase JWT. Supabase Storage stays the fallback upload path.

create table if not exists public.media_objects (
  bucket text not null,
  path text not null,
  owner_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  bytes bigint,
  created_at timestamptz not null default now(),
  primary key (bucket, path),
  constraint media_objects_bucket_valid check (
    bucket in ('post-media','chat-media','business-media','verification','place-photos')
  ),
  constraint media_objects_path_valid check (
    char_length(path) between 3 and 512 and path not like '%..%'
  )
);
create index if not exists media_objects_owner on public.media_objects (owner_id, created_at desc);

grant select on public.media_objects to authenticated;
grant all on public.media_objects to service_role;
alter table public.media_objects enable row level security;

drop policy if exists "own media objects" on public.media_objects;
drop policy if exists "own media objects" on public.media_objects;
create policy "own media objects" on public.media_objects
  for select to authenticated using (owner_id = auth.uid() or public.is_mod());

/* A path is <scope>/<file>, where the first segment is the community, the
   conversation, the business or the uploader, exactly as Storage expects. */
create or replace function public.media_path_valid(_path text)
returns boolean language sql immutable as $$
  select _path is not null
    and char_length(_path) between 3 and 512
    and _path not like '%..%'
    and _path ~ '^[A-Za-z0-9_][A-Za-z0-9_./-]*$'
    and strpos(_path, '//') = 0;
$$;

create or replace function public.storage_can_read(_bucket text, _path text)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare _scope text;
begin
  if auth.uid() is null or not public.media_path_valid(_path) then return false; end if;
  _scope := split_part(_path, '/', 1);
  if _bucket = 'post-media' or _bucket = 'place-photos' then
    return public.is_member(_scope::uuid);
  elsif _bucket = 'chat-media' then
    return public.is_conversation_member(_scope::uuid);
  elsif _bucket = 'business-media' then
    return public.is_business_owner(_scope::uuid) or exists (
      select 1 from public.businesses b
      where b.id::text = _scope and b.is_listed and b.verification_status = 'verified'
    );
  elsif _bucket = 'verification' then
    return _scope::uuid = auth.uid() or public.is_mod();
  end if;
  return false;
exception when others then
  return false;
end $$;

create or replace function public.storage_can_write(_bucket text, _path text)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare _scope text;
begin
  if auth.uid() is null or not public.media_path_valid(_path) then return false; end if;
  _scope := split_part(_path, '/', 1);
  if _bucket = 'post-media' or _bucket = 'place-photos' then
    return public.is_member(_scope::uuid);
  elsif _bucket = 'chat-media' then
    return public.can_send_message(_scope::uuid);
  elsif _bucket = 'business-media' then
    return public.is_business_owner(_scope::uuid);
  elsif _bucket = 'verification' then
    return _scope::uuid = auth.uid();
  end if;
  return false;
exception when others then
  return false;
end $$;

-- Deleting is narrower than reading: a moderator, the original uploader, or
-- the author of the post, message or product that points at the file.
create or replace function public.storage_can_delete(_bucket text, _path text)
returns boolean language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.media_path_valid(_path) then return false; end if;
  if public.is_mod() then return true; end if;
  if exists (
    select 1 from public.media_objects
    where bucket = _bucket and path = _path and owner_id = auth.uid()
  ) then return true; end if;
  if exists (
    select 1 from public.posts p where p.media_path = _path and p.author_id = auth.uid()
  ) then return true; end if;
  if exists (
    select 1 from public.messages m where m.attachment_path = _path and m.sender_id = auth.uid()
  ) then return true; end if;
  if exists (
    select 1 from public.business_products bp
    where bp.image_path = _path and public.is_business_owner(bp.business_id)
  ) then return true; end if;
  return false;
exception when others then
  return false;
end $$;

/* Called by the Worker after a successful upload, so the database remembers
   who owns the R2 object. The write check runs again here, never trusting the
   Worker's own decision. */
create or replace function public.claim_media_object(
  _bucket text, _path text, _bytes bigint default null
) returns boolean language plpgsql security definer set search_path = public as $$
begin
  if not public.storage_can_write(_bucket, _path) then
    raise exception 'This file cannot be uploaded here';
  end if;
  insert into public.media_objects (bucket, path, owner_id, bytes)
  values (_bucket, _path, auth.uid(), _bytes)
  on conflict (bucket, path) do nothing;
  return true;
end $$;

revoke all on function public.media_path_valid(text) from public;
revoke all on function public.storage_can_read(text, text) from public;
revoke all on function public.storage_can_write(text, text) from public;
revoke all on function public.storage_can_delete(text, text) from public;
revoke all on function public.claim_media_object(text, text, bigint) from public;
grant execute on function public.storage_can_read(text, text) to authenticated;
grant execute on function public.storage_can_write(text, text) to authenticated;
grant execute on function public.storage_can_delete(text, text) to authenticated;
grant execute on function public.claim_media_object(text, text, bigint) to authenticated;

/* ------------------------------------------------------------------ */
/* 13. Super Admin Control Centre (see migrations/20261205000000)      */
/* ------------------------------------------------------------------ */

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
    alter table public.community_places drop constraint if exists community_places_review_status_valid;
    alter table public.community_places add constraint community_places_review_status_valid
      check (review_status in ('published','pending','rejected'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'reports_status_valid') then
    alter table public.reports drop constraint if exists reports_status_valid;
    alter table public.reports add constraint reports_status_valid
      check (status in ('open','dismissed','actioned'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'message_reports_status_valid') then
    alter table public.message_reports drop constraint if exists message_reports_status_valid;
    alter table public.message_reports add constraint message_reports_status_valid
      check (status in ('open','dismissed','actioned'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'verification_method_valid') then
    alter table public.verification_requests drop constraint if exists verification_method_valid;
    alter table public.verification_requests add constraint verification_method_valid
      check (method in ('document','neighbour','street_admin','in_person','landlord','location','owner_exception'));
  end if;
end $$;

alter table public.verification_requests drop constraint if exists verification_status_valid;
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
drop trigger if exists admin_roles_guard on public.admin_roles;
create trigger admin_roles_guard before insert or update on public.admin_roles
  for each row execute function public.guard_owner_provisioning();
drop trigger if exists platform_owner_guard on public.platform_owner;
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
alter table public.platform_announcements add column if not exists kind text not null default 'notice';
alter table public.platform_announcements enable row level security;
drop policy if exists "read published announcements" on public.platform_announcements;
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
drop trigger if exists enforce_posting on public.posts;
create trigger enforce_posting before insert on public.posts
  for each row execute function public.guard_restricted_activity('posting');
drop trigger if exists enforce_commenting on public.comments;
drop trigger if exists enforce_commenting on public.comments;
create trigger enforce_commenting before insert on public.comments
  for each row execute function public.guard_restricted_activity('commenting');
drop trigger if exists enforce_messaging on public.messages;
drop trigger if exists enforce_messaging on public.messages;
create trigger enforce_messaging before insert on public.messages
  for each row execute function public.guard_restricted_activity('messaging');
drop trigger if exists enforce_groups on public.conversation_members;
drop trigger if exists enforce_groups on public.conversation_members;
create trigger enforce_groups before insert on public.conversation_members
  for each row execute function public.guard_restricted_activity('groups');
drop trigger if exists enforce_notices on public.community_notices;
drop trigger if exists enforce_notices on public.community_notices;
create trigger enforce_notices before insert on public.community_notices
  for each row execute function public.guard_restricted_activity('posting');
drop trigger if exists enforce_opportunities on public.opportunity_posts;
drop trigger if exists enforce_opportunities on public.opportunity_posts;
create trigger enforce_opportunities before insert on public.opportunity_posts
  for each row execute function public.guard_restricted_activity('posting');
drop trigger if exists enforce_places on public.community_places;
drop trigger if exists enforce_places on public.community_places;
create trigger enforce_places before insert on public.community_places
  for each row execute function public.guard_restricted_activity('posting');
drop trigger if exists enforce_verification on public.verification_requests;
drop trigger if exists enforce_verification on public.verification_requests;
create trigger enforce_verification before insert on public.verification_requests
  for each row execute function public.guard_restricted_activity('posting');
drop trigger if exists enforce_reports on public.reports;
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
drop policy if exists "read communities" on public.communities;
create policy "read communities" on public.communities
  for select to authenticated using (archived_at is null or public.admin_can('streets'));

drop policy if exists "read comments" on public.comments;
drop policy if exists "read comments" on public.comments;
create policy "read comments" on public.comments
  for select to authenticated using (
    (not hidden or author_id = auth.uid() or public.admin_can('content'))
    and exists (select 1 from public.posts p where p.id = post_id)
  );

drop policy if exists "members read community places" on public.community_places;
drop policy if exists "members read community places" on public.community_places;
create policy "members read community places" on public.community_places
  for select to authenticated using (
    (archived_at is null and review_status <> 'rejected' and (public.is_member(community_id) or public.is_mod()))
    or public.admin_can('map')
  );
drop policy if exists "followers read places" on public.community_places;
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
drop trigger if exists comments_locked on public.comments;
create trigger comments_locked before insert on public.comments
  for each row execute function public.guard_locked_comments();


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
-- every policy is DROP POLICY IF EXISTS + CREATE POLICY, so re-running simply
-- recreates each policy with the definition below. No temp/helper functions.
-- No DROP TABLE, no DELETE.
-- ============================================================================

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

drop policy if exists "anyone reads states" on public.states;
create policy "anyone reads states" on public.states for select to anon, authenticated using (true);
drop policy if exists "anyone reads lgas" on public.lgas;
create policy "anyone reads lgas" on public.lgas for select to anon, authenticated using (true);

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

drop policy if exists "read communities" on public.communities;
create policy "read communities" on public.communities for select to authenticated using (true);
drop policy if exists "request a community" on public.communities;
create policy "request a community" on public.communities for insert to authenticated with check (created_by = auth.uid());

drop policy if exists "own memberships" on public.memberships;
create policy "own memberships" on public.memberships for select to authenticated using (user_id = auth.uid());
drop policy if exists "join a community" on public.memberships;
create policy "join a community" on public.memberships for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "leave a community" on public.memberships;
create policy "leave a community" on public.memberships for delete to authenticated using (user_id = auth.uid());

drop policy if exists "own follows" on public.community_follows;
create policy "own follows" on public.community_follows for select to authenticated using (user_id = auth.uid());
drop policy if exists "follow a community" on public.community_follows;
create policy "follow a community" on public.community_follows for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "unfollow a community" on public.community_follows;
create policy "unfollow a community" on public.community_follows for delete to authenticated using (user_id = auth.uid());

drop policy if exists "read profiles" on public.profiles;
create policy "read profiles" on public.profiles for select to authenticated using (true);
drop policy if exists "insert own profile" on public.profiles;
create policy "insert own profile" on public.profiles for insert to authenticated with check (id = auth.uid());
drop policy if exists "update own profile" on public.profiles;
create policy "update own profile" on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

drop policy if exists "members read posts" on public.posts;
create policy "members read posts" on public.posts for select to authenticated using (public.is_member(community_id) and (not hidden or author_id = auth.uid()));
drop policy if exists "followers read posts" on public.posts;
create policy "followers read posts" on public.posts for select to authenticated using (not hidden and exists (select 1 from public.community_follows f where f.user_id = auth.uid() and f.community_id = posts.community_id));
drop policy if exists "group followers read posts" on public.posts;
create policy "group followers read posts" on public.posts for select to authenticated using (group_id is not null and not hidden and exists (select 1 from public.group_follows f where f.user_id = auth.uid() and f.group_id = posts.group_id));
drop policy if exists "members post" on public.posts;
create policy "members post" on public.posts for insert to authenticated with check (author_id = auth.uid() and public.is_member(community_id) and hidden = false);
drop policy if exists "group followers post" on public.posts;
create policy "group followers post" on public.posts for insert to authenticated with check (author_id = auth.uid() and hidden = false and group_id is not null and exists (select 1 from public.group_follows f where f.user_id = auth.uid() and f.group_id = posts.group_id));
drop policy if exists "authors edit own posts" on public.posts;
create policy "authors edit own posts" on public.posts for update to authenticated using (author_id = auth.uid()) with check (author_id = auth.uid());
drop policy if exists "delete own post" on public.posts;
create policy "delete own post" on public.posts for delete to authenticated using (author_id = auth.uid());

drop policy if exists "read comments" on public.comments;
create policy "read comments" on public.comments for select to authenticated using (exists (select 1 from public.posts p where p.id = post_id));
drop policy if exists "add comment" on public.comments;
create policy "add comment" on public.comments for insert to authenticated with check (author_id = auth.uid() and exists (select 1 from public.posts p where p.id = post_id and public.is_member(p.community_id)));
drop policy if exists "authors edit own comments" on public.comments;
create policy "authors edit own comments" on public.comments for update to authenticated using (author_id = auth.uid()) with check (author_id = auth.uid());
drop policy if exists "delete own comment" on public.comments;
create policy "delete own comment" on public.comments for delete to authenticated using (author_id = auth.uid());

drop policy if exists "read reactions" on public.reactions;
create policy "read reactions" on public.reactions for select to authenticated using (exists (select 1 from public.posts p where p.id = post_id));
drop policy if exists "react" on public.reactions;
create policy "react" on public.reactions for insert to authenticated with check (user_id = auth.uid() and exists (select 1 from public.posts p where p.id = post_id));
drop policy if exists "unreact" on public.reactions;
create policy "unreact" on public.reactions for delete to authenticated using (user_id = auth.uid());

drop policy if exists "own saves" on public.saves;
create policy "own saves" on public.saves for select to authenticated using (user_id = auth.uid());
drop policy if exists "save" on public.saves;
create policy "save" on public.saves for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "unsave" on public.saves;
create policy "unsave" on public.saves for delete to authenticated using (user_id = auth.uid());

drop policy if exists "own activities" on public.activities;
create policy "own activities" on public.activities for select to authenticated using (user_id = auth.uid());
drop policy if exists "log own activity" on public.activities;
create policy "log own activity" on public.activities for insert to authenticated with check (user_id = auth.uid());

-- Groups: the public sees approved places only. A creator can see their own
-- pending group; an admin sees everything. Only an admin can set the status.
drop policy if exists "read approved groups" on public.groups;
create policy "read approved groups" on public.groups for select to authenticated using (status = 'approved' or created_by = auth.uid() or public.is_group_admin());
drop policy if exists "create a group" on public.groups;
create policy "create a group" on public.groups for insert to authenticated with check (created_by = auth.uid() and status = 'pending');
drop policy if exists "group admins review groups" on public.groups;
create policy "group admins review groups" on public.groups for update to authenticated using (public.is_group_admin()) with check (public.is_group_admin());

drop policy if exists "read group follows" on public.group_follows;
create policy "read group follows" on public.group_follows for select to authenticated using (true);
drop policy if exists "follow a group" on public.group_follows;
create policy "follow a group" on public.group_follows for insert to authenticated with check (user_id = auth.uid() and exists (select 1 from public.groups g where g.id = group_id and g.status = 'approved'));
drop policy if exists "unfollow a group" on public.group_follows;
create policy "unfollow a group" on public.group_follows for delete to authenticated using (user_id = auth.uid());

drop policy if exists "read post media" on public.post_media;
create policy "read post media" on public.post_media for select to authenticated using (exists (select 1 from public.posts p where p.id = post_id));
drop policy if exists "attach post media" on public.post_media;
create policy "attach post media" on public.post_media for insert to authenticated with check (user_id = auth.uid() and exists (select 1 from public.posts p where p.id = post_id and p.author_id = auth.uid()));
drop policy if exists "remove own post media" on public.post_media;
create policy "remove own post media" on public.post_media for delete to authenticated using (user_id = auth.uid());

-- ----------------------------------------------------------------------------
-- 12. Storage: private post photos (community-scoped) + public avatars
-- ----------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('post-media', 'post-media', false)
on conflict (id) do nothing;

insert into storage.buckets (id, name, public)
values ('avatars', 'avatars', true)
on conflict (id) do nothing;

drop policy if exists "members read post media" on storage.objects;
create policy "members read post media" on storage.objects for select to authenticated using (bucket_id = 'post-media' and public.is_member(((storage.foldername(name))[1])::uuid));
drop policy if exists "members upload post media" on storage.objects;
create policy "members upload post media" on storage.objects for insert to authenticated with check (bucket_id = 'post-media' and public.is_member(((storage.foldername(name))[1])::uuid));
drop policy if exists "owners delete post media" on storage.objects;
create policy "owners delete post media" on storage.objects for delete to authenticated using (bucket_id = 'post-media' and owner_id = auth.uid()::text);
drop policy if exists "group followers read post media" on storage.objects;
create policy "group followers read post media" on storage.objects for select to authenticated using (bucket_id = 'post-media' and exists (select 1 from public.groups g join public.group_follows f on f.group_id = g.id where f.user_id = auth.uid() and g.community_id = ((storage.foldername(name))[1])::uuid));
drop policy if exists "group followers upload post media" on storage.objects;
create policy "group followers upload post media" on storage.objects for insert to authenticated with check (bucket_id = 'post-media' and exists (select 1 from public.groups g join public.group_follows f on f.group_id = g.id where f.user_id = auth.uid() and g.community_id = ((storage.foldername(name))[1])::uuid));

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


-- ============================================================================
-- Verify after running:
--   select count(*) from public.states;               -- 37
--   select count(*) from public.lgas;                 -- 774
--   select l.state_name, count(*) from public.lgas l group by 1 order by 1;
--   select * from public.group_admins;                -- your admin email
-- ============================================================================


-- ============================================================================
-- MY STREET — COIN ECONOMY, MONETIZATION, BUSINESS PAYMENTS, WITHDRAWALS
-- Migration: 20261206000000_monetization_ledger.sql
--
-- RUN ORDER (SQL Editor):
--   1. install_full_backend.sql   (only if the app backend is not installed yet)
--   2. schema.sql                 (Nigeria-wide places + groups)
--   3. THIS FILE
--
-- This file is ADDITIVE and IDEMPOTENT. It never drops a table or a column and
-- never deletes data. Safe to run twice.
--
-- Money model
--   All coin amounts are numeric(18,2) — exact decimal in Postgres, not float.
--   Six buckets are kept apart and can never go negative:
--     purchased  coins bought with Paystack (never cash-withdrawable)
--     promo      promotional / bonus coins
--     available  released earnings (withdrawable)
--     locked     reward held until monetization is activated
--     pending    earned but still inside its hold window
--     reserved   withdrawn from available by a withdrawal request
--   Every movement writes an immutable row in public.coin_transactions with an
--   idempotency key, so a retried job or a duplicate webhook cannot pay twice.
--
-- Security
--   Clients can READ their own wallet and transactions. They cannot write any
--   balance: the wallet tables have no insert/update/delete policy for
--   `authenticated`, and every mutation goes through a SECURITY DEFINER
--   function that validates the caller. Profiles carry mirrored totals for
--   display and those columns are pinned by a trigger.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 0. Platform admin helper (used by every financial review function)
-- ----------------------------------------------------------------------------
create or replace function public.is_platform_admin()
returns boolean language plpgsql stable security definer set search_path = public as $$
declare _ok boolean := false;
begin
  if to_regclass('public.platform_owner') is not null then
    execute 'select exists (select 1 from public.platform_owner where user_id = $1)'
      into _ok using auth.uid();
  end if;

  if not coalesce(_ok, false) and to_regclass('public.user_roles') is not null then
    execute 'select exists (select 1 from public.user_roles where user_id = $1 and role::text in (''admin'',''owner''))'
      into _ok using auth.uid();
  end if;

  if not coalesce(_ok, false) and to_regprocedure('public.is_group_admin()') is not null then
    _ok := public.is_group_admin();
  end if;

  return coalesce(_ok, false);
end $$;
revoke all on function public.is_platform_admin() from public;
grant execute on function public.is_platform_admin() to authenticated;

-- ----------------------------------------------------------------------------
-- 1. Wallet (source of truth) + immutable ledger
-- ----------------------------------------------------------------------------
create table if not exists public.wallet_accounts (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  coins_purchased numeric(18,2) not null default 0 check (coins_purchased >= 0),
  coins_promo     numeric(18,2) not null default 0 check (coins_promo >= 0),
  coins_available numeric(18,2) not null default 0 check (coins_available >= 0),
  coins_locked    numeric(18,2) not null default 0 check (coins_locked >= 0),
  coins_pending   numeric(18,2) not null default 0 check (coins_pending >= 0),
  coins_reserved  numeric(18,2) not null default 0 check (coins_reserved >= 0),
  lifetime_earned numeric(18,2) not null default 0 check (lifetime_earned >= 0),
  coins_spent     numeric(18,2) not null default 0 check (coins_spent >= 0),
  coins_withdrawn numeric(18,2) not null default 0 check (coins_withdrawn >= 0),
  updated_at timestamptz not null default now()
);

grant select on public.wallet_accounts to authenticated;
grant all on public.wallet_accounts to service_role;
alter table public.wallet_accounts enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'wallet_accounts' and policyname = 'own wallet'
  ) then
    create policy "own wallet" on public.wallet_accounts
      for select to authenticated using (user_id = auth.uid() or public.is_platform_admin());
  end if;
end $$;

create table if not exists public.coin_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  bucket text not null check (bucket in ('purchased','promo','available','locked','pending','reserved','withdrawn','spent')),
  kind text not null,
  amount numeric(18,2) not null check (amount > 0),
  direction text not null check (direction in ('credit','debit')),
  balance_after numeric(18,2) not null default 0,
  status text not null default 'posted' check (status in ('posted','pending','settled','reversed')),
  reference text,
  idempotency_key text unique,
  description text not null default '',
  actor_id uuid,
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists coin_transactions_user_idx on public.coin_transactions (user_id, created_at desc);
alter table public.coin_transactions add column if not exists kind text not null default 'purchase';
create index if not exists coin_transactions_kind_idx on public.coin_transactions (kind, created_at desc);

grant select on public.coin_transactions to authenticated;
grant all on public.coin_transactions to service_role;
alter table public.coin_transactions enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'coin_transactions' and policyname = 'own coin transactions'
  ) then
    create policy "own coin transactions" on public.coin_transactions
      for select to authenticated using (user_id = auth.uid() or public.is_platform_admin());
  end if;
end $$;

-- Profile columns required by the specification, mirrored from the wallet.
alter table public.profiles add column if not exists is_monetized boolean not null default false;
alter table public.profiles add column if not exists monetized_at timestamptz;
alter table public.profiles add column if not exists coins_available numeric(18,2) not null default 0;
alter table public.profiles add column if not exists coins_locked numeric(18,2) not null default 0;
alter table public.profiles add column if not exists coins_pending numeric(18,2) not null default 0;
alter table public.profiles add column if not exists total_followers integer not null default 0;
alter table public.profiles add column if not exists active_followers integer not null default 0;
alter table public.profiles add column if not exists referral_code text;
alter table public.profiles add column if not exists referred_by uuid references public.profiles (id) on delete set null;
alter table public.profiles add column if not exists last_active_at timestamptz;

create unique index if not exists profiles_referral_code_key on public.profiles (lower(referral_code));

-- Referral codes are generated in the database so two phones cannot collide.
create or replace function public.make_referral_code()
returns text language plpgsql volatile as $$
declare _code text;
begin
  loop
    _code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
    exit when not exists (select 1 from public.profiles where lower(referral_code) = lower(_code));
  end loop;
  return _code;
end $$;

create or replace function public.profiles_default_referral()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.referral_code is null or btrim(new.referral_code) = '' then
    new.referral_code := public.make_referral_code();
  end if;
  return new;
end $$;

drop trigger if exists profiles_default_referral on public.profiles;
create trigger profiles_default_referral
  before insert on public.profiles
  for each row execute function public.profiles_default_referral();

/* A wallet row must be created AFTER the profile exists (foreign key). */
create or replace function public.profiles_open_wallet()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.wallet_accounts (user_id) values (new.id) on conflict (user_id) do nothing;
  return null;
end $$;

drop trigger if exists profiles_open_wallet on public.profiles;
create trigger profiles_open_wallet
  after insert on public.profiles
  for each row execute function public.profiles_open_wallet();

-- Every existing profile gets a code and a wallet.
update public.profiles set referral_code = public.make_referral_code()
 where referral_code is null or btrim(referral_code) = '';
insert into public.wallet_accounts (user_id)
select id from public.profiles on conflict (user_id) do nothing;

-- Clients may edit their profile, but never a financial column.
create or replace function public.guard_profile_finance()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_setting('my_street.finance', true), '') = 'on'
     or auth.uid() is null then
    return new;
  end if;

  new.is_monetized := old.is_monetized;
  new.monetized_at := old.monetized_at;
  new.coins_available := old.coins_available;
  new.coins_locked := old.coins_locked;
  new.coins_pending := old.coins_pending;
  new.total_followers := old.total_followers;
  new.active_followers := old.active_followers;
  new.referral_code := old.referral_code;
  new.referred_by := old.referred_by;
  return new;
end $$;

drop trigger if exists profiles_guard_finance on public.profiles;
create trigger profiles_guard_finance
  before update on public.profiles
  for each row execute function public.guard_profile_finance();

-- ----------------------------------------------------------------------------
-- 2. The single ledger primitive. Every coin movement goes through here.
-- ----------------------------------------------------------------------------
create or replace function public.ledger_apply(
  _user uuid,
  _bucket text,
  _delta numeric,
  _kind text,
  _idempotency text,
  _description text,
  _reference text default null,
  _status text default 'posted',
  _actor uuid default null,
  _meta jsonb default '{}'::jsonb
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  _id uuid;
  _col text;
  _balance numeric;
  _lifetime boolean := false;
begin
  if _user is null then raise exception 'A user is required'; end if;
  if _delta = 0 then return null; end if;

  if _idempotency is not null then
    select id into _id from public.coin_transactions where idempotency_key = _idempotency;
    if _id is not null then return _id; end if;
  end if;

  case _bucket
    when 'purchased' then _col := 'coins_purchased';
    when 'promo'     then _col := 'coins_promo';
    when 'available' then _col := 'coins_available';
    when 'locked'    then _col := 'coins_locked';
    when 'pending'   then _col := 'coins_pending';
    when 'reserved'  then _col := 'coins_reserved';
    when 'withdrawn' then _col := 'coins_withdrawn';
    when 'spent'     then _col := 'coins_spent';
    else raise exception 'Unknown coin bucket %', _bucket;
  end case;

  perform set_config('my_street.finance', 'on', true);

  insert into public.wallet_accounts (user_id) values (_user)
  on conflict (user_id) do nothing;

  perform 1 from public.wallet_accounts where user_id = _user for update;

  execute format(
    'update public.wallet_accounts set %I = %I + $1, updated_at = now() where user_id = $2',
    _col, _col
  ) using _delta, _user;

  execute format('select %I from public.wallet_accounts where user_id = $1', _col)
    into _balance using _user;

  if _balance < 0 then
    raise exception 'Not enough coins in %', _bucket;
  end if;

  if _bucket in ('available','locked') and _delta > 0 then
    _lifetime := true;
  end if;

  update public.wallet_accounts
     set lifetime_earned = lifetime_earned + case when _lifetime then _delta else 0 end
   where user_id = _user;

  insert into public.coin_transactions
    (user_id, bucket, kind, amount, direction, balance_after, status, reference,
     idempotency_key, description, actor_id, meta)
  values
    (_user, _bucket, _kind, abs(_delta), case when _delta > 0 then 'credit' else 'debit' end,
     _balance, coalesce(_status, 'posted'), _reference, _idempotency,
     coalesce(_description, ''), _actor, coalesce(_meta, '{}'::jsonb))
  returning id into _id;

  update public.profiles p
     set coins_available = w.coins_available,
         coins_locked = w.coins_locked,
         coins_pending = w.coins_pending
    from public.wallet_accounts w
   where w.user_id = p.id and p.id = _user;

  return _id;
end $$;
revoke all on function public.ledger_apply(uuid,text,numeric,text,text,text,text,text,uuid,jsonb) from public;

-- Spend coins: purchased first, then promo, then released earnings.
create or replace function public.spend_coins(
  _user uuid,
  _amount numeric,
  _kind text,
  _idempotency text,
  _description text,
  _reference text default null,
  _actor uuid default null,
  _meta jsonb default '{}'::jsonb
) returns numeric
language plpgsql security definer set search_path = public as $$
declare
  _need numeric := round(_amount, 2);
  _take numeric;
  _wa public.wallet_accounts;
begin
  if _need is null or _need <= 0 then raise exception 'Invalid amount'; end if;
  /* The ':s' row is the "spent" marker written last by every completed spend. */
  if _idempotency is not null and exists (
    select 1 from public.coin_transactions where idempotency_key = _idempotency || ':s'
  ) then
    return 0;
  end if;

  insert into public.wallet_accounts (user_id) values (_user)
  on conflict (user_id) do nothing;
  select * into _wa from public.wallet_accounts where user_id = _user for update;

  if (_wa.coins_purchased + _wa.coins_promo + _wa.coins_available) < _need then
    raise exception 'Not enough coins. You need % coins.', _need;
  end if;

  _take := least(_wa.coins_purchased, _need);
  if _take > 0 then
    perform public.ledger_apply(_user, 'purchased', -_take, _kind, _idempotency || ':p', _description, _reference, 'posted', _actor, _meta);
    _need := _need - _take;
  end if;

  if _need > 0 then
    _take := least(_wa.coins_promo, _need);
    if _take > 0 then
      perform public.ledger_apply(_user, 'promo', -_take, _kind, _idempotency || ':b', _description, _reference, 'posted', _actor, _meta);
      _need := _need - _take;
    end if;
  end if;

  if _need > 0 then
    perform public.ledger_apply(_user, 'available', -_need, _kind, _idempotency || ':a', _description, _reference, 'posted', _actor, _meta);
  end if;

  perform public.ledger_apply(_user, 'spent', round(_amount, 2), _kind, _idempotency || ':s', _description, _reference, 'posted', _actor, _meta);

  return round(_amount, 2);
end $$;
revoke all on function public.spend_coins(uuid,numeric,text,text,text,text,uuid,jsonb) from public;

-- ----------------------------------------------------------------------------
-- 3. User follows (needed for follower rewards)
-- ----------------------------------------------------------------------------
create table if not exists public.user_follows (
  follower_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  following_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower_id, following_id),
  constraint user_follows_not_self check (follower_id <> following_id)
);

create index if not exists user_follows_following_idx on public.user_follows (following_id);

grant select, insert, delete on public.user_follows to authenticated;
grant all on public.user_follows to service_role;
alter table public.user_follows enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'user_follows' and policyname = 'read user follows'
  ) then
    create policy "read user follows" on public.user_follows for select to authenticated using (true);
  end if;
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'user_follows' and policyname = 'follow a user'
  ) then
    create policy "follow a user" on public.user_follows for insert to authenticated
      with check (follower_id = auth.uid() and follower_id <> following_id);
  end if;
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'user_follows' and policyname = 'unfollow a user'
  ) then
    create policy "unfollow a user" on public.user_follows for delete to authenticated
      using (follower_id = auth.uid());
  end if;
end $$;

create or replace function public.user_follows_count()
returns trigger language plpgsql security definer set search_path = public as $$
declare _target uuid;
begin
  if tg_op = 'DELETE' then _target := old.following_id; else _target := new.following_id; end if;
  perform set_config('my_street.finance', 'on', true);
  update public.profiles
     set total_followers = (select count(*) from public.user_follows where following_id = _target)
   where id = _target;
  return null;
end $$;

drop trigger if exists user_follows_count on public.user_follows;
create trigger user_follows_count
  after insert or delete on public.user_follows
  for each row execute function public.user_follows_count();

-- Called by the app whenever a signed-in user opens it: powers "active follower".
create or replace function public.touch_activity()
returns void language sql security definer set search_path = public as $$
  update public.profiles set last_active_at = now() where id = auth.uid();
$$;
revoke all on function public.touch_activity() from public;
grant execute on function public.touch_activity() to authenticated;

-- ----------------------------------------------------------------------------
-- 4. Referrals
-- ----------------------------------------------------------------------------
create table if not exists public.referrals (
  id uuid primary key default gen_random_uuid(),
  inviter_id uuid not null references public.profiles (id) on delete cascade,
  invitee_id uuid not null unique references public.profiles (id) on delete cascade,
  code text not null,
  status text not null default 'pending' check (status in ('pending','rewarded','rejected')),
  inviter_reward numeric(18,2) not null default 5,
  invitee_reward numeric(18,2) not null default 2,
  rewarded_at timestamptz,
  created_at timestamptz not null default now(),
  constraint referrals_not_self check (inviter_id <> invitee_id)
);

create index if not exists referrals_inviter_idx on public.referrals (inviter_id, created_at desc);

grant select on public.referrals to authenticated;
grant all on public.referrals to service_role;
alter table public.referrals enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'referrals' and policyname = 'own referrals'
  ) then
    create policy "own referrals" on public.referrals for select to authenticated
      using (inviter_id = auth.uid() or invitee_id = auth.uid() or public.is_platform_admin());
  end if;
end $$;

/*
 * Attach the caller to the person who invited them. Rewards are only paid when
 * the invitee's email is confirmed, and only once. Both rewards are LOCKED
 * until each account activates monetization.
 */
create or replace function public.apply_referral(_code text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  _me uuid := auth.uid();
  _inviter uuid;
  _confirmed timestamptz;
begin
  if _me is null then raise exception 'Sign in first'; end if;
  if exists (select 1 from public.referrals where invitee_id = _me) then
    return jsonb_build_object('ok', false, 'reason', 'already_referred');
  end if;

  select id into _inviter from public.profiles
   where lower(referral_code) = lower(btrim(_code)) limit 1;

  if _inviter is null then return jsonb_build_object('ok', false, 'reason', 'unknown_code'); end if;
  if _inviter = _me then return jsonb_build_object('ok', false, 'reason', 'self_referral'); end if;

  if to_regclass('auth.users') is not null then
    execute 'select email_confirmed_at from auth.users where id = $1' into _confirmed using _me;
  end if;

  insert into public.referrals (inviter_id, invitee_id, code, status)
  values (_inviter, _me, upper(btrim(_code)), 'pending');

  update public.profiles set referred_by = _inviter where id = _me;

  if _confirmed is null then
    return jsonb_build_object('ok', true, 'status', 'pending');
  end if;

  return public.grant_referral_rewards(_me);
end $$;
revoke all on function public.apply_referral(text) from public;
grant execute on function public.apply_referral(text) to authenticated;

create or replace function public.grant_referral_rewards(_invitee uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _ref public.referrals;
begin
  select * into _ref from public.referrals
   where invitee_id = _invitee and status = 'pending' for update;
  if _ref.id is null then return jsonb_build_object('ok', false, 'reason', 'nothing_pending'); end if;

  perform public.ledger_apply(_ref.inviter_id, 'locked', _ref.inviter_reward, 'referral_reward',
    'referral:inviter:' || _ref.id, 'Referral reward for an invited neighbour', _ref.id::text);
  perform public.ledger_apply(_ref.invitee_id, 'locked', _ref.invitee_reward, 'referral_reward',
    'referral:invitee:' || _ref.id, 'Welcome reward for joining through an invitation', _ref.id::text);

  update public.referrals set status = 'rewarded', rewarded_at = now() where id = _ref.id;

  insert into public.notifications (user_id, kind, title, body)
  values (_ref.inviter_id, 'referral_reward', 'Referral reward',
          _ref.inviter_reward || ' coins are locked in your wallet until you activate monetization.')
  on conflict do nothing;

  return jsonb_build_object('ok', true, 'status', 'rewarded');
end $$;
revoke all on function public.grant_referral_rewards(uuid) from public;

-- ----------------------------------------------------------------------------
-- 5. Monetization activation (50 coins, once)
-- ----------------------------------------------------------------------------
create or replace function public.activate_monetization()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  _me uuid := auth.uid();
  _profile public.profiles;
  _locked numeric;
begin
  if _me is null then raise exception 'Sign in first'; end if;

  select * into _profile from public.profiles where id = _me for update;
  if _profile.is_monetized then
    return jsonb_build_object('ok', false, 'reason', 'already_monetized');
  end if;

  perform public.spend_coins(_me, 50, 'monetization_fee', 'monetization:' || _me,
    'One-time monetization activation', null, _me);

  select coins_locked into _locked from public.wallet_accounts where user_id = _me;

  perform set_config('my_street.finance', 'on', true);
  update public.profiles set is_monetized = true, monetized_at = now() where id = _me;

  if coalesce(_locked, 0) > 0 then
    perform public.ledger_apply(_me, 'locked', -_locked, 'monetization_release',
      'monetization-release:' || _me, 'Locked rewards released after activation');
    perform public.ledger_apply(_me, 'available', _locked, 'monetization_release',
      'monetization-release-in:' || _me, 'Locked rewards released after activation');
  end if;

  insert into public.notifications (user_id, kind, title, body)
  values (_me, 'monetization', 'Monetization active',
          'Your wallet is open. Locked rewards were released to your available balance.');

  return jsonb_build_object('ok', true, 'released', coalesce(_locked, 0));
end $$;
revoke all on function public.activate_monetization() from public;
grant execute on function public.activate_monetization() to authenticated;

create or replace function public.wallet_summary()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare _wa public.wallet_accounts; _p public.profiles;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  select * into _wa from public.wallet_accounts where user_id = auth.uid();
  select * into _p from public.profiles where id = auth.uid();

  return jsonb_build_object(
    'purchased', coalesce(_wa.coins_purchased, 0),
    'promo', coalesce(_wa.coins_promo, 0),
    'available', coalesce(_wa.coins_available, 0),
    'locked', coalesce(_wa.coins_locked, 0),
    'pending', coalesce(_wa.coins_pending, 0),
    'reserved', coalesce(_wa.coins_reserved, 0),
    'lifetime_earned', coalesce(_wa.lifetime_earned, 0),
    'spent', coalesce(_wa.coins_spent, 0),
    'withdrawn', coalesce(_wa.coins_withdrawn, 0),
    'is_monetized', coalesce(_p.is_monetized, false),
    'referral_code', _p.referral_code,
    'total_followers', coalesce(_p.total_followers, 0),
    'active_followers', coalesce(_p.active_followers, 0)
  );
end $$;
revoke all on function public.wallet_summary() from public;
grant execute on function public.wallet_summary() to authenticated;

-- ----------------------------------------------------------------------------
-- 6. Post engagement events + daily settlement
-- ----------------------------------------------------------------------------
create table if not exists public.post_events (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts (id) on delete cascade,
  owner_id uuid not null references public.profiles (id) on delete cascade,
  actor_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('view','like','comment','share')),
  event_day date not null default current_date,
  dedupe text not null,
  created_at timestamptz not null default now(),
  constraint post_events_not_self check (owner_id <> actor_id)
);

create unique index if not exists post_events_dedupe_key on public.post_events (dedupe);
alter table public.post_events add column if not exists kind text not null default 'view';
create index if not exists post_events_day_idx on public.post_events (event_day, kind);
create index if not exists post_events_owner_idx on public.post_events (owner_id, event_day);

grant select on public.post_events to authenticated;
grant all on public.post_events to service_role;
alter table public.post_events enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'post_events' and policyname = 'own post events'
  ) then
    create policy "own post events" on public.post_events for select to authenticated
      using (owner_id = auth.uid());
  end if;
end $$;

create or replace function public.record_post_event(_post uuid, _kind text, _dedupe_extra text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  _me uuid := auth.uid();
  _owner uuid;
  _today date := current_date;
  _key text;
  _count integer;
begin
  if _me is null then raise exception 'Sign in first'; end if;
  if _kind not in ('view','like','comment','share') then raise exception 'Unknown event'; end if;

  select author_id into _owner from public.posts where id = _post and hidden = false;
  if _owner is null then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;
  if _owner = _me then return jsonb_build_object('ok', false, 'reason', 'self'); end if;

  if _kind = 'view' then
    _key := 'view:' || _post || ':' || _me || ':' || _today;
  elsif _kind = 'like' then
    _key := 'like:' || _post || ':' || _me;
  elsif _kind = 'share' then
    _key := 'share:' || _post || ':' || _me || ':' || coalesce(_dedupe_extra, _today::text);
  else
    _key := 'comment:' || _post || ':' || _me || ':' || coalesce(_dedupe_extra, gen_random_uuid()::text);
  end if;

  if exists (select 1 from public.post_events where dedupe = _key) then
    return jsonb_build_object('ok', false, 'reason', 'duplicate');
  end if;

  if _kind = 'comment' then
    select count(*) into _count from public.post_events
     where post_id = _post and actor_id = _me and kind = 'comment' and event_day = _today;
    if _count >= 3 then return jsonb_build_object('ok', false, 'reason', 'daily_cap'); end if;
  end if;

  insert into public.post_events (post_id, owner_id, actor_id, kind, event_day, dedupe)
  values (_post, _owner, _me, _kind, _today, _key);

  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.record_post_event(uuid,text,text) from public;
grant execute on function public.record_post_event(uuid,text,text) to authenticated;

-- Reactions and comments feed the same event stream automatically.
create or replace function public.reactions_record_event()
returns trigger language plpgsql security definer set search_path = public as $$
declare _owner uuid;
begin
  select author_id into _owner from public.posts where id = new.post_id;
  if _owner is not null and _owner <> new.user_id then
    insert into public.post_events (post_id, owner_id, actor_id, kind, dedupe)
    values (new.post_id, _owner, new.user_id, 'like', 'like:' || new.post_id || ':' || new.user_id)
    on conflict (dedupe) do nothing;
  end if;
  return null;
end $$;

drop trigger if exists reactions_record_event on public.reactions;
create trigger reactions_record_event
  after insert on public.reactions
  for each row execute function public.reactions_record_event();

create or replace function public.comments_record_event()
returns trigger language plpgsql security definer set search_path = public as $$
declare _owner uuid; _count integer;
begin
  select author_id into _owner from public.posts where id = new.post_id;
  if _owner is null or _owner = new.author_id then return null; end if;

  select count(*) into _count from public.post_events
   where post_id = new.post_id and actor_id = new.author_id
     and kind = 'comment' and event_day = current_date;
  if _count >= 3 then return null; end if;

  insert into public.post_events (post_id, owner_id, actor_id, kind, dedupe)
  values (new.post_id, _owner, new.author_id, 'comment', 'comment:' || new.id)
  on conflict (dedupe) do nothing;
  return null;
end $$;

drop trigger if exists comments_record_event on public.comments;
create trigger comments_record_event
  after insert on public.comments
  for each row execute function public.comments_record_event();

create table if not exists public.post_earnings (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts (id) on delete cascade,
  owner_id uuid not null references public.profiles (id) on delete cascade,
  event_day date not null,
  views integer not null default 0,
  likes integer not null default 0,
  comments integer not null default 0,
  shares integer not null default 0,
  raw_total numeric(18,4) not null default 0,
  amount numeric(18,2) not null default 0,
  status text not null default 'pending' check (status in ('pending','available','paid')),
  release_at timestamptz not null default (now() + interval '3 days'),
  settled_at timestamptz not null default now(),
  unique (post_id, event_day)
);

create index if not exists post_earnings_owner_idx on public.post_earnings (owner_id, event_day desc);
create index if not exists post_earnings_release_idx on public.post_earnings (status, release_at);

grant select on public.post_earnings to authenticated;
grant all on public.post_earnings to service_role;
alter table public.post_earnings enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'post_earnings' and policyname = 'own post earnings'
  ) then
    create policy "own post earnings" on public.post_earnings for select to authenticated
      using (owner_id = auth.uid() or public.is_platform_admin());
  end if;
end $$;

create or replace function public.settle_post_earnings(_day date default (current_date - 1))
returns jsonb language plpgsql security definer set search_path = public as $$
declare _row record; _settled integer := 0;
begin
  for _row in
    select post_id, owner_id,
           count(*) filter (where kind = 'view') as views,
           count(*) filter (where kind = 'like') as likes,
           count(*) filter (where kind = 'comment') as comments,
           count(*) filter (where kind = 'share') as shares
      from public.post_events
     where event_day = _day
     group by post_id, owner_id
  loop
    continue when exists (
      select 1 from public.post_earnings where post_id = _row.post_id and event_day = _day
    );

    insert into public.post_earnings
      (post_id, owner_id, event_day, views, likes, comments, shares, raw_total, amount, status, release_at)
    values (
      _row.post_id, _row.owner_id, _day, _row.views, _row.likes, _row.comments, _row.shares,
      round(_row.views * 0.03 + _row.likes * 0.01 + _row.comments * 0.02 + _row.shares * 0.04, 4),
      floor(round(_row.views * 0.03 + _row.likes * 0.01 + _row.comments * 0.02 + _row.shares * 0.04, 4)),
      'pending', now() + interval '3 days'
    );

    perform public.ledger_apply(
      _row.owner_id, 'pending',
      floor(round(_row.views * 0.03 + _row.likes * 0.01 + _row.comments * 0.02 + _row.shares * 0.04, 4)),
      'post_earning', 'post-earning:' || _row.post_id || ':' || _day,
      'Post engagement for ' || _day, _row.post_id::text
    );

    _settled := _settled + 1;
  end loop;

  return jsonb_build_object('day', _day, 'settled', _settled);
end $$;
revoke all on function public.settle_post_earnings(date) from public;

create or replace function public.release_due_earnings()
returns jsonb language plpgsql security definer set search_path = public as $$
declare _row record; _released integer := 0; _amount numeric;
begin
  for _row in
    select * from public.post_earnings
     where status = 'pending' and release_at <= now() for update
  loop
    update public.post_earnings set status = 'available' where id = _row.id;

    perform public.ledger_apply(_row.owner_id, 'pending', -_row.amount, 'earning_release',
      'release-out:' || _row.id, 'Release of post earnings', _row.post_id::text);
    perform public.ledger_apply(_row.owner_id, 'available', _row.amount, 'earning_release',
      'release-in:' || _row.id, 'Release of post earnings', _row.post_id::text);

    _released := _released + 1;
  end loop;

  for _row in
    select * from public.group_earnings
     where status = 'pending' and release_at <= now() for update
  loop
    _amount := _row.amount;
    update public.group_earnings set status = 'available' where id = _row.id;

    perform public.ledger_apply(_row.owner_id, 'pending', -_amount, 'earning_release',
      'release-group-out:' || _row.id, 'Release of group earnings', _row.group_id::text);
    perform public.ledger_apply(_row.owner_id, 'available', _amount, 'earning_release',
      'release-group-in:' || _row.id, 'Release of group earnings', _row.group_id::text);

    _released := _released + 1;
  end loop;

  for _row in
    select * from public.follower_rewards
     where status = 'pending' and release_at <= now() for update
  loop
    _amount := _row.reward;
    update public.follower_rewards set status = 'available' where id = _row.id;

    perform public.ledger_apply(_row.user_id, 'pending', -_amount, 'earning_release',
      'release-follower-out:' || _row.id, 'Release of follower reward', _row.month::text);
    perform public.ledger_apply(_row.user_id, 'available', _amount, 'earning_release',
      'release-follower-in:' || _row.id, 'Release of follower reward', _row.month::text);

    _released := _released + 1;
  end loop;

  return jsonb_build_object('released', _released);
end $$;
revoke all on function public.release_due_earnings() from public;

-- ----------------------------------------------------------------------------
-- 7. Monthly follower rewards
-- ----------------------------------------------------------------------------
create table if not exists public.follower_rewards (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  month date not null,
  total_followers integer not null default 0,
  active_followers integer not null default 0,
  ratio numeric(6,4) not null default 0,
  reward numeric(18,2) not null default 0,
  status text not null default 'pending' check (status in ('pending','available','paid','zero')),
  release_at timestamptz not null default (now() + interval '3 days'),
  created_at timestamptz not null default now(),
  unique (user_id, month),
  constraint follower_rewards_month_start check (date_trunc('month', month) = month::timestamp)
);

grant select on public.follower_rewards to authenticated;
grant all on public.follower_rewards to service_role;
alter table public.follower_rewards enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'follower_rewards' and policyname = 'own follower rewards'
  ) then
    create policy "own follower rewards" on public.follower_rewards for select to authenticated
      using (user_id = auth.uid() or public.is_platform_admin());
  end if;
end $$;

create or replace function public.settle_follower_rewards(_month date default date_trunc('month', current_date - interval '1 month')::date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  _start date := date_trunc('month', _month)::date;
  _end date := (date_trunc('month', _month) + interval '1 month')::date;
  _row record; _reward numeric; _ratio numeric; _paid integer := 0;
begin
  for _row in
    select p.id,
           count(f.follower_id) as total,
           count(f.follower_id) filter (
             where fp.last_active_at >= _start and fp.last_active_at < _end
           ) as active
      from public.profiles p
      left join public.user_follows f on f.following_id = p.id
      left join public.profiles fp on fp.id = f.follower_id
     group by p.id
    having count(f.follower_id) > 0
  loop
    continue when exists (
      select 1 from public.follower_rewards where user_id = _row.id and month = _start
    );

    _ratio := case when _row.total > 0 then round(_row.active::numeric / _row.total, 4) else 0 end;
    _reward := case when _ratio >= 0.5 then floor(_row.total * 0.05) else 0 end;

    update public.profiles set active_followers = _row.active where id = _row.id;

    insert into public.follower_rewards
      (user_id, month, total_followers, active_followers, ratio, reward, status, release_at)
    values (_row.id, _start, _row.total, _row.active, _ratio, _reward,
            case when _reward > 0 then 'pending' else 'zero' end, now() + interval '3 days');

    if _reward > 0 then
      perform public.ledger_apply(_row.id, 'pending', _reward, 'follower_reward',
        'follower-reward:' || _row.id || ':' || _start,
        'Monthly follower reward for ' || to_char(_start, 'Mon YYYY'), _start::text);
      _paid := _paid + 1;
    end if;
  end loop;

  return jsonb_build_object('month', _start, 'paid', _paid);
end $$;
revoke all on function public.settle_follower_rewards(date) from public;

-- ----------------------------------------------------------------------------
-- 8. Group monetization: visits, qualification, earnings
-- ----------------------------------------------------------------------------

-- Part 4 of the specification adds Football groups alongside street/LGA/state.
-- Widen the type check without touching existing rows.
alter table public.groups drop constraint if exists groups_type_check;
alter table public.groups add constraint groups_type_check
  check (type in ('street', 'lga', 'state', 'football'));

alter table public.groups add column if not exists group_monetized boolean not null default false;
alter table public.groups add column if not exists monetized_at timestamptz;
alter table public.groups add column if not exists total_visits integer not null default 0;
alter table public.groups add column if not exists visits_this_month integer not null default 0;
alter table public.groups add column if not exists verified_business_count integer not null default 0;
alter table public.groups add column if not exists monetization_fee_paid boolean not null default false;
alter table public.groups add column if not exists group_type text;

create index if not exists groups_monetized_idx on public.groups (group_monetized) where group_monetized;

/*
 * Football groups are based on a club, not a place, so two of them may share a
 * state. The one-per-place rule is kept for the three place types.
 */
drop index if exists public.groups_one_per_place;
create unique index if not exists groups_one_per_place
  on public.groups (
    (type),
    (case when type = 'football' then lower(name) else '' end),
    (lower(state_name)), (lower(lga_name)), (lower(street_name))
  )
  where status <> 'rejected';

/* Extend the existing group guard so a football group can be created. */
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

-- Keep verified_business_count honest.
create or replace function public.recount_group_businesses()
returns trigger language plpgsql security definer set search_path = public as $$
declare _group uuid;
begin
  if tg_op = 'DELETE' then _group := old.group_id; else _group := new.group_id; end if;
  if _group is null then return null; end if;
  update public.groups g
     set verified_business_count = (
       select count(*) from public.businesses b
        where b.group_id = _group and b.verification_status = 'verified'
     )
   where g.id = _group;
  return null;
end $$;

do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'businesses' and column_name = 'group_id'
  ) then
    alter table public.businesses
      add column group_id uuid references public.groups (id) on delete set null;
    create index businesses_group_idx on public.businesses (group_id);
  end if;
end $$;

drop trigger if exists businesses_recount_group on public.businesses;
create trigger businesses_recount_group
  after insert or update or delete on public.businesses
  for each row execute function public.recount_group_businesses();

update public.groups g
   set verified_business_count = (
     select count(*) from public.businesses b
      where b.group_id = g.id and b.verification_status = 'verified'
   );

create table if not exists public.group_visits (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  visit_day date not null default current_date,
  seconds integer not null default 0,
  qualified boolean not null default false,
  created_at timestamptz not null default now(),
  unique (group_id, user_id, visit_day)
);

create index if not exists group_visits_day_idx on public.group_visits (group_id, visit_day) where qualified;

grant select on public.group_visits to authenticated;
grant all on public.group_visits to service_role;
alter table public.group_visits enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'group_visits' and policyname = 'own group visits'
  ) then
    create policy "own group visits" on public.group_visits for select to authenticated
      using (user_id = auth.uid() or public.is_platform_admin());
  end if;
end $$;

/*
 * One qualifying visit per user per group per day. A visit qualifies when the
 * viewer is a member of the group for more than 24 hours, is not the group
 * creator, and has engaged for more than 30 seconds.
 */
create or replace function public.record_group_visit(_group uuid, _seconds integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  _me uuid := auth.uid();
  _creator uuid;
  _member_since timestamptz;
  _qualified boolean := false;
  _existing public.group_visits;
begin
  if _me is null then raise exception 'Sign in first'; end if;

  select created_by into _creator from public.groups where id = _group;
  if _creator is null then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;

  select created_at into _member_since from public.group_follows
   where group_id = _group and user_id = _me;

  if _member_since is not null
     and _member_since < now() - interval '24 hours'
     and _creator <> _me
     and coalesce(_seconds, 0) > 30 then
    _qualified := true;
  end if;

  select * into _existing from public.group_visits
   where group_id = _group and user_id = _me and visit_day = current_date;

  update public.group_visits
     set seconds = greatest(seconds, coalesce(_seconds, 0)),
         qualified = qualified or _qualified
   where group_id = _group and user_id = _me and visit_day = current_date;

  if _existing.id is null then
    insert into public.group_visits (group_id, user_id, visit_day, seconds, qualified)
    values (_group, _me, current_date, greatest(coalesce(_seconds, 0), 0), _qualified);
  end if;

  if _qualified and not coalesce(_existing.qualified, false) then
    update public.groups
       set total_visits = total_visits + 1,
           visits_this_month = visits_this_month + 1
     where id = _group;
  end if;

  return jsonb_build_object('ok', true, 'qualified', _qualified);
end $$;
revoke all on function public.record_group_visit(uuid,integer) from public;
grant execute on function public.record_group_visit(uuid,integer) to authenticated;

create or replace function public.qualify_group(_group uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  _g public.groups;
  _age integer;
  _missing text[] := '{}';
begin
  select * into _g from public.groups where id = _group;
  if _g.id is null then return jsonb_build_object('ok', false, 'missing', array['group']); end if;

  _age := floor(extract(epoch from (now() - _g.created_at)) / 86400)::integer;

  if _g.type = 'football' then
    if _age < 30 then _missing := _missing || '30 days old'; end if;
    if _g.total_visits < 10000 then _missing := _missing || '10,000 lifetime visits'; end if;
  elsif _g.type = 'street' then
    if _g.verified_business_count < 2 then _missing := _missing || '2 verified businesses'; end if;
    if _g.visits_this_month < 100 then _missing := _missing || '100 qualifying visits this month'; end if;
  elsif _g.type = 'lga' then
    if _g.verified_business_count < 10 then _missing := _missing || '10 verified businesses'; end if;
    if _g.total_visits < 1000 then _missing := _missing || '1,000 lifetime visits'; end if;
  elsif _g.type = 'state' then
    if _g.verified_business_count < 20 then _missing := _missing || '20 verified businesses'; end if;
    if _g.total_visits < 10000 then _missing := _missing || '10,000 lifetime visits'; end if;
    if _age < 30 then _missing := _missing || '30 days old'; end if;
  else
    _missing := _missing || 'a supported group type';
  end if;

  return jsonb_build_object(
    'ok', coalesce(array_length(_missing, 1), 0) = 0,
    'type', _g.type,
    'age_days', _age,
    'total_visits', _g.total_visits,
    'visits_this_month', _g.visits_this_month,
    'verified_business_count', _g.verified_business_count,
    'monetized', _g.group_monetized,
    'fee_paid', _g.monetization_fee_paid,
    'missing', to_jsonb(_missing)
  );
end $$;
revoke all on function public.qualify_group(uuid) from public;
grant execute on function public.qualify_group(uuid) to authenticated;

create table if not exists public.group_earnings (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups (id) on delete cascade,
  owner_id uuid not null references public.profiles (id) on delete cascade,
  period_type text not null check (period_type in ('daily','weekly')),
  period_start date not null,
  visits integer not null default 0,
  amount numeric(18,2) not null default 0,
  status text not null default 'pending' check (status in ('pending','available','paid','zero')),
  release_at timestamptz not null default (now() + interval '3 days'),
  created_at timestamptz not null default now(),
  unique (group_id, period_type, period_start)
);

create index if not exists group_earnings_owner_idx on public.group_earnings (owner_id, period_start desc);

grant select on public.group_earnings to authenticated;
grant all on public.group_earnings to service_role;
alter table public.group_earnings enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'group_earnings' and policyname = 'own group earnings'
  ) then
    create policy "own group earnings" on public.group_earnings for select to authenticated
      using (owner_id = auth.uid() or public.is_platform_admin());
  end if;
end $$;

create or replace function public.pay_group_activation(_group uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _g public.groups;
begin
  select * into _g from public.groups where id = _group;
  if _g.id is null then raise exception 'Group not found'; end if;
  if _g.created_by <> auth.uid() then raise exception 'Only the group administrator can do that'; end if;
  if _g.monetization_fee_paid then return jsonb_build_object('ok', false, 'reason', 'already_paid'); end if;
  if _g.type not in ('football','state') then
    raise exception 'This group type has no activation fee';
  end if;

  perform public.spend_coins(_g.created_by, 100, 'group_activation_fee',
    'group-fee:' || _group, 'Group monetization activation', _group::text, _g.created_by);

  update public.groups set monetization_fee_paid = true where id = _group;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.pay_group_activation(uuid) from public;
grant execute on function public.pay_group_activation(uuid) to authenticated;

/*
 * Turn monetization ON for a group. Football and State groups must have paid
 * the one-time 100-coin activation fee; every type must meet its qualification
 * requirements first. Only the group administrator may call it.
 */
create or replace function public.activate_group_monetization(_group uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _g public.groups; _q jsonb;
begin
  select * into _g from public.groups where id = _group;
  if _g.id is null then raise exception 'Group not found'; end if;
  if _g.created_by <> auth.uid() then raise exception 'Only the group administrator can do that'; end if;
  if _g.group_monetized then return jsonb_build_object('ok', false, 'reason', 'already_active'); end if;

  _q := public.qualify_group(_group);
  if not coalesce((_q->>'ok')::boolean, false) then
    return jsonb_build_object('ok', false, 'reason', 'not_qualified', 'missing', _q->'missing');
  end if;

  if _g.type in ('football','state') and not _g.monetization_fee_paid then
    return jsonb_build_object('ok', false, 'reason', 'fee_required');
  end if;

  update public.groups set group_monetized = true, monetized_at = now() where id = _group;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.activate_group_monetization(uuid) from public;
grant execute on function public.activate_group_monetization(uuid) to authenticated;

create or replace function public.settle_daily_group_earnings(_day date default (current_date - 1))
returns jsonb language plpgsql security definer set search_path = public as $$
declare _row record; _amount numeric; _paid integer := 0;
begin
  for _row in
    select g.id, g.created_by, count(v.id) as visits
      from public.groups g
      join public.group_visits v on v.group_id = g.id and v.visit_day = _day and v.qualified
     where g.group_monetized and g.type in ('football','lga','state')
     group by g.id, g.created_by
  loop
    continue when exists (
      select 1 from public.group_earnings
      where group_id = _row.id and period_type = 'daily' and period_start = _day
    );

    _amount := floor(_row.visits * 0.10);

    insert into public.group_earnings
      (group_id, owner_id, period_type, period_start, visits, amount, status, release_at)
    values (_row.id, _row.created_by, 'daily', _day, _row.visits, _amount,
            case when _amount > 0 then 'pending' else 'zero' end, now() + interval '3 days');

    if _amount > 0 then
      perform public.ledger_apply(_row.created_by, 'pending', _amount, 'group_earning',
        'group-earning-daily:' || _row.id || ':' || _day,
        'Group visits for ' || _day, _row.id::text);
      _paid := _paid + 1;
    end if;
  end loop;

  return jsonb_build_object('day', _day, 'paid', _paid);
end $$;
revoke all on function public.settle_daily_group_earnings(date) from public;

create or replace function public.settle_weekly_street_rewards(_week_start date default (date_trunc('week', current_date - interval '1 week'))::date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  _row record;
  _month_total numeric;
  _amount numeric;
  _paid integer := 0;
begin
  for _row in
    select g.id, g.created_by, count(v.id) as visits
      from public.groups g
      join public.group_visits v on v.group_id = g.id
       and v.visit_day between _week_start and _week_start + 6
       and v.qualified
     where g.group_monetized and g.type = 'street' and g.visits_this_month >= 100
     group by g.id, g.created_by
  loop
    continue when exists (
      select 1 from public.group_earnings
      where group_id = _row.id and period_type = 'weekly' and period_start = _week_start
    );

    select coalesce(sum(amount), 0) into _month_total
      from public.group_earnings
     where group_id = _row.id and period_type = 'weekly'
       and date_trunc('month', period_start) = date_trunc('month', _week_start);

    _amount := least(5, greatest(0, 20 - _month_total));

    insert into public.group_earnings
      (group_id, owner_id, period_type, period_start, visits, amount, status, release_at)
    values (_row.id, _row.created_by, 'weekly', _week_start, _row.visits, _amount,
            case when _amount > 0 then 'pending' else 'zero' end, now() + interval '3 days');

    if _amount > 0 then
      perform public.ledger_apply(_row.created_by, 'pending', _amount, 'group_earning',
        'group-earning-weekly:' || _row.id || ':' || _week_start,
        'Street group week starting ' || _week_start, _row.id::text);
      _paid := _paid + 1;
    end if;
  end loop;

  return jsonb_build_object('week', _week_start, 'paid', _paid);
end $$;
revoke all on function public.settle_weekly_street_rewards(date) from public;

create or replace function public.group_dashboard(_group uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare _g public.groups; _today numeric; _month numeric; _pending numeric; _lifetime numeric;
begin
  select * into _g from public.groups where id = _group;
  if _g.id is null then raise exception 'Group not found'; end if;
  if _g.created_by <> auth.uid() and not public.is_platform_admin() then
    raise exception 'Not allowed';
  end if;

  select coalesce(sum(amount) filter (where period_start = current_date), 0),
         coalesce(sum(amount) filter (where date_trunc('month', period_start) = date_trunc('month', current_date)), 0),
         coalesce(sum(amount) filter (where status = 'pending'), 0),
         coalesce(sum(amount), 0)
    into _today, _month, _pending, _lifetime
    from public.group_earnings where group_id = _group;

  return public.qualify_group(_group) || jsonb_build_object(
    'today_earnings', _today,
    'month_earnings', _month,
    'pending_earnings', _pending,
    'lifetime_earnings', _lifetime
  );
end $$;
revoke all on function public.group_dashboard(uuid) from public;
grant execute on function public.group_dashboard(uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- 9. Business fees: verification, map listing, group pins, sponsorship
-- ----------------------------------------------------------------------------
create table if not exists public.business_fees (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  owner_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('verification','listing','pin','sponsorship')),
  amount numeric(18,2) not null,
  group_id uuid references public.groups (id) on delete set null,
  days integer,
  status text not null default 'active' check (status in ('pending','active','expired','refunded')),
  starts_at timestamptz not null default now(),
  expires_at timestamptz,
  reference text,
  created_at timestamptz not null default now()
);

alter table public.business_fees add column if not exists kind text not null default 'verification';
create index if not exists business_fees_business_idx on public.business_fees (business_id, kind, created_at desc);
create index if not exists business_fees_expiry_idx on public.business_fees (status, expires_at);

grant select on public.business_fees to authenticated;
grant all on public.business_fees to service_role;
alter table public.business_fees enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'business_fees' and policyname = 'own business fees'
  ) then
    create policy "own business fees" on public.business_fees for select to authenticated
      using (owner_id = auth.uid() or public.is_platform_admin());
  end if;
end $$;

create or replace function public.pay_business_verification(_business uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _b public.businesses;
begin
  select * into _b from public.businesses where id = _business;
  if _b.id is null then raise exception 'Business not found'; end if;
  if _b.owner_id <> auth.uid() then raise exception 'Not allowed'; end if;
  if _b.verification_status = 'verified' then
    return jsonb_build_object('ok', false, 'reason', 'already_verified');
  end if;

  perform public.spend_coins(_b.owner_id, 2000, 'business_verification_fee',
    'business-verification:' || _business, 'Business verification fee', _business::text, _b.owner_id);

  insert into public.business_fees (business_id, owner_id, kind, amount, status, reference)
  values (_business, _b.owner_id, 'verification', 2000, 'pending', 'business-verification:' || _business);

  insert into public.verification_requests (user_id, kind, business_id, reference, status)
  values (_b.owner_id, 'business', _business, 'Paid 2,000 coins', 'pending');

  update public.businesses set verification_status = 'pending' where id = _business;

  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.pay_business_verification(uuid) from public;
grant execute on function public.pay_business_verification(uuid) to authenticated;

create or replace function public.buy_map_listing(_business uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _b public.businesses;
begin
  select * into _b from public.businesses where id = _business;
  if _b.id is null then raise exception 'Business not found'; end if;
  if _b.owner_id <> auth.uid() then raise exception 'Not allowed'; end if;
  if _b.verification_status <> 'verified' then
    raise exception 'Only a verified business can be listed on the map';
  end if;

  perform public.spend_coins(_b.owner_id, 500, 'map_listing_fee',
    'map-listing:' || _business, 'One-time map listing fee', _business::text, _b.owner_id);

  insert into public.business_fees (business_id, owner_id, kind, amount, status, reference)
  values (_business, _b.owner_id, 'listing', 500, 'active', 'map-listing:' || _business);

  update public.businesses set is_listed = true where id = _business;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.buy_map_listing(uuid) from public;
grant execute on function public.buy_map_listing(uuid) to authenticated;

create or replace function public.buy_group_pin(_business uuid, _group uuid, _days integer default 7)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _b public.businesses; _cost numeric;
begin
  select * into _b from public.businesses where id = _business;
  if _b.id is null then raise exception 'Business not found'; end if;
  if _b.owner_id <> auth.uid() then raise exception 'Not allowed'; end if;
  if _b.verification_status <> 'verified' then
    raise exception 'Only a verified business can pin a group';
  end if;
  if _days is null or _days < 1 or _days > 30 then raise exception 'Pin between 1 and 30 days'; end if;

  _cost := _days * 20;

  perform public.spend_coins(_b.owner_id, _cost, 'group_pin_fee',
    'group-pin:' || _business || ':' || _group || ':' || extract(epoch from now())::bigint,
    'Group pin for ' || _days || ' days', _business::text, _b.owner_id);

  insert into public.business_fees (business_id, owner_id, kind, amount, group_id, days, status, expires_at)
  values (_business, _b.owner_id, 'pin', _cost, _group, _days, 'active', now() + (_days || ' days')::interval);

  return jsonb_build_object('ok', true, 'cost', _cost, 'expires_at', now() + (_days || ' days')::interval);
end $$;
revoke all on function public.buy_group_pin(uuid,uuid,integer) from public;
grant execute on function public.buy_group_pin(uuid,uuid,integer) to authenticated;

create table if not exists public.sponsorships (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  owner_id uuid not null references public.profiles (id) on delete cascade,
  amount numeric(18,2) not null default 5000,
  status text not null default 'active' check (status in ('active','expired','cancelled')),
  starts_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '365 days'),
  created_at timestamptz not null default now()
);

create index if not exists sponsorships_active_idx on public.sponsorships (status, expires_at);

grant select on public.sponsorships to authenticated;
grant all on public.sponsorships to service_role;
alter table public.sponsorships enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'sponsorships' and policyname = 'read sponsorships'
  ) then
    create policy "read sponsorships" on public.sponsorships for select to authenticated using (true);
  end if;
end $$;

create or replace function public.buy_sponsorship(_business uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _b public.businesses; _active integer;
begin
  select * into _b from public.businesses where id = _business;
  if _b.id is null then raise exception 'Business not found'; end if;
  if _b.owner_id <> auth.uid() then raise exception 'Not allowed'; end if;
  if _b.verification_status <> 'verified' then
    raise exception 'Only a verified business can sponsor the platform';
  end if;

  select count(*) into _active from public.sponsorships
   where status = 'active' and expires_at > now();
  if _active >= 3 then raise exception 'All three sponsorship slots are taken'; end if;

  perform public.spend_coins(_b.owner_id, 5000, 'sponsorship_fee',
    'sponsorship:' || _business || ':' || extract(epoch from now())::bigint,
    'Platform sponsorship for 365 days', _business::text, _b.owner_id);

  insert into public.sponsorships (business_id, owner_id) values (_business, _b.owner_id);

  insert into public.notifications (user_id, kind, title, body)
  values (_b.owner_id, 'sponsorship', 'Sponsorship active',
          'Your business is a gold sponsor of My Street for the next 365 days.');

  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.buy_sponsorship(uuid) from public;
grant execute on function public.buy_sponsorship(uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- 10. Payments (Paystack) and withdrawals
-- ----------------------------------------------------------------------------
create table if not exists public.coin_payments (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique,
  user_id uuid not null references public.profiles (id) on delete cascade,
  coins numeric(18,2) not null,
  amount_kobo bigint not null,
  status text not null default 'pending' check (status in ('pending','verified','failed')),
  provider text not null default 'paystack',
  verified_at timestamptz,
  raw jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

grant select on public.coin_payments to authenticated;
grant all on public.coin_payments to service_role;
alter table public.coin_payments enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'coin_payments' and policyname = 'own coin payments'
  ) then
    create policy "own coin payments" on public.coin_payments for select to authenticated
      using (user_id = auth.uid() or public.is_platform_admin());
  end if;
end $$;

create or replace function public.create_coin_purchase(_reference text, _coins numeric)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _me uuid := auth.uid();
begin
  if _me is null then raise exception 'Sign in first'; end if;
  if _coins not in (100, 500, 1000, 5000, 10000) then
    raise exception 'Choose a valid coin package';
  end if;
  if exists (select 1 from public.coin_payments where reference = _reference) then
    return jsonb_build_object('ok', false, 'reason', 'duplicate_reference');
  end if;

  insert into public.coin_payments (reference, user_id, coins, amount_kobo, status)
  values (_reference, _me, _coins, (_coins * 100)::bigint, 'pending');

  return jsonb_build_object('ok', true, 'reference', _reference, 'amount_kobo', (_coins * 100)::bigint);
end $$;
revoke all on function public.create_coin_purchase(text,numeric) from public;
grant execute on function public.create_coin_purchase(text,numeric) to authenticated;

/*
 * Called ONLY by the server (Paystack webhook / edge function) after the
 * transaction is verified with Paystack. Clients cannot execute it.
 */
create or replace function public.confirm_coin_purchase(
  _reference text, _amount_kobo bigint, _raw jsonb default '{}'::jsonb
) returns jsonb language plpgsql security definer set search_path = public as $$
declare _p public.coin_payments;
begin
  select * into _p from public.coin_payments where reference = _reference for update;
  if _p.id is null then raise exception 'Unknown payment reference'; end if;
  if _p.status = 'verified' then return jsonb_build_object('ok', true, 'duplicate', true); end if;
  if _p.amount_kobo <> _amount_kobo then raise exception 'Amount mismatch'; end if;

  update public.coin_payments
     set status = 'verified', verified_at = now(), raw = coalesce(_raw, '{}'::jsonb)
   where id = _p.id;

  perform public.ledger_apply(_p.user_id, 'purchased', _p.coins, 'coin_purchase',
    'purchase:' || _p.reference, 'Coin purchase via Paystack', _p.reference);

  insert into public.notifications (user_id, kind, title, body)
  values (_p.user_id, 'purchase', 'Coins added',
          _p.coins || ' coins were added to your wallet.');

  return jsonb_build_object('ok', true, 'coins', _p.coins);
end $$;
revoke all on function public.confirm_coin_purchase(text,bigint,jsonb) from public, authenticated, anon;
grant execute on function public.confirm_coin_purchase(text,bigint,jsonb) to service_role;

create table if not exists public.withdrawals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  amount numeric(18,2) not null check (amount >= 5000),
  fee numeric(18,2) not null,
  net numeric(18,2) not null,
  bank_name text not null,
  account_number text not null,
  account_name text not null,
  status text not null default 'requested'
    check (status in ('requested','under_review','approved','processing','paid','rejected')),
  period date not null default date_trunc('month', current_date)::date,
  reference text,
  review_note text not null default '',
  reviewed_by uuid references public.profiles (id) on delete set null,
  reviewed_at timestamptz,
  paid_at timestamptz,
  created_at timestamptz not null default now()
);

-- An older database may already have public.withdrawals from an earlier version of
-- this script, without the columns the payout flow now relies on. Add whatever is
-- missing before any index, constraint or policy below refers to it.
alter table public.withdrawals add column if not exists user_id uuid;
alter table public.withdrawals add column if not exists created_at timestamptz not null default now();
alter table public.withdrawals add column if not exists amount numeric(18,2);
alter table public.withdrawals add column if not exists fee numeric(18,2);
alter table public.withdrawals add column if not exists net numeric(18,2);
alter table public.withdrawals add column if not exists bank_name text;
alter table public.withdrawals add column if not exists account_number text;
alter table public.withdrawals add column if not exists account_name text;
alter table public.withdrawals add column if not exists status text not null default 'requested';
alter table public.withdrawals add column if not exists period date;
alter table public.withdrawals add column if not exists reference text;
alter table public.withdrawals add column if not exists phone text not null default '';
alter table public.withdrawals add column if not exists review_note text not null default '';
alter table public.withdrawals add column if not exists reviewed_by uuid references public.profiles (id) on delete set null;
alter table public.withdrawals add column if not exists reviewed_at timestamptz;
alter table public.withdrawals add column if not exists paid_at timestamptz;

update public.withdrawals
   set period = date_trunc('month', coalesce(created_at, now()))::date
 where period is null;
alter table public.withdrawals alter column period set default date_trunc('month', current_date)::date;
alter table public.withdrawals alter column period set not null;

create index if not exists withdrawals_status_idx on public.withdrawals (status, created_at desc);
-- One request per user per month. Existing duplicate rows (from before the rule
-- existed) must not abort the whole install, so this one is additive best-effort.
do $$
begin
  begin
    create unique index if not exists withdrawals_one_per_period
      on public.withdrawals (user_id, period) where status <> 'rejected';
  exception when unique_violation then
    raise notice 'withdrawals_one_per_period not created: the table already has more than one withdrawal for a user in the same month.';
  end;
end $$;

grant select on public.withdrawals to authenticated;
grant all on public.withdrawals to service_role;
alter table public.withdrawals enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'withdrawals' and policyname = 'own withdrawals'
  ) then
    create policy "own withdrawals" on public.withdrawals for select to authenticated
      using (user_id = auth.uid() or public.is_platform_admin());
  end if;
end $$;

create or replace function public.request_withdrawal(
  _amount numeric, _bank_name text, _account_number text, _account_name text
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  _me uuid := auth.uid();
  _fee numeric;
  _net numeric;
  _available numeric;
  _id uuid;
begin
  if _me is null then raise exception 'Sign in first'; end if;
  if extract(day from current_date) > 7 then
    raise exception 'Withdrawals open on the 1st and close on the 7th';
  end if;
  if _amount is null or _amount < 5000 then raise exception 'Minimum withdrawal is 5,000 coins'; end if;
  if btrim(coalesce(_bank_name,'')) = '' or btrim(coalesce(_account_number,'')) = ''
     or btrim(coalesce(_account_name,'')) = '' then
    raise exception 'Bank name, account number and account name are required';
  end if;
  if exists (
    select 1 from public.withdrawals
    where user_id = _me and period = date_trunc('month', current_date)::date
      and status <> 'rejected'
  ) then
    raise exception 'You already requested a withdrawal this month';
  end if;

  select coins_available into _available from public.wallet_accounts where user_id = _me;
  if coalesce(_available, 0) < _amount then raise exception 'Not enough available coins'; end if;

  _fee := round(_amount * 0.25, 2);
  _net := round(_amount - _fee, 2);

  perform public.ledger_apply(_me, 'available', -_amount, 'withdrawal_request',
    'withdrawal-request:' || _me || ':' || date_trunc('month', current_date)::date,
    'Withdrawal request reserved');
  perform public.ledger_apply(_me, 'reserved', _amount, 'withdrawal_request',
    'withdrawal-reserve:' || _me || ':' || date_trunc('month', current_date)::date,
    'Withdrawal request reserved');

  insert into public.withdrawals
    (user_id, amount, fee, net, bank_name, account_number, account_name, status, period)
  values (_me, _amount, _fee, _net, btrim(_bank_name), btrim(_account_number), btrim(_account_name),
          'requested', date_trunc('month', current_date)::date)
  returning id into _id;

  return jsonb_build_object('ok', true, 'id', _id, 'fee', _fee, 'net', _net);
end $$;
revoke all on function public.request_withdrawal(numeric,text,text,text) from public;
grant execute on function public.request_withdrawal(numeric,text,text,text) to authenticated;

create or replace function public.review_withdrawal(
  _id uuid, _approve boolean, _note text default '', _reference text default null
) returns jsonb language plpgsql security definer set search_path = public as $$
declare _w public.withdrawals;
begin
  if not public.is_platform_admin() then raise exception 'Not allowed'; end if;

  select * into _w from public.withdrawals where id = _id for update;
  if _w.id is null then raise exception 'Withdrawal not found'; end if;
  if _w.status in ('paid','rejected') then raise exception 'Already settled'; end if;

  if _approve then
    update public.withdrawals
       set status = 'approved', reviewed_by = auth.uid(), reviewed_at = now(),
           review_note = left(coalesce(_note,''), 500)
     where id = _id;
  else
    perform public.ledger_apply(_w.user_id, 'reserved', -_w.amount, 'withdrawal_refund',
      'withdrawal-refund-out:' || _id, 'Withdrawal rejected, coins returned');
    perform public.ledger_apply(_w.user_id, 'available', _w.amount, 'withdrawal_refund',
      'withdrawal-refund-in:' || _id, 'Withdrawal rejected, coins returned');

    update public.withdrawals
       set status = 'rejected', reviewed_by = auth.uid(), reviewed_at = now(),
           review_note = left(coalesce(_note,''), 500)
     where id = _id;
  end if;

  insert into public.notifications (user_id, kind, title, body)
  values (_w.user_id, 'withdrawal',
          case when _approve then 'Withdrawal approved' else 'Withdrawal rejected' end,
          case when _approve then 'Your withdrawal was approved and is being processed.'
               else 'Your withdrawal was rejected: ' || left(coalesce(_note,''), 160) end);

  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.review_withdrawal(uuid,boolean,text,text) from public;
grant execute on function public.review_withdrawal(uuid,boolean,text,text) to authenticated;

create or replace function public.mark_withdrawal_paid(_id uuid, _reference text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _w public.withdrawals;
begin
  if not public.is_platform_admin() then raise exception 'Not allowed'; end if;
  select * into _w from public.withdrawals where id = _id for update;
  if _w.id is null then raise exception 'Withdrawal not found'; end if;
  if _w.status <> 'approved' then raise exception 'Approve the request first'; end if;
  if btrim(coalesce(_reference,'')) = '' then raise exception 'A payment reference is required'; end if;

  perform public.ledger_apply(_w.user_id, 'reserved', -_w.amount, 'withdrawal_paid',
    'withdrawal-paid-out:' || _id, 'Withdrawal paid out', _reference);
  perform public.ledger_apply(_w.user_id, 'withdrawn', _w.amount, 'withdrawal_paid',
    'withdrawal-paid-in:' || _id, 'Withdrawal paid out', _reference);

  update public.withdrawals
     set status = 'paid', paid_at = now(), reference = btrim(_reference)
   where id = _id;

  insert into public.notifications (user_id, kind, title, body)
  values (_w.user_id, 'withdrawal', 'Withdrawal paid',
          'Your withdrawal of ' || _w.amount || ' coins was paid. Reference ' || btrim(_reference));

  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.mark_withdrawal_paid(uuid,text) from public;
grant execute on function public.mark_withdrawal_paid(uuid,text) to authenticated;

-- ----------------------------------------------------------------------------
-- 11. Platform owner: audited balance adjustments + overview
-- ----------------------------------------------------------------------------
create table if not exists public.coin_adjustments (
  id uuid primary key default gen_random_uuid(),
  admin_id uuid not null,
  user_id uuid not null references public.profiles (id) on delete cascade,
  previous_balance numeric(18,2) not null,
  adjustment numeric(18,2) not null,
  new_balance numeric(18,2) not null,
  bucket text not null default 'promo',
  reason text not null,
  reference text,
  created_at timestamptz not null default now()
);

grant select on public.coin_adjustments to authenticated;
grant all on public.coin_adjustments to service_role;
alter table public.coin_adjustments enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'coin_adjustments' and policyname = 'owner reads adjustments'
  ) then
    create policy "owner reads adjustments" on public.coin_adjustments for select to authenticated
      using (public.is_platform_admin() or user_id = auth.uid());
  end if;
end $$;

create or replace function public.admin_adjust_coins(
  _user uuid, _amount numeric, _bucket text, _reason text, _reference text default null
) returns jsonb language plpgsql security definer set search_path = public as $$
declare _before numeric; _key text;
begin
  if not public.is_platform_admin() then raise exception 'Not allowed'; end if;
  if btrim(coalesce(_reason,'')) = '' then raise exception 'A reason is required'; end if;
  if _bucket not in ('purchased','promo','available','locked') then
    raise exception 'Choose a valid bucket';
  end if;

  select coalesce(coins_available, 0) into _before from public.profiles where id = _user;
  _key := 'admin-adjust:' || gen_random_uuid();

  perform public.ledger_apply(_user, _bucket, _amount, 'admin_adjustment', _key,
    btrim(_reason), _reference, 'posted', auth.uid());

  insert into public.coin_adjustments
    (admin_id, user_id, previous_balance, adjustment, new_balance, bucket, reason, reference)
  values (auth.uid(), _user, coalesce(_before, 0), _amount,
          coalesce(_before, 0) + _amount, _bucket, btrim(_reason), _reference);

  insert into public.notifications (user_id, kind, title, body)
  values (_user, 'adjustment', 'Wallet adjusted',
          'Your wallet was adjusted by ' || _amount || ' coins. ' || btrim(_reason));

  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.admin_adjust_coins(uuid,numeric,text,text,text) from public;
grant execute on function public.admin_adjust_coins(uuid,numeric,text,text,text) to authenticated;

create or replace function public.platform_stats()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare _r jsonb;
begin
  if not public.is_platform_admin() then raise exception 'Not allowed'; end if;

  select jsonb_build_object(
    'users', (select count(*) from public.profiles),
    'active_users', (select count(*) from public.profiles where last_active_at >= now() - interval '30 days'),
    'verified_residents', (select count(*) from public.profiles where address_verified),
    'groups', (select count(*) from public.groups),
    'approved_groups', (select count(*) from public.groups where status = 'approved'),
    'businesses', (select count(*) from public.businesses),
    'verified_businesses', (select count(*) from public.businesses where verification_status = 'verified'),
    'posts', (select count(*) from public.posts),
    'comments', (select count(*) from public.comments),
    'coins_purchased', (select coalesce(sum(coins_purchased),0) from public.wallet_accounts),
    'coins_earned', (select coalesce(sum(lifetime_earned),0) from public.wallet_accounts),
    'coins_spent', (select coalesce(sum(coins_spent),0) from public.wallet_accounts),
    'coins_in_circulation', (select coalesce(sum(coins_purchased + coins_promo + coins_available + coins_locked + coins_pending + coins_reserved),0) from public.wallet_accounts),
    'coins_pending', (select coalesce(sum(coins_pending),0) from public.wallet_accounts),
    'withdrawals_requested', (select count(*) from public.withdrawals where status in ('requested','under_review','approved','processing')),
    'payouts_completed', (select count(*) from public.withdrawals where status = 'paid'),
    'active_sponsors', (select count(*) from public.sponsorships where status = 'active' and expires_at > now())
  ) into _r;

  return _r;
end $$;
revoke all on function public.platform_stats() from public;
grant execute on function public.platform_stats() to authenticated;

-- ----------------------------------------------------------------------------
-- 12. Scheduled jobs (called by pg_cron or the Worker cron trigger)
-- ----------------------------------------------------------------------------
create table if not exists public.job_runs (
  id uuid primary key default gen_random_uuid(),
  job text not null,
  run_day date not null default current_date,
  status text not null default 'ok' check (status in ('ok','failed')),
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (job, run_day)
);

grant select on public.job_runs to authenticated;
grant all on public.job_runs to service_role;
alter table public.job_runs enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'job_runs' and policyname = 'owner reads job runs'
  ) then
    create policy "owner reads job runs" on public.job_runs for select to authenticated
      using (public.is_platform_admin());
  end if;
end $$;

create or replace function public.expire_business_purchases()
returns jsonb language plpgsql security definer set search_path = public as $$
declare _pins integer; _sponsors integer;
begin
  update public.business_fees set status = 'expired'
   where status = 'active' and expires_at is not null and expires_at <= now();
  get diagnostics _pins = row_count;

  update public.sponsorships set status = 'expired'
   where status = 'active' and expires_at <= now();
  get diagnostics _sponsors = row_count;

  update public.businesses b set is_listed = false
   where b.is_listed and b.verification_status <> 'verified';

  return jsonb_build_object('pins_expired', _pins, 'sponsorships_expired', _sponsors);
end $$;
revoke all on function public.expire_business_purchases() from public;

create or replace function public.run_scheduled_jobs()
returns jsonb language plpgsql security definer set search_path = public as $$
declare _out jsonb := '{}'::jsonb; _day date := current_date - 1;
begin
  _out := _out || jsonb_build_object('post_earnings', public.settle_post_earnings(_day));
  _out := _out || jsonb_build_object('group_earnings', public.settle_daily_group_earnings(_day));
  _out := _out || jsonb_build_object('released', public.release_due_earnings());
  _out := _out || jsonb_build_object('expired', public.expire_business_purchases());

  if extract(isodow from current_date) = 1 then
    _out := _out || jsonb_build_object('street_week', public.settle_weekly_street_rewards());
  end if;

  if extract(day from current_date) = 1 then
    _out := _out || jsonb_build_object('followers', public.settle_follower_rewards());
  end if;

  insert into public.job_runs (job, run_day, status, detail)
  values ('nightly', current_date, 'ok', _out)
  on conflict (job, run_day) do update set detail = excluded.detail, status = 'ok';

  return _out;
end $$;
revoke all on function public.run_scheduled_jobs() from public, authenticated, anon;
grant execute on function public.run_scheduled_jobs() to service_role;


-- ============================================================================
-- MY STREET — MANUAL BANK TRANSFERS
-- Deposits (official OPay account), cash out, and owner payment review.
--
-- Run AFTER install_full_backend.sql, schema.sql and
-- 20261206000000_monetization_ledger.sql. Safe to re-run.
--
-- Rules enforced by the database, not the browser:
--   * 1 coin = NGN 1. A deposit is credited ONLY by an administrator, and only
--     through public.ledger_apply, which writes an immutable ledger row.
--   * A member can never insert, update or delete a deposit or withdrawal row:
--     there are no client write policies. Every change goes through a
--     SECURITY DEFINER function that re-checks who is calling.
--   * One pending deposit per member, one deposit per client token (so a double
--     tap or a retried request can never create two records).
--   * Cash out requires a verified resident or a verified business, a 10-digit
--     account number, and enough available coins. The coins are reserved while
--     the request is open and returned if it is rejected.
--   * Receipts live in the PRIVATE payment-receipts bucket: a member reads only
--     their own folder, administrators read the queue.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Deposits: a bank transfer a member declares, waiting for review
-- ----------------------------------------------------------------------------
create table if not exists public.coin_deposits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  amount numeric(18,2) not null check (amount >= 500),
  coins numeric(18,2) not null,
  receipt_path text not null,
  narration text not null default '',
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected')),
  client_token text not null unique,
  review_note text not null default '',
  reviewed_by uuid references public.profiles (id) on delete set null,
  reviewed_at timestamptz,
  credited_transaction uuid references public.coin_transactions (id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists coin_deposits_user_idx on public.coin_deposits (user_id, created_at desc);
create index if not exists coin_deposits_status_idx on public.coin_deposits (status, created_at desc);

-- One open deposit at a time, so a member cannot stack unverified transfers.
create unique index if not exists coin_deposits_one_pending
  on public.coin_deposits (user_id) where status = 'pending';

revoke all on public.coin_deposits from anon, authenticated;
grant select on public.coin_deposits to authenticated;
grant all on public.coin_deposits to service_role;
alter table public.coin_deposits enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'coin_deposits' and policyname = 'own coin deposits'
  ) then
    create policy "own coin deposits" on public.coin_deposits for select to authenticated
      using (user_id = auth.uid() or public.is_platform_admin());
  end if;
end $$;

/*
 * Declare a transfer. The receipt is uploaded to Cloudinary first; the client
 * passes its secure_url here (older <uid>/<file> storage paths still pass).
 * Nothing is credited. The row waits for an administrator.
 */
create or replace function public.submit_coin_deposit(
  _amount numeric,
  _receipt_path text,
  _client_token text,
  _narration text default ''
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  _me uuid := auth.uid();
  _amount numeric := round(coalesce(_amount, 0), 2);
  _path text := btrim(coalesce(_receipt_path, ''));
  _token text := btrim(coalesce(_client_token, ''));
  _id uuid;
  _existing public.coin_deposits;
begin
  if _me is null then raise exception 'Sign in first'; end if;
  if _amount < 500 then
    raise exception 'The minimum purchase is 500 coins (NGN 500)';
  end if;
  if _amount <> floor(_amount) then
    raise exception 'Enter a whole naira amount';
  end if;
  /* Receipts live on Cloudinary now: accept its secure_url as well as the old
     <uid>/<file> Storage path, so either kind of row keeps working. */
  if _path = ''
     or not (
       _path like _me::text || '/%'
       or _path ~* '^https://res[.]cloudinary[.]com/[A-Za-z0-9_-]+/(image|video|raw)/upload/'
     ) then
    raise exception 'Upload the payment receipt first';
  end if;
  if _token = '' then raise exception 'Missing request token'; end if;

  select * into _existing from public.coin_deposits where client_token = _token;
  if _existing.id is not null then
    if _existing.user_id <> _me then raise exception 'Not allowed'; end if;
    return jsonb_build_object('ok', true, 'duplicate', true, 'id', _existing.id);
  end if;

  if exists (
    select 1 from public.coin_deposits where user_id = _me and status = 'pending'
  ) then
    raise exception 'You already have a deposit awaiting review';
  end if;

  insert into public.coin_deposits
    (user_id, amount, coins, receipt_path, narration, status, client_token)
  values
    (_me, _amount, _amount, _path, left(btrim(coalesce(_narration, '')), 200), 'pending', _token)
  returning id into _id;

  insert into public.notifications (user_id, kind, title, body)
  values (_me, 'deposit', 'Payment received for review',
          'Your coin purchase of ' || _amount || ' coins is awaiting administrator review. Coins are credited only after the transfer is confirmed.');

  if to_regclass('public.admin_audit') is not null then
    insert into public.admin_audit (actor_id, action, entity, entity_id, after_state)
    values (_me, 'payment.deposit_submitted', 'coin_deposit', _id,
            jsonb_build_object('amount', _amount, 'receipt', _path));
  end if;

  return jsonb_build_object('ok', true, 'id', _id, 'coins', _amount);
end $$;
revoke all on function public.submit_coin_deposit(numeric,text,text,text) from public, anon;
grant execute on function public.submit_coin_deposit(numeric,text,text,text) to authenticated;

/* Administrator decision. Approving is the ONLY way coins enter the wallet. */
create or replace function public.review_coin_deposit(
  _id uuid,
  _approve boolean,
  _note text default ''
) returns jsonb language plpgsql security definer set search_path = public as $$
declare _d public.coin_deposits; _tx uuid;
begin
  if not public.is_platform_admin() then raise exception 'Not allowed'; end if;

  select * into _d from public.coin_deposits where id = _id for update;
  if _d.id is null then raise exception 'Deposit not found'; end if;
  if _d.status <> 'pending' then raise exception 'This deposit has already been reviewed'; end if;

  if _approve then
    _tx := public.ledger_apply(
      _d.user_id, 'purchased', _d.coins, 'coin_purchase',
      'deposit:' || _d.id, 'Bank transfer deposit approved', _d.id::text, 'posted', auth.uid()
    );

    update public.coin_deposits
       set status = 'approved', reviewed_by = auth.uid(), reviewed_at = now(),
           review_note = left(coalesce(_note, ''), 500), credited_transaction = _tx
     where id = _id;

    insert into public.notifications (user_id, kind, title, body)
    values (_d.user_id, 'deposit', 'Coin purchase approved',
            'Your coin purchase has been approved. Your wallet has been credited with ' || _d.coins || ' coins.');
  else
    update public.coin_deposits
       set status = 'rejected', reviewed_by = auth.uid(), reviewed_at = now(),
           review_note = left(coalesce(_note, ''), 500)
     where id = _id;

    insert into public.notifications (user_id, kind, title, body)
    values (_d.user_id, 'deposit', 'Coin purchase rejected',
            'Your coin purchase was not approved: ' || coalesce(nullif(left(btrim(coalesce(_note, '')), 160), ''), 'the transfer could not be matched.'));
  end if;

  if to_regclass('public.admin_audit') is not null then
    insert into public.admin_audit (actor_id, action, entity, entity_id, before_state, after_state, reason)
    values (auth.uid(),
            case when _approve then 'payment.deposit_approved' else 'payment.deposit_rejected' end,
            'coin_deposit', _id,
            jsonb_build_object('status', 'pending'),
            jsonb_build_object('status', case when _approve then 'approved' else 'rejected' end,
                               'coins', _d.coins, 'ledger', _tx),
            left(coalesce(_note, ''), 500));
  end if;

  return jsonb_build_object('ok', true, 'status', case when _approve then 'approved' else 'rejected' end);
end $$;
revoke all on function public.review_coin_deposit(uuid,boolean,text) from public, anon;
grant execute on function public.review_coin_deposit(uuid,boolean,text) to authenticated;

-- ----------------------------------------------------------------------------
-- 2. Private receipt storage
-- ----------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('payment-receipts', 'payment-receipts', false)
on conflict (id) do nothing;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'upload own payment receipt'
  ) then
    create policy "upload own payment receipt" on storage.objects for insert to authenticated
      with check (
        bucket_id = 'payment-receipts'
        and (storage.foldername(name))[1] = auth.uid()::text
      );
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'read own payment receipt'
  ) then
    create policy "read own payment receipt" on storage.objects for select to authenticated
      using (
        bucket_id = 'payment-receipts'
        and ((storage.foldername(name))[1] = auth.uid()::text or public.is_platform_admin())
      );
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'delete own payment receipt'
  ) then
    create policy "delete own payment receipt" on storage.objects for delete to authenticated
      using (
        bucket_id = 'payment-receipts'
        and (storage.foldername(name))[1] = auth.uid()::text
        and public.is_platform_admin() = false
      );
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- 3. Cash out eligibility
-- ----------------------------------------------------------------------------
create or replace function public.withdrawal_eligibility(_user uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  _me uuid := coalesce(_user, auth.uid());
  _resident boolean := false;
  _business boolean := false;
  _blocked boolean := false;
begin
  if _me is null then
    return jsonb_build_object('eligible', false, 'resident', false, 'business', false,
                              'blocked', false, 'reason', 'signed_out');
  end if;

  select coalesce(p.address_verified, false) or coalesce(p.identity_verified, false)
    into _resident
    from public.profiles p where p.id = _me;

  if to_regclass('public.businesses') is not null then
    execute 'select exists (select 1 from public.businesses where owner_id = $1 and verification_status = ''verified'')'
      into _business using _me;
  end if;

  if to_regclass('public.account_enforcements') is not null then
    execute 'select exists (
               select 1 from public.account_enforcements
                where user_id = $1 and action in (''suspend'', ''ban'')
                  and revoked_at is null
                  and (expires_at is null or expires_at > now()))'
      into _blocked using _me;
  end if;

  return jsonb_build_object(
    'eligible', (coalesce(_resident, false) or coalesce(_business, false)) and not coalesce(_blocked, false),
    'resident', coalesce(_resident, false),
    'business', coalesce(_business, false),
    'blocked', coalesce(_blocked, false),
    'reason', case
                when coalesce(_blocked, false) then 'blocked'
                when coalesce(_resident, false) or coalesce(_business, false) then ''
                else 'unverified'
              end
  );
end $$;
revoke all on function public.withdrawal_eligibility(uuid) from public;
grant execute on function public.withdrawal_eligibility(uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- 4. Cash out: phone for the payout, lower minimum, verified accounts only
-- ----------------------------------------------------------------------------
alter table public.withdrawals add column if not exists phone text not null default '';

alter table public.withdrawals drop constraint if exists withdrawals_amount_check;
alter table public.withdrawals add constraint withdrawals_amount_check check (amount >= 1000);

-- The old four-argument signature is replaced, so drop it before recreating.
drop function if exists public.request_withdrawal(numeric, text, text, text);

create or replace function public.request_withdrawal(
  _amount numeric,
  _bank_name text,
  _account_number text,
  _account_name text,
  _phone text default ''
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  _me uuid := auth.uid();
  _fee numeric;
  _net numeric;
  _available numeric;
  _id uuid;
  _key uuid := gen_random_uuid();
  _eligibility jsonb;
begin
  if _me is null then raise exception 'Sign in first'; end if;
  if extract(day from current_date) > 7 then
    raise exception 'Withdrawals open on the 1st and close on the 7th';
  end if;
  if _amount is null or round(_amount, 2) < 1000 then
    raise exception 'Minimum withdrawal is 1,000 coins';
  end if;
  if btrim(coalesce(_bank_name, '')) = '' or btrim(coalesce(_account_name, '')) = ''
     or btrim(coalesce(_account_number, '')) = '' then
    raise exception 'Bank name, account number and account name are required';
  end if;
  if btrim(_account_number) !~ '^[0-9]{10}$' then
    raise exception 'Enter a 10-digit account number';
  end if;
  if _phone is not null and btrim(_phone) <> '' and btrim(_phone) !~ '^[0-9+][0-9 ]{6,19}$' then
    raise exception 'Enter a valid phone number';
  end if;

  _eligibility := public.withdrawal_eligibility(_me);
  if not coalesce((_eligibility ->> 'eligible')::boolean, false) then
    if coalesce((_eligibility ->> 'blocked')::boolean, false) then
      raise exception 'This account cannot withdraw while it is suspended or banned';
    end if;
    raise exception 'Cash withdrawals are available only to Verified Residents and Verified Businesses. Complete verification to unlock withdrawals.';
  end if;

  if exists (
    select 1 from public.withdrawals
    where user_id = _me and period = date_trunc('month', current_date)::date
      and status <> 'rejected'
  ) then
    raise exception 'You already requested a withdrawal this month';
  end if;

  select coins_available into _available from public.wallet_accounts where user_id = _me;
  if coalesce(_available, 0) < round(_amount, 2) then
    raise exception 'Not enough available coins';
  end if;

  _fee := round(_amount * 0.25, 2);
  _net := round(_amount - _fee, 2);

  /* The key is per request, not per month: a rejected request that is
     corrected and resubmitted must reserve coins again. */
  perform public.ledger_apply(_me, 'available', -_amount, 'withdrawal_request',
    'withdrawal-request:' || _key,
    'Withdrawal request reserved');
  perform public.ledger_apply(_me, 'reserved', _amount, 'withdrawal_request',
    'withdrawal-reserve:' || _key,
    'Withdrawal request reserved');

  insert into public.withdrawals
    (user_id, amount, fee, net, bank_name, account_number, account_name, phone, status, period)
  values
    (_me, round(_amount, 2), _fee, _net, btrim(_bank_name), btrim(_account_number),
     btrim(_account_name), left(btrim(coalesce(_phone, '')), 32), 'requested',
     date_trunc('month', current_date)::date)
  returning id into _id;

  insert into public.notifications (user_id, kind, title, body)
  values (_me, 'withdrawal', 'Withdrawal request received',
          'Your withdrawal request has been received and is awaiting review.');

  if to_regclass('public.admin_audit') is not null then
    insert into public.admin_audit (actor_id, action, entity, entity_id, after_state)
    values (_me, 'payment.withdrawal_requested', 'withdrawal', _id,
            jsonb_build_object('amount', round(_amount, 2), 'fee', _fee, 'net', _net));
  end if;

  return jsonb_build_object('ok', true, 'id', _id, 'fee', _fee, 'net', _net);
end $$;
revoke all on function public.request_withdrawal(numeric,text,text,text,text) from public, anon;
grant execute on function public.request_withdrawal(numeric,text,text,text,text) to authenticated;

-- ----------------------------------------------------------------------------
-- 5. Owner payment queues
-- ----------------------------------------------------------------------------
create or replace function public.admin_coin_deposits(
  _status text default 'all',
  _limit integer default 50,
  _offset integer default 0
) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  _rows jsonb;
  _total bigint;
  _status text := coalesce(nullif(btrim(_status), ''), 'all');
  _limit integer := greatest(1, least(coalesce(_limit, 50), 200));
  _offset integer := greatest(0, coalesce(_offset, 0));
begin
  if not public.is_platform_admin() then raise exception 'Not allowed'; end if;

  select count(*) into _total from public.coin_deposits d
   where _status = 'all' or d.status = _status;

  select coalesce(jsonb_agg(row_to_json(x) order by x.created_at desc), '[]'::jsonb)
    into _rows
    from (
      select d.id, d.user_id, p.username, p.display_name,
             (coalesce(p.address_verified, false) or coalesce(p.identity_verified, false)) as verified_resident,
             d.amount, d.coins, d.receipt_path, d.narration, d.status,
             d.review_note, d.created_at, d.reviewed_at
        from public.coin_deposits d
        join public.profiles p on p.id = d.user_id
       where _status = 'all' or d.status = _status
       order by d.created_at desc
       limit _limit offset _offset
    ) x;

  return jsonb_build_object('rows', _rows, 'total', _total);
end $$;
revoke all on function public.admin_coin_deposits(text,integer,integer) from public, anon;
grant execute on function public.admin_coin_deposits(text,integer,integer) to authenticated;

create or replace function public.admin_withdrawals(
  _status text default 'all',
  _limit integer default 50,
  _offset integer default 0
) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  _rows jsonb;
  _total bigint;
  _status text := coalesce(nullif(btrim(_status), ''), 'all');
  _limit integer := greatest(1, least(coalesce(_limit, 50), 200));
  _offset integer := greatest(0, coalesce(_offset, 0));
begin
  if not public.is_platform_admin() then raise exception 'Not allowed'; end if;

  select count(*) into _total from public.withdrawals w
   where _status = 'all' or w.status = _status;

  select coalesce(jsonb_agg(row_to_json(x) order by x.created_at desc), '[]'::jsonb)
    into _rows
    from (
      select w.id, w.user_id, p.username, p.display_name,
             case
               when coalesce(p.address_verified, false) or coalesce(p.identity_verified, false)
                 then 'Verified resident'
               when exists (
                 select 1 from public.businesses b
                  where b.owner_id = w.user_id and b.verification_status = 'verified'
               ) then 'Verified business'
               else 'Unverified'
             end as verification,
             w.amount, w.fee, w.net, w.bank_name, w.account_number, w.account_name,
             w.phone, w.status, w.reference, w.review_note, w.created_at, w.reviewed_at, w.paid_at
        from public.withdrawals w
        join public.profiles p on p.id = w.user_id
       where _status = 'all' or w.status = _status
       order by w.created_at desc
       limit _limit offset _offset
    ) x;

  return jsonb_build_object('rows', _rows, 'total', _total);
end $$;
revoke all on function public.admin_withdrawals(text,integer,integer) from public, anon;
grant execute on function public.admin_withdrawals(text,integer,integer) to authenticated;

-- A paid withdrawal is only ever created from an approved request; keep both
-- functions audited so "mark as paid" is traceable to a bank transfer.
create or replace function public.mark_withdrawal_paid(_id uuid, _reference text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _w public.withdrawals;
begin
  if not public.is_platform_admin() then raise exception 'Not allowed'; end if;
  select * into _w from public.withdrawals where id = _id for update;
  if _w.id is null then raise exception 'Withdrawal not found'; end if;
  if _w.status <> 'approved' then raise exception 'Approve the request first'; end if;
  if btrim(coalesce(_reference, '')) = '' then raise exception 'A payment reference is required'; end if;

  perform public.ledger_apply(_w.user_id, 'reserved', -_w.amount, 'withdrawal_paid',
    'withdrawal-paid-out:' || _id, 'Withdrawal paid out', _reference);
  perform public.ledger_apply(_w.user_id, 'withdrawn', _w.amount, 'withdrawal_paid',
    'withdrawal-paid-in:' || _id, 'Withdrawal paid out', _reference);

  update public.withdrawals
     set status = 'paid', paid_at = now(), reference = btrim(_reference)
   where id = _id;

  insert into public.notifications (user_id, kind, title, body)
  values (_w.user_id, 'withdrawal', 'Withdrawal marked as paid',
          'Your withdrawal has been marked as paid. ' || _w.net || ' coins were sent to '
          || _w.bank_name || ' ' || _w.account_number || '. Reference ' || btrim(_reference));

  if to_regclass('public.admin_audit') is not null then
    insert into public.admin_audit (actor_id, action, entity, entity_id, before_state, after_state, reason)
    values (auth.uid(), 'payment.withdrawal_paid', 'withdrawal', _id,
            jsonb_build_object('status', 'approved'),
            jsonb_build_object('status', 'paid', 'reference', btrim(_reference)),
            left(coalesce(_reference, ''), 500));
  end if;

  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.mark_withdrawal_paid(uuid,text) from public, anon;
grant execute on function public.mark_withdrawal_paid(uuid,text) to authenticated;

-- ----------------------------------------------------------------------------
-- 6. Payment totals for the owner console
-- ----------------------------------------------------------------------------
create or replace function public.payment_overview()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_platform_admin() then raise exception 'Not allowed'; end if;

  return jsonb_build_object(
    'pending_deposits', (select count(*) from public.coin_deposits where status = 'pending'),
    'pending_deposit_coins', coalesce((select sum(coins) from public.coin_deposits where status = 'pending'), 0),
    'approved_deposits', (select count(*) from public.coin_deposits where status = 'approved'),
    'rejected_deposits', (select count(*) from public.coin_deposits where status = 'rejected'),
    'approved_deposit_coins', coalesce((select sum(coins) from public.coin_deposits where status = 'approved'), 0),
    'pending_withdrawals', (select count(*) from public.withdrawals where status in ('requested', 'under_review')),
    'pending_withdrawal_coins', coalesce((select sum(amount) from public.withdrawals where status in ('requested', 'under_review')), 0),
    'approved_withdrawals', (select count(*) from public.withdrawals where status in ('approved', 'processing')),
    'paid_withdrawals', (select count(*) from public.withdrawals where status = 'paid'),
    'paid_withdrawal_coins', coalesce((select sum(amount) from public.withdrawals where status = 'paid'), 0),
    'rejected_withdrawals', (select count(*) from public.withdrawals where status = 'rejected')
  );
end $$;
revoke all on function public.payment_overview() from public, anon;
grant execute on function public.payment_overview() to authenticated;



-- OFFICIAL PAYMENT DETAILS (manual bank transfer only)
-- Account name: Peter etembe dan
-- Bank: OPay
-- Account number: 7034165194
-- Currency: NGN
-- Rate: 1 coin = 1 naira
-- Minimum purchase: 500 coins
-- Minimum withdrawal: 1000 coins

