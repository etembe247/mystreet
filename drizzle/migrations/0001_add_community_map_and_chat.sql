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
