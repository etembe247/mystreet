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
