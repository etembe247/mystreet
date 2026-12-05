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
