-- MY STREET — complete backend for a FRESH Supabase project.
-- One file: core schema 0000-0003 + every feature table, function, policy,
-- bucket and grant from 0004-0005. Wrapped in a single transaction, so any
-- error leaves the database untouched.
--
-- Run ONCE in the Dashboard SQL editor (it runs as the project owner).
-- Afterwards run supabase/verify_backend.sql, then supabase/backend_proof.sql.
--
-- Do not run this on a database that already has the schema: it creates
-- tables and types and will stop with "already exists" (still no changes).

begin;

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

ALTER TABLE public.posts
  ADD COLUMN latitude double precision,
  ADD COLUMN longitude double precision,
  ADD COLUMN location_label text;

ALTER TABLE public.posts
  ADD CONSTRAINT posts_map_coordinates_complete CHECK (
    (latitude IS NULL AND longitude IS NULL)
    OR (latitude IS NOT NULL AND longitude IS NOT NULL AND location_label IS NOT NULL AND btrim(location_label) <> '')
  ),
  ADD CONSTRAINT posts_latitude_valid CHECK (latitude IS NULL OR latitude BETWEEN -90 AND 90),
  ADD CONSTRAINT posts_longitude_valid CHECK (longitude IS NULL OR longitude BETWEEN -180 AND 180);

CREATE TABLE public.community_places (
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
CREATE POLICY "members read community places" ON public.community_places FOR SELECT TO authenticated USING (public.is_member(community_id) OR public.is_mod());
CREATE POLICY "members add community places" ON public.community_places FOR INSERT TO authenticated WITH CHECK (created_by = auth.uid() AND public.is_member(community_id));
CREATE POLICY "creators update community places" ON public.community_places FOR UPDATE TO authenticated USING (created_by = auth.uid() OR public.is_mod()) WITH CHECK (created_by = auth.uid() OR public.is_mod());
CREATE POLICY "creators delete community places" ON public.community_places FOR DELETE TO authenticated USING (created_by = auth.uid() OR public.is_mod());

CREATE TABLE public.conversations (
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

CREATE TABLE public.conversation_members (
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
CREATE POLICY "members read conversations" ON public.conversations FOR SELECT TO authenticated USING (public.is_conversation_member(id) OR public.is_mod());
ALTER TABLE public.conversation_members ENABLE ROW LEVEL SECURITY;
CREATE POLICY "members read conversation membership" ON public.conversation_members FOR SELECT TO authenticated USING (public.is_conversation_member(conversation_id) OR public.is_mod());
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

CREATE TABLE public.user_blocks (
  blocker_id uuid NOT NULL DEFAULT auth.uid(),
  blocked_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_id, blocked_id),
  CONSTRAINT user_blocks_not_self CHECK (blocker_id <> blocked_id)
);
GRANT SELECT, INSERT, DELETE ON public.user_blocks TO authenticated;
GRANT ALL ON public.user_blocks TO service_role;
ALTER TABLE public.user_blocks ENABLE ROW LEVEL SECURITY;
CREATE POLICY "read own blocks" ON public.user_blocks FOR SELECT TO authenticated USING (blocker_id = auth.uid());
CREATE POLICY "block another user" ON public.user_blocks FOR INSERT TO authenticated WITH CHECK (blocker_id = auth.uid());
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

CREATE TABLE public.messages (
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
CREATE POLICY "members read messages" ON public.messages FOR SELECT TO authenticated USING (public.is_conversation_member(conversation_id) OR public.is_mod());
CREATE POLICY "members send messages" ON public.messages FOR INSERT TO authenticated WITH CHECK (sender_id = auth.uid() AND public.can_send_message(conversation_id));
CREATE POLICY "senders delete messages" ON public.messages FOR DELETE TO authenticated USING (sender_id = auth.uid() OR public.is_mod());

CREATE TABLE public.message_reactions (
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
CREATE POLICY "members read message reactions" ON public.message_reactions FOR SELECT TO authenticated USING (EXISTS (SELECT 1 FROM public.messages m WHERE m.id = message_id));
CREATE POLICY "members react to messages" ON public.message_reactions FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid() AND EXISTS (SELECT 1 FROM public.messages m WHERE m.id = message_id));
CREATE POLICY "remove own message reactions" ON public.message_reactions FOR DELETE TO authenticated USING (user_id = auth.uid());

CREATE TABLE public.message_reports (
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
CREATE POLICY "read own message reports" ON public.message_reports FOR SELECT TO authenticated USING (reporter_id = auth.uid() OR public.is_mod());
CREATE POLICY "members report messages" ON public.message_reports FOR INSERT TO authenticated WITH CHECK (reporter_id = auth.uid() AND EXISTS (SELECT 1 FROM public.messages m WHERE m.id = message_id));

CREATE POLICY "members read chat media" ON storage.objects FOR SELECT TO authenticated USING (bucket_id = 'chat-media' AND public.is_conversation_member(((storage.foldername(name))[1])::uuid));
CREATE POLICY "members upload chat media" ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = 'chat-media' AND public.can_send_message(((storage.foldername(name))[1])::uuid));
CREATE POLICY "senders delete chat media" ON storage.objects FOR DELETE TO authenticated USING (bucket_id = 'chat-media' AND owner_id = auth.uid()::text);

-- Supabase creates the supabase_realtime publication; a plain Postgres does not.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.messages;
    alter publication supabase_realtime add table public.message_reactions;
  end if;
end $$;

DROP POLICY "members read conversations" ON public.conversations;
CREATE POLICY "members read conversations" ON public.conversations FOR SELECT TO authenticated USING (
  public.is_conversation_member(id)
  OR (kind = 'community' AND public.is_member(community_id))
  OR public.is_mod()
);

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
CREATE TRIGGER messages_validate_reply BEFORE INSERT ON public.messages FOR EACH ROW EXECUTE FUNCTION public.validate_message_reply();

ALTER TABLE public.community_places
  ADD COLUMN photo_path text,
  ADD COLUMN hours text NOT NULL DEFAULT '',
  ADD COLUMN phone text NOT NULL DEFAULT '';
ALTER TABLE public.community_places DROP CONSTRAINT community_places_category_valid;
ALTER TABLE public.community_places ADD CONSTRAINT community_places_category_valid CHECK (category IN ('business','shop','service','restaurant','pharmacy','school','market','public_place','event','atm','hospital','petrol','mama_put','church','mosque'));
ALTER TABLE public.community_places ADD CONSTRAINT community_places_hours_length CHECK (char_length(hours) <= 160);
ALTER TABLE public.community_places ADD CONSTRAINT community_places_phone_length CHECK (char_length(phone) <= 30);

ALTER TABLE public.posts ADD COLUMN issue_type text;
ALTER TABLE public.posts ADD CONSTRAINT posts_issue_type_valid CHECK (issue_type IS NULL OR issue_type IN ('free','slow','heavy','blocked','checkpoint','accident','flood','road_blocked'));

CREATE POLICY "members read place photos" ON storage.objects FOR SELECT TO authenticated USING (bucket_id = 'place-photos' AND public.is_member(((storage.foldername(name))[1])::uuid));
CREATE POLICY "members upload place photos" ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = 'place-photos' AND public.is_member(((storage.foldername(name))[1])::uuid));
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
  add column username text,
  add column avatar_path text,
  add column bio text not null default '',
  add column phone text,
  add column phone_verified boolean not null default false,
  add column address_verified boolean not null default false,
  add column identity_verified boolean not null default false,
  add column nearby_opt_in boolean not null default false,
  add column allow_dm boolean not null default true,
  add column phone_public boolean not null default false,
  add column birth_year integer,
  add column username_changed_at timestamptz;

update public.profiles
  set username = 'user_' || substr(replace(id::text, '-', ''), 1, 10)
  where username is null;

alter table public.profiles alter column username set not null;
alter table public.profiles
  add constraint profiles_username_format check (username ~ '^[a-z0-9_]{3,20}$'),
  add constraint profiles_bio_length check (char_length(bio) <= 280),
  add constraint profiles_birth_year_valid check (birth_year is null or birth_year between 1900 and extract(year from now())::integer);
create unique index profiles_username_key on public.profiles (username);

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
create table public.community_follows (
  user_id uuid not null default auth.uid(),
  community_id uuid not null references public.communities(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, community_id)
);
grant select, insert, delete on public.community_follows to authenticated;
grant all on public.community_follows to service_role;
alter table public.community_follows enable row level security;
create policy "own follows" on public.community_follows for select to authenticated using (user_id = auth.uid());
create policy "follow a community" on public.community_follows for insert to authenticated with check (user_id = auth.uid());
create policy "unfollow a community" on public.community_follows for delete to authenticated using (user_id = auth.uid());

create policy "followers read posts" on public.posts for select to authenticated using (
  not hidden and exists (
    select 1 from public.community_follows f
    where f.user_id = auth.uid() and f.community_id = posts.community_id
  )
);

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
  add column media_path text,
  add column edited_at timestamptz;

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
create trigger posts_guard_edit before update on public.posts
  for each row execute function public.guard_post_edit();

insert into storage.buckets (id, name, public) values ('post-media', 'post-media', false)
  on conflict (id) do nothing;
create policy "members read post media" on storage.objects for select to authenticated
  using (bucket_id = 'post-media' and public.is_member(((storage.foldername(name))[1])::uuid));
create policy "members upload post media" on storage.objects for insert to authenticated
  with check (bucket_id = 'post-media' and public.is_member(((storage.foldername(name))[1])::uuid));
create policy "authors delete post media" on storage.objects for delete to authenticated
  using (bucket_id = 'post-media' and owner_id = auth.uid()::text);

/* ------------------------------------------------------------------ */
/* 4. Businesses and the business toolkit                              */
/* ------------------------------------------------------------------ */
create table public.businesses (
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
create index businesses_owner on public.businesses (owner_id);
create index businesses_listed on public.businesses (is_listed) where is_listed;
grant select, insert, update, delete on public.businesses to authenticated;
grant all on public.businesses to service_role;
alter table public.businesses enable row level security;

create or replace function public.is_business_owner(_business uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.businesses where id = _business and owner_id = auth.uid());
$$;
revoke all on function public.is_business_owner(uuid) from public;
grant execute on function public.is_business_owner(uuid) to authenticated;

create policy "owners read their business" on public.businesses for select to authenticated
  using (owner_id = auth.uid() or public.is_mod());
create policy "published businesses are public" on public.businesses for select to authenticated
  using (is_listed and verification_status = 'verified');
create policy "owners create their business" on public.businesses for insert to authenticated
  with check (owner_id = auth.uid() and verification_status in ('unverified','pending'));
create policy "owners update their business" on public.businesses for update to authenticated
  using (owner_id = auth.uid() or public.is_mod())
  with check (owner_id = auth.uid() or public.is_mod());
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
create trigger businesses_guard_flags before update on public.businesses
  for each row execute function public.guard_business_flags();

create table public.business_products (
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
create index business_products_business on public.business_products (business_id, name);
create index business_products_barcode on public.business_products (business_id, barcode);
grant select, insert, update, delete on public.business_products to authenticated;
grant all on public.business_products to service_role;
alter table public.business_products enable row level security;
create policy "owners manage products" on public.business_products for select to authenticated using (public.is_business_owner(business_id) or public.is_mod());
create policy "owners add products" on public.business_products for insert to authenticated with check (public.is_business_owner(business_id));
create policy "owners edit products" on public.business_products for update to authenticated using (public.is_business_owner(business_id)) with check (public.is_business_owner(business_id));
create policy "owners remove products" on public.business_products for delete to authenticated using (public.is_business_owner(business_id));

create table public.inventory_movements (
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
create index inventory_movements_product on public.inventory_movements (product_id, created_at desc);
grant select, insert on public.inventory_movements to authenticated;
grant all on public.inventory_movements to service_role;
alter table public.inventory_movements enable row level security;
create policy "owners read stock history" on public.inventory_movements for select to authenticated using (public.is_business_owner(business_id) or public.is_mod());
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

create table public.sales (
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
create index sales_business_created on public.sales (business_id, created_at desc);
grant select, insert, delete on public.sales to authenticated;
grant all on public.sales to service_role;
alter table public.sales enable row level security;
create policy "owners read sales" on public.sales for select to authenticated using (public.is_business_owner(business_id));
create policy "owners record sales" on public.sales for insert to authenticated with check (public.is_business_owner(business_id) and created_by = auth.uid());
create policy "owners delete sales" on public.sales for delete to authenticated using (public.is_business_owner(business_id));

create table public.sale_items (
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
create index sale_items_sale on public.sale_items (sale_id);
grant select, insert, delete on public.sale_items to authenticated;
grant all on public.sale_items to service_role;
alter table public.sale_items enable row level security;
create policy "owners read sale items" on public.sale_items for select to authenticated
  using (exists (select 1 from public.sales s where s.id = sale_id and public.is_business_owner(s.business_id)));
create policy "owners add sale items" on public.sale_items for insert to authenticated
  with check (exists (select 1 from public.sales s where s.id = sale_id and public.is_business_owner(s.business_id)));
create policy "owners remove sale items" on public.sale_items for delete to authenticated
  using (exists (select 1 from public.sales s where s.id = sale_id and public.is_business_owner(s.business_id)));

create table public.invoices (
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
create index invoices_business_created on public.invoices (business_id, created_at desc);
grant select, insert, update, delete on public.invoices to authenticated;
grant all on public.invoices to service_role;
alter table public.invoices enable row level security;
create policy "owners read invoices" on public.invoices for select to authenticated using (public.is_business_owner(business_id));
create policy "owners create invoices" on public.invoices for insert to authenticated with check (public.is_business_owner(business_id));
create policy "owners update invoices" on public.invoices for update to authenticated using (public.is_business_owner(business_id)) with check (public.is_business_owner(business_id));
create policy "owners delete invoices" on public.invoices for delete to authenticated using (public.is_business_owner(business_id));

create table public.invoice_items (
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
create index invoice_items_invoice on public.invoice_items (invoice_id);
grant select, insert, update, delete on public.invoice_items to authenticated;
grant all on public.invoice_items to service_role;
alter table public.invoice_items enable row level security;
create policy "owners read invoice items" on public.invoice_items for select to authenticated
  using (exists (select 1 from public.invoices i where i.id = invoice_id and public.is_business_owner(i.business_id)));
create policy "owners write invoice items" on public.invoice_items for insert to authenticated
  with check (exists (select 1 from public.invoices i where i.id = invoice_id and public.is_business_owner(i.business_id)));
create policy "owners update invoice items" on public.invoice_items for update to authenticated
  using (exists (select 1 from public.invoices i where i.id = invoice_id and public.is_business_owner(i.business_id)))
  with check (exists (select 1 from public.invoices i where i.id = invoice_id and public.is_business_owner(i.business_id)));
create policy "owners delete invoice items" on public.invoice_items for delete to authenticated
  using (exists (select 1 from public.invoices i where i.id = invoice_id and public.is_business_owner(i.business_id)));

create table public.share_links (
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
create policy "owners manage share links" on public.share_links for select to authenticated using (public.is_business_owner(business_id));
create policy "owners create share links" on public.share_links for insert to authenticated with check (public.is_business_owner(business_id));
create policy "owners revoke share links" on public.share_links for update to authenticated using (public.is_business_owner(business_id)) with check (public.is_business_owner(business_id));
create policy "owners delete share links" on public.share_links for delete to authenticated using (public.is_business_owner(business_id));

insert into storage.buckets (id, name, public) values ('business-media', 'business-media', false)
  on conflict (id) do nothing;
create policy "public reads listed business media" on storage.objects for select to authenticated
  using (
    bucket_id = 'business-media' and exists (
      select 1 from public.businesses b
      where b.id::text = (storage.foldername(name))[1] and b.is_listed and b.verification_status = 'verified'
    )
  );
create policy "owners read business media" on storage.objects for select to authenticated
  using (bucket_id = 'business-media' and public.is_business_owner(((storage.foldername(name))[1])::uuid));
create policy "owners upload business media" on storage.objects for insert to authenticated
  with check (bucket_id = 'business-media' and public.is_business_owner(((storage.foldername(name))[1])::uuid));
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
create table public.verification_requests (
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
create index verification_requests_status on public.verification_requests (status, created_at desc);
grant select, insert on public.verification_requests to authenticated;
grant update on public.verification_requests to authenticated;
grant all on public.verification_requests to service_role;
alter table public.verification_requests enable row level security;
create policy "own verification requests" on public.verification_requests for select to authenticated
  using (user_id = auth.uid() or public.is_mod());
create policy "request verification" on public.verification_requests for insert to authenticated
  with check (user_id = auth.uid() and status = 'pending' and reviewer_id is null);
create policy "mods review verification" on public.verification_requests for update to authenticated
  using (public.is_mod()) with check (public.is_mod());

insert into storage.buckets (id, name, public) values ('verification', 'verification', false)
  on conflict (id) do nothing;
create policy "owners read verification files" on storage.objects for select to authenticated
  using (bucket_id = 'verification' and ((storage.foldername(name))[1])::uuid = auth.uid());
create policy "mods read verification files" on storage.objects for select to authenticated
  using (bucket_id = 'verification' and public.is_mod());
create policy "owners upload verification files" on storage.objects for insert to authenticated
  with check (bucket_id = 'verification' and ((storage.foldername(name))[1])::uuid = auth.uid());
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
  add column description text not null default '',
  add column join_mode text not null default 'open',
  add column pinned_message_id uuid,
  add constraint conversations_join_mode_valid check (join_mode in ('open','approval')),
  add constraint conversations_description_length check (char_length(description) <= 500);

alter table public.conversation_members
  add column role text not null default 'member',
  add column status text not null default 'active',
  add constraint conversation_members_role_valid check (role in ('member','moderator','admin')),
  add constraint conversation_members_status_valid check (status in ('active','pending'));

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
create policy "admins update groups" on public.conversations for update to authenticated
  using (public.is_conversation_admin(id)) with check (public.is_conversation_admin(id));

grant delete on public.conversation_members to authenticated;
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
create policy "owners write avatars" on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and ((storage.foldername(name))[1])::uuid = auth.uid());
create policy "owners replace avatars" on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and ((storage.foldername(name))[1])::uuid = auth.uid());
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
create table public.notifications (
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
alter table public.notifications enable row level security;
create policy "own notifications" on public.notifications for select to authenticated using (user_id = auth.uid());
create policy "own notifications update" on public.notifications for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "own notifications delete" on public.notifications for delete to authenticated using (user_id = auth.uid());

create table public.moderation_actions (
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
create policy "mods read audit log" on public.moderation_actions for select to authenticated using (public.is_mod());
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
create policy "read comment reactions" on public.comment_reactions for select to authenticated
  using (exists (
    select 1 from public.comments c join public.posts p on p.id = c.post_id
    where c.id = comment_id and (public.is_member(p.community_id) or public.is_mod())
  ));
drop policy if exists "react to comments" on public.comment_reactions;
create policy "react to comments" on public.comment_reactions for insert to authenticated
  with check (user_id = auth.uid() and exists (
    select 1 from public.comments c join public.posts p on p.id = c.post_id
    where c.id = comment_id and public.is_member(p.community_id)
  ));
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
create policy "read own business follows" on public.business_follows for select to authenticated
  using (follower_id = auth.uid());
drop policy if exists "follow business" on public.business_follows;
create policy "follow business" on public.business_follows for insert to authenticated
  with check (follower_id = auth.uid() and exists (
    select 1 from public.businesses b where b.id = business_id and (b.catalogue_published or b.is_listed)
  ));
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
create policy "owners read contacts" on public.business_contacts for select to authenticated
  using (public.is_business_owner(business_id));
drop policy if exists "owners add contacts" on public.business_contacts;
create policy "owners add contacts" on public.business_contacts for insert to authenticated
  with check (public.is_business_owner(business_id));
drop policy if exists "owners update contacts" on public.business_contacts;
create policy "owners update contacts" on public.business_contacts for update to authenticated
  using (public.is_business_owner(business_id)) with check (public.is_business_owner(business_id));
drop policy if exists "owners delete contacts" on public.business_contacts;
create policy "owners delete contacts" on public.business_contacts for delete to authenticated
  using (public.is_business_owner(business_id));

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

/* ------------------------------------------------------------------ */
/* 11. Open community updates, realtime and residency checks          */
/* ------------------------------------------------------------------ */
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

commit;
