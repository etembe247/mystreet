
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

select pg_temp.ensure_policy('public', 'communities', 'read communities',
  $ddl$create policy "read communities" on public.communities for select to authenticated using (true)$ddl$);
select pg_temp.ensure_policy('public', 'communities', 'request a community',
  $ddl$create policy "request a community" on public.communities for insert to authenticated with check (created_by = auth.uid())$ddl$);

select pg_temp.ensure_policy('public', 'memberships', 'own memberships',
  $ddl$create policy "own memberships" on public.memberships for select to authenticated using (user_id = auth.uid())$ddl$);
select pg_temp.ensure_policy('public', 'memberships', 'join a community',
  $ddl$create policy "join a community" on public.memberships for insert to authenticated with check (user_id = auth.uid())$ddl$);
select pg_temp.ensure_policy('public', 'memberships', 'leave a community',
  $ddl$create policy "leave a community" on public.memberships for delete to authenticated using (user_id = auth.uid())$ddl$);

select pg_temp.ensure_policy('public', 'community_follows', 'own follows',
  $ddl$create policy "own follows" on public.community_follows for select to authenticated using (user_id = auth.uid())$ddl$);
select pg_temp.ensure_policy('public', 'community_follows', 'follow a community',
  $ddl$create policy "follow a community" on public.community_follows for insert to authenticated with check (user_id = auth.uid())$ddl$);
select pg_temp.ensure_policy('public', 'community_follows', 'unfollow a community',
  $ddl$create policy "unfollow a community" on public.community_follows for delete to authenticated using (user_id = auth.uid())$ddl$);

select pg_temp.ensure_policy('public', 'profiles', 'read profiles',
  $ddl$create policy "read profiles" on public.profiles for select to authenticated using (true)$ddl$);
select pg_temp.ensure_policy('public', 'profiles', 'insert own profile',
  $ddl$create policy "insert own profile" on public.profiles for insert to authenticated with check (id = auth.uid())$ddl$);
select pg_temp.ensure_policy('public', 'profiles', 'update own profile',
  $ddl$create policy "update own profile" on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid())$ddl$);

select pg_temp.ensure_policy('public', 'posts', 'members read posts',
  $ddl$create policy "members read posts" on public.posts for select to authenticated using (public.is_member(community_id) and (not hidden or author_id = auth.uid()))$ddl$);
select pg_temp.ensure_policy('public', 'posts', 'followers read posts',
  $ddl$create policy "followers read posts" on public.posts for select to authenticated using (not hidden and exists (select 1 from public.community_follows f where f.user_id = auth.uid() and f.community_id = posts.community_id))$ddl$);
select pg_temp.ensure_policy('public', 'posts', 'group followers read posts',
  $ddl$create policy "group followers read posts" on public.posts for select to authenticated using (group_id is not null and not hidden and exists (select 1 from public.group_follows f where f.user_id = auth.uid() and f.group_id = posts.group_id))$ddl$);
select pg_temp.ensure_policy('public', 'posts', 'members post',
  $ddl$create policy "members post" on public.posts for insert to authenticated with check (author_id = auth.uid() and public.is_member(community_id) and hidden = false)$ddl$);
select pg_temp.ensure_policy('public', 'posts', 'group followers post',
  $ddl$create policy "group followers post" on public.posts for insert to authenticated with check (author_id = auth.uid() and hidden = false and group_id is not null and exists (select 1 from public.group_follows f where f.user_id = auth.uid() and f.group_id = posts.group_id))$ddl$);
select pg_temp.ensure_policy('public', 'posts', 'authors edit own posts',
  $ddl$create policy "authors edit own posts" on public.posts for update to authenticated using (author_id = auth.uid()) with check (author_id = auth.uid())$ddl$);
select pg_temp.ensure_policy('public', 'posts', 'delete own post',
  $ddl$create policy "delete own post" on public.posts for delete to authenticated using (author_id = auth.uid())$ddl$);

select pg_temp.ensure_policy('public', 'comments', 'read comments',
  $ddl$create policy "read comments" on public.comments for select to authenticated using (exists (select 1 from public.posts p where p.id = post_id))$ddl$);
select pg_temp.ensure_policy('public', 'comments', 'add comment',
  $ddl$create policy "add comment" on public.comments for insert to authenticated with check (author_id = auth.uid() and exists (select 1 from public.posts p where p.id = post_id and public.is_member(p.community_id)))$ddl$);
select pg_temp.ensure_policy('public', 'comments', 'authors edit own comments',
  $ddl$create policy "authors edit own comments" on public.comments for update to authenticated using (author_id = auth.uid()) with check (author_id = auth.uid())$ddl$);
select pg_temp.ensure_policy('public', 'comments', 'delete own comment',
  $ddl$create policy "delete own comment" on public.comments for delete to authenticated using (author_id = auth.uid())$ddl$);

select pg_temp.ensure_policy('public', 'reactions', 'read reactions',
  $ddl$create policy "read reactions" on public.reactions for select to authenticated using (exists (select 1 from public.posts p where p.id = post_id))$ddl$);
select pg_temp.ensure_policy('public', 'reactions', 'react',
  $ddl$create policy "react" on public.reactions for insert to authenticated with check (user_id = auth.uid() and exists (select 1 from public.posts p where p.id = post_id))$ddl$);
select pg_temp.ensure_policy('public', 'reactions', 'unreact',
  $ddl$create policy "unreact" on public.reactions for delete to authenticated using (user_id = auth.uid())$ddl$);

select pg_temp.ensure_policy('public', 'saves', 'own saves',
  $ddl$create policy "own saves" on public.saves for select to authenticated using (user_id = auth.uid())$ddl$);
select pg_temp.ensure_policy('public', 'saves', 'save',
  $ddl$create policy "save" on public.saves for insert to authenticated with check (user_id = auth.uid())$ddl$);
select pg_temp.ensure_policy('public', 'saves', 'unsave',
  $ddl$create policy "unsave" on public.saves for delete to authenticated using (user_id = auth.uid())$ddl$);

select pg_temp.ensure_policy('public', 'activities', 'own activities',
  $ddl$create policy "own activities" on public.activities for select to authenticated using (user_id = auth.uid())$ddl$);
select pg_temp.ensure_policy('public', 'activities', 'log own activity',
  $ddl$create policy "log own activity" on public.activities for insert to authenticated with check (user_id = auth.uid())$ddl$);

-- Groups: the public sees approved places only. A creator can see their own
-- pending group; an admin sees everything. Only an admin can set the status.
select pg_temp.ensure_policy('public', 'groups', 'read approved groups',
  $ddl$create policy "read approved groups" on public.groups for select to authenticated using (status = 'approved' or created_by = auth.uid() or public.is_group_admin())$ddl$);
select pg_temp.ensure_policy('public', 'groups', 'create a group',
  $ddl$create policy "create a group" on public.groups for insert to authenticated with check (created_by = auth.uid() and status = 'pending')$ddl$);
select pg_temp.ensure_policy('public', 'groups', 'group admins review groups',
  $ddl$create policy "group admins review groups" on public.groups for update to authenticated using (public.is_group_admin()) with check (public.is_group_admin())$ddl$);

select pg_temp.ensure_policy('public', 'group_follows', 'read group follows',
  $ddl$create policy "read group follows" on public.group_follows for select to authenticated using (true)$ddl$);
select pg_temp.ensure_policy('public', 'group_follows', 'follow a group',
  $ddl$create policy "follow a group" on public.group_follows for insert to authenticated with check (user_id = auth.uid() and exists (select 1 from public.groups g where g.id = group_id and g.status = 'approved'))$ddl$);
select pg_temp.ensure_policy('public', 'group_follows', 'unfollow a group',
  $ddl$create policy "unfollow a group" on public.group_follows for delete to authenticated using (user_id = auth.uid())$ddl$);

select pg_temp.ensure_policy('public', 'post_media', 'read post media',
  $ddl$create policy "read post media" on public.post_media for select to authenticated using (exists (select 1 from public.posts p where p.id = post_id))$ddl$);
select pg_temp.ensure_policy('public', 'post_media', 'attach post media',
  $ddl$create policy "attach post media" on public.post_media for insert to authenticated with check (user_id = auth.uid() and exists (select 1 from public.posts p where p.id = post_id and p.author_id = auth.uid()))$ddl$);
select pg_temp.ensure_policy('public', 'post_media', 'remove own post media',
  $ddl$create policy "remove own post media" on public.post_media for delete to authenticated using (user_id = auth.uid())$ddl$);

-- ----------------------------------------------------------------------------
-- 12. Storage: private post photos (community-scoped) + public avatars
-- ----------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('post-media', 'post-media', false)
on conflict (id) do nothing;

insert into storage.buckets (id, name, public)
values ('avatars', 'avatars', true)
on conflict (id) do nothing;

select pg_temp.ensure_policy('storage', 'objects', 'members read post media',
  $ddl$create policy "members read post media" on storage.objects for select to authenticated using (bucket_id = 'post-media' and public.is_member(((storage.foldername(name))[1])::uuid))$ddl$);
select pg_temp.ensure_policy('storage', 'objects', 'members upload post media',
  $ddl$create policy "members upload post media" on storage.objects for insert to authenticated with check (bucket_id = 'post-media' and public.is_member(((storage.foldername(name))[1])::uuid))$ddl$);
select pg_temp.ensure_policy('storage', 'objects', 'owners delete post media',
  $ddl$create policy "owners delete post media" on storage.objects for delete to authenticated using (bucket_id = 'post-media' and owner_id = auth.uid()::text)$ddl$);
select pg_temp.ensure_policy('storage', 'objects', 'group followers read post media',
  $ddl$create policy "group followers read post media" on storage.objects for select to authenticated using (bucket_id = 'post-media' and exists (select 1 from public.groups g join public.group_follows f on f.group_id = g.id where f.user_id = auth.uid() and g.community_id = ((storage.foldername(name))[1])::uuid))$ddl$);
select pg_temp.ensure_policy('storage', 'objects', 'group followers upload post media',
  $ddl$create policy "group followers upload post media" on storage.objects for insert to authenticated with check (bucket_id = 'post-media' and exists (select 1 from public.groups g join public.group_follows f on f.group_id = g.id where f.user_id = auth.uid() and g.community_id = ((storage.foldername(name))[1])::uuid))$ddl$);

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
