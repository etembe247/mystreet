-- MY STREET — closes the remaining feature gaps.
-- Apply after 0004. Everything here is additive and protected by row level
-- security; nothing private (stock, cost prices, invoices, contacts) is ever
-- readable by another account.

/* ------------------------------------------------------------------ */
/* 1. Comment edits and reactions                                      */
/* ------------------------------------------------------------------ */
alter table public.comments add column if not exists edited_at timestamptz;

-- 0000 granted select/insert/delete only; without update the edit policy is dead.
grant update on public.comments to authenticated;

drop policy if exists "authors edit own comments" on public.comments;
create policy "authors edit own comments" on public.comments for update to authenticated
  using (author_id = auth.uid()) with check (author_id = auth.uid());

create or replace function public.guard_comment_edit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.author_id := old.author_id;
  new.post_id := old.post_id;
  new.parent_id := old.parent_id;
  if new.body is distinct from old.body then
    new.edited_at := now();
  end if;
  return new;
end $$;
drop trigger if exists comments_guard_edit on public.comments;
create trigger comments_guard_edit before update on public.comments
  for each row execute function public.guard_comment_edit();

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
