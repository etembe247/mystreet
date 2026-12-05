-- MY STREET — complete backend schema (business, inventory, invoices, receipts,
-- verification, moderation, notifications, groups, DMs, storage policies).
--
-- Run this ONCE against a database where 0000-0003 are already applied.
-- On a fresh project use supabase/install_full_backend.sql instead (same
-- content plus 0000-0003). It is wrapped in a transaction: if any statement
-- fails, nothing is changed.

begin;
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
/* 10. Moderators clear handled reports and flags                     */
/* ------------------------------------------------------------------ */
create policy "mods clear post reports" on public.reports for delete to authenticated using (public.is_mod());
create policy "mods clear message reports" on public.message_reports for delete to authenticated using (public.is_mod());
create policy "mods clear flags" on public.moderation_actions for delete to authenticated using (public.is_mod());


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

commit;
