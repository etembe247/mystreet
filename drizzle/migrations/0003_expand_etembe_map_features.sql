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
