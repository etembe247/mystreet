-- ============================================================================
-- MY STREET — BACKEND PROOF
--
-- Run this in the Supabase SQL editor AFTER:
--   1. supabase/install_full_backend.sql
--   2. supabase/verify_backend.sql
--
-- What it does: creates two throwaway accounts plus a few real rows, then
-- tries to read/write them as the wrong user, as a signed-out visitor and as a
-- moderator. Every check prints "PASS ..." in the Notices tab. If any check
-- fails, the script stops with an error naming the failed check.
--
-- Everything happens inside one transaction that ends in ROLLBACK, so no test
-- user, community, business, invoice or message is left in your database.
-- ============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 0. Test accounts. Inserting into auth.users fires the app's signup trigger,
--    which must create the matching profile row. Token columns are left at
--    their defaults because GoTrue keeps unique indexes on them.
-- ---------------------------------------------------------------------------
insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) values
  ('11111111-1111-4111-8111-111111111111', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'proof.alice@example.test', '', now(), now(), now(),
   '{"provider":"email","providers":["email"]}', '{"display_name":"Proof Alice"}'),
  ('22222222-2222-4222-8222-222222222222', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'proof.bob@example.test', '', now(), now(), now(),
   '{"provider":"email","providers":["email"]}', '{"display_name":"Proof Bob"}'),
  ('33333333-3333-4333-8333-333333333333', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'proof.carol@example.test', '', now(), now(), now(),
   '{"provider":"email","providers":["email"]}', '{"display_name":"Proof Carol"}'),
  ('44444444-4444-4444-8444-444444444444', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'proof.mod@example.test', '', now(), now(), now(),
   '{"provider":"email","providers":["email"]}', '{"display_name":"Proof Mod"}');

-- ---------------------------------------------------------------------------
-- 1. Test helpers (dropped automatically by the rollback).
-- ---------------------------------------------------------------------------
create schema if not exists my_street_proof;
grant usage on schema my_street_proof to anon, authenticated, service_role;

create or replace function my_street_proof.become(_uid uuid) returns void
language plpgsql as $$
begin
  -- reset first: the SQL editor's session user is postgres (superuser), while
  -- anon and authenticated are not members of each other, so we always drop
  -- back to the session user before assuming the next identity.
  reset role;
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims',
    json_build_object('sub', _uid, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', _uid::text, true);
end $$;

create or replace function my_street_proof.become_anon() returns void
language plpgsql as $$
begin
  reset role;
  perform set_config('role', 'anon', true);
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  perform set_config('request.jwt.claim.sub', '', true);
end $$;

create or replace function my_street_proof.become_postgres() returns void
language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claims', '{}', true);
  perform set_config('request.jwt.claim.sub', '', true);
end $$;

-- Runs a query and requires it to return exactly _expected rows.
create or replace function my_street_proof.expect_rows(_label text, _sql text, _expected bigint)
returns void language plpgsql as $$
declare _n bigint;
begin
  execute format('with r as (%s) select count(*) from r', _sql) into _n;
  if _n <> _expected then
    raise exception 'FAIL  % (expected % row(s), got %)', _label, _expected, _n;
  end if;
  raise notice 'PASS  %', _label;
end $$;

-- Runs a query and requires a true boolean result.
create or replace function my_street_proof.expect_true(_label text, _sql text)
returns void language plpgsql as $$
declare _ok boolean;
begin
  execute format('select (%s)', _sql) into _ok;
  if _ok is not true then
    raise exception 'FAIL  % (expression was %)', _label, coalesce(_ok::text, 'null');
  end if;
  raise notice 'PASS  %', _label;
end $$;

-- Runs a statement and requires the database to refuse it (RLS / missing grant).
create or replace function my_street_proof.expect_denied(_label text, _sql text)
returns void language plpgsql as $$
begin
  begin
    execute _sql;
  exception when insufficient_privilege then
    raise notice 'PASS  %', _label;
    return;
  end;
  raise exception 'FAIL  % (the database allowed it)', _label;
end $$;

-- Runs a statement and requires any exception (a guard inside a function).
create or replace function my_street_proof.expect_refused(_label text, _sql text)
returns void language plpgsql as $$
begin
  begin
    execute _sql;
  exception when others then
    raise notice 'PASS  %', _label;
    return;
  end;
  raise exception 'FAIL  % (the call succeeded but should have been refused)', _label;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Seed data using the app's own accounts (this also proves the write
--    policies: every insert below is done as the signed-in owner).
-- ---------------------------------------------------------------------------
select my_street_proof.become('11111111-1111-4111-8111-111111111111');

insert into public.communities (id, name, kind)
values ('c0000000-0000-4000-8000-000000000001', 'Proof Street', 'street');

insert into public.memberships (user_id, community_id)
values ('11111111-1111-4111-8111-111111111111', 'c0000000-0000-4000-8000-000000000001');

update public.profiles
  set community_id = 'c0000000-0000-4000-8000-000000000001'
  where id = '11111111-1111-4111-8111-111111111111';

insert into public.posts (id, community_id, author_id, body)
values ('e0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000001',
        '11111111-1111-4111-8111-111111111111', 'Proof post from Alice');

insert into public.comments (id, post_id, author_id, body)
values ('f0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000001',
        '11111111-1111-4111-8111-111111111111', 'First draft');

insert into public.businesses (id, owner_id, name, category, description)
values ('b0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111',
        'Proof Provisions', 'shop', 'Proof business');

insert into public.business_products (id, business_id, name, price, cost_price, stock, published)
values ('d0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001',
        'Proof bag of rice', 100, 60, 0, true);

select public.adjust_stock('d0000000-0000-4000-8000-000000000001', 5, 'initial', 'proof seed');

insert into public.invoices (id, business_id, number, customer_name, total)
values ('a0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000001',
        'INV-PROOF-0001', 'Proof Customer', 100);

-- Bob joins the same street, then Alice opens a direct chat with him.
select my_street_proof.become('22222222-2222-4222-8222-222222222222');
insert into public.memberships (user_id, community_id)
values ('22222222-2222-4222-8222-222222222222', 'c0000000-0000-4000-8000-000000000001');

select my_street_proof.become('11111111-1111-4111-8111-111111111111');

do $$
declare _conv uuid;
begin
  _conv := public.create_direct_conversation('22222222-2222-4222-8222-222222222222');
  insert into public.messages (id, conversation_id, sender_id, body)
  values ('a9999999-0000-4000-8000-000000000001', _conv,
          '11111111-1111-4111-8111-111111111111', 'Private proof message');
end $$;

-- The moderator flag is granted by the database owner, never by a client.
select my_street_proof.become_postgres();
insert into public.user_roles (user_id, role)
values ('44444444-4444-4444-8444-444444444444', 'moderator');

-- ---------------------------------------------------------------------------
-- 3. PROOFS
-- ---------------------------------------------------------------------------
-- accounts and profiles
select my_street_proof.expect_rows('signup trigger created a profile for every new account',
  $$select 1 from public.profiles
    where id in ('11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222',
                 '33333333-3333-4333-8333-333333333333','44444444-4444-4444-8444-444444444444')$$, 4);

select my_street_proof.expect_true('new accounts start with a valid unique username',
  $$select bool_and(username ~ '^[a-z0-9_]{3,20}$')
    from public.profiles
    where id in ('11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222')$$);

select my_street_proof.expect_true('a second account cannot claim a taken username',
  $$select public.username_available('user_' || substr(replace('11111111-1111-4111-8111-111111111111','-',''), 1, 10)) is false$$);

-- signed-out visitors
select my_street_proof.become_anon();
select my_street_proof.expect_denied('signed-out visitors cannot read profiles',
  $$select * from public.profiles$$);
select my_street_proof.expect_denied('signed-out visitors cannot read posts',
  $$select * from public.posts$$);
select my_street_proof.expect_denied('signed-out visitors cannot read messages',
  $$select * from public.messages$$);
select my_street_proof.expect_denied('signed-out visitors cannot read businesses',
  $$select * from public.businesses$$);
select my_street_proof.expect_denied('signed-out visitors cannot read invoices',
  $$select * from public.invoices$$);
select my_street_proof.expect_denied('signed-out visitors cannot insert a business',
  $$insert into public.businesses (name) values ('Fake shop')$$);

select my_street_proof.expect_true('an unpublished catalogue returns nothing',
  $$select public.public_catalogue('b0000000-0000-4000-8000-000000000001') is null$$);

select my_street_proof.become('11111111-1111-4111-8111-111111111111');
update public.businesses set catalogue_published = true
  where id = 'b0000000-0000-4000-8000-000000000001';

select my_street_proof.become_anon();
select my_street_proof.expect_true('a published catalogue is readable without signing in',
  $$select public.public_catalogue('b0000000-0000-4000-8000-000000000001')->'business'->>'name' = 'Proof Provisions'$$);
select my_street_proof.expect_true('the public catalogue never exposes cost price or stock',
  $$select not ((public.public_catalogue('b0000000-0000-4000-8000-000000000001')->'products'->0) ? 'cost_price')
        and not ((public.public_catalogue('b0000000-0000-4000-8000-000000000001')->'products'->0) ? 'stock')$$);

-- another signed-in account (Bob)
select my_street_proof.become('22222222-2222-4222-8222-222222222222');
select my_street_proof.expect_rows('a neighbour cannot read a business they do not own',
  $$select 1 from public.businesses where id = 'b0000000-0000-4000-8000-000000000001'$$, 0);
select my_street_proof.expect_rows('a neighbour cannot read products',
  $$select 1 from public.business_products$$, 0);
select my_street_proof.expect_rows('a neighbour cannot read stock history',
  $$select 1 from public.inventory_movements$$, 0);
select my_street_proof.expect_rows('a neighbour cannot read invoices',
  $$select 1 from public.invoices$$, 0);
select my_street_proof.expect_rows('a neighbour cannot read receipts',
  $$select 1 from public.sales$$, 0);
select my_street_proof.expect_rows('a neighbour cannot read sale items',
  $$select 1 from public.sale_items$$, 0);
select my_street_proof.expect_denied('a neighbour cannot create an invoice for that business',
  $$insert into public.invoices (business_id, number) values ('b0000000-0000-4000-8000-000000000001', 'INV-HACK')$$);
select my_street_proof.expect_denied('a neighbour cannot add a product to that business',
  $$insert into public.business_products (business_id, name) values ('b0000000-0000-4000-8000-000000000001', 'Hacked')$$);
select my_street_proof.expect_rows('a neighbour cannot change a price',
  $$update public.business_products set price = 1 where id = 'd0000000-0000-4000-8000-000000000001' returning id$$, 0);
select my_street_proof.expect_refused('a neighbour cannot adjust stock through the app function',
  $$select public.adjust_stock('d0000000-0000-4000-8000-000000000001', 100, 'received', 'hack')$$);
select my_street_proof.expect_refused('a neighbour cannot ring up a sale on that business',
  $$select public.complete_sale('b0000000-0000-4000-8000-000000000001',
      '[{"product_id":"d0000000-0000-4000-8000-000000000001","name":"x","quantity":1,"unit_price":1}]'::jsonb)$$);
select my_street_proof.expect_rows('a neighbour cannot edit someone else''s comment',
  $$update public.comments set body = 'hacked' where id = 'f0000000-0000-4000-8000-000000000001' returning id$$, 0);
select my_street_proof.expect_denied('a neighbour cannot make themselves an admin',
  $$insert into public.user_roles (user_id, role) values ('22222222-2222-4222-8222-222222222222', 'admin')$$);
select my_street_proof.expect_refused('a neighbour cannot review verification requests',
  $$select public.review_verification('a0000000-0000-4000-8000-000000000002', true)$$);
select my_street_proof.expect_rows('a neighbour cannot read another member''s notifications',
  $$select 1 from public.notifications where user_id = '11111111-1111-4111-8111-111111111111'$$, 0);

-- group / DM isolation
select my_street_proof.expect_rows('a direct-chat participant can read the message',
  $$select 1 from public.messages
    where conversation_id = (select conversation_id from public.conversation_members
                             where user_id = '22222222-2222-4222-8222-222222222222')$$, 1);

select my_street_proof.become('33333333-3333-4333-8333-333333333333');
select my_street_proof.expect_rows('an outsider cannot read that direct chat',
  $$select 1 from public.messages$$, 0);
select my_street_proof.expect_rows('an outsider cannot read posts of a street they have not joined',
  $$select 1 from public.posts$$, 0);
select my_street_proof.expect_refused('an outsider cannot open a direct chat with a stranger',
  $$select public.create_direct_conversation('11111111-1111-4111-8111-111111111111')$$);
select my_street_proof.expect_denied('an outsider cannot post into that street',
  $$insert into public.posts (community_id, body) values ('c0000000-0000-4000-8000-000000000001', 'intruder')$$);

-- the owner and moderators
select my_street_proof.become('11111111-1111-4111-8111-111111111111');
select my_street_proof.expect_rows('the owner reads their own business',
  $$select 1 from public.businesses where id = 'b0000000-0000-4000-8000-000000000001'$$, 1);
select my_street_proof.expect_rows('the owner edits their own comment',
  $$update public.comments set body = 'Edited by the author' where id = 'f0000000-0000-4000-8000-000000000001' returning id$$, 1);
select my_street_proof.expect_true('the edit stamps edited_at',
  $$select edited_at is not null from public.comments where id = 'f0000000-0000-4000-8000-000000000001'$$);
select public.adjust_stock('d0000000-0000-4000-8000-000000000001', 2, 'received', 'restock');
select my_street_proof.expect_true('the owner can restock and stock history is written',
  $$select stock = 7 and exists (select 1 from public.inventory_movements
                                 where product_id = 'd0000000-0000-4000-8000-000000000001')
    from public.business_products where id = 'd0000000-0000-4000-8000-000000000001'$$);
select my_street_proof.expect_true('the owner can complete a sale',
  $$select (public.complete_sale('b0000000-0000-4000-8000-000000000001',
      '[{"product_id":"d0000000-0000-4000-8000-000000000001","name":"Proof bag of rice","quantity":1,"unit_price":100}]'::jsonb,
      0, 0, 100, 'cash', 'Walk-in', '')->>'total')::numeric = 100$$);
select my_street_proof.expect_true('the sale reduced stock and wrote a receipt',
  $$select (select stock from public.business_products where id = 'd0000000-0000-4000-8000-000000000001') = 6
        and (select count(*) from public.sales where business_id = 'b0000000-0000-4000-8000-000000000001') = 1$$);
select my_street_proof.expect_rows('the owner can file a report about their own street content',
  $$select public.report_content('post', 'e0000000-0000-4000-8000-000000000001', 'proof report')$$, 1);

select my_street_proof.become('44444444-4444-4444-8444-444444444444');
select my_street_proof.expect_rows('a moderator can read the business',
  $$select 1 from public.businesses where id = 'b0000000-0000-4000-8000-000000000001'$$, 1);
select my_street_proof.expect_rows('a moderator can read the report queue',
  $$select 1 from public.reports where post_id = 'e0000000-0000-4000-8000-000000000001'$$, 1);

-- storage rules
select my_street_proof.become_postgres();
select my_street_proof.expect_true('all six media buckets exist',
  $$select count(*) = 6 from storage.buckets
    where id in ('avatars','post-media','chat-media','place-photos','business-media','verification')$$);
select my_street_proof.expect_true('only avatars is a public bucket',
  $$select bool_and(public) filter (where id = 'avatars')
        and not bool_or(public) filter (where id <> 'avatars')
    from storage.buckets
    where id in ('avatars','post-media','chat-media','place-photos','business-media','verification')$$);

-- signed-out visitors again, with the last word on the private tables
select my_street_proof.become_anon();
select my_street_proof.expect_denied('ANON key holders cannot read invoice tables',
  $$select * from public.invoice_items$$);
select my_street_proof.expect_denied('ANON key holders cannot read share links',
  $$select * from public.share_links$$);

-- ---------------------------------------------------------------------------
-- 3b. Super Admin control centre
-- ---------------------------------------------------------------------------

-- Provision the platform owner through the server-only path.
select my_street_proof.become_postgres();
perform set_config('my_street.owner_provision', 'on', true);
select public.provision_platform_owner('11111111-1111-4111-8111-111111111111', 'Proof owner');

select my_street_proof.become('11111111-1111-4111-8111-111111111111');
select my_street_proof.expect_true('the provisioned owner is recognised as Super Admin',
  $$select (public.admin_me()->>'is_owner')::boolean$$);
select my_street_proof.expect_true('the owner holds the full control permission set',
  $$select 'private_messages' = any(public.admin_permissions_of('11111111-1111-4111-8111-111111111111'))
        and 'settings' = any(public.admin_permissions_of('11111111-1111-4111-8111-111111111111'))$$);

-- A non-admin cannot grant themselves (or anyone) an administrative role.
select my_street_proof.become('22222222-2222-4222-8222-222222222222');
select my_street_proof.expect_refused('a neighbour cannot grant themselves an admin role',
  $$select public.admin_grant_role('22222222-2222-4222-8222-222222222222', 'moderator', null, '{}'::text[], 'self')$$);
select my_street_proof.expect_denied('a neighbour cannot insert an admin role row',
  $$insert into public.admin_roles (user_id, role) values ('22222222-2222-4222-8222-222222222222', 'moderator')$$);
select my_street_proof.expect_refused('a neighbour cannot insert a super admin role row',
  $$insert into public.admin_roles (user_id, role) values ('22222222-2222-4222-8222-222222222222', 'super_admin')$$);

-- DM access: private conversations are never listed and a reported message is required.
select my_street_proof.become('11111111-1111-4111-8111-111111111111');
insert into public.conversations (id, kind, title)
  values ('d0000000-0000-4000-8000-000000000099', 'direct', '');
insert into public.conversation_members (conversation_id, user_id, role, status)
  values ('d0000000-0000-4000-8000-000000000099', '11111111-1111-4111-8111-111111111111', 'member', 'active'),
         ('d0000000-0000-4000-8000-000000000099', '22222222-2222-4222-8222-222222222222', 'member', 'active');
insert into public.messages (id, conversation_id, sender_id, body)
  values ('a0000000-0000-4000-8000-000000000099', 'd0000000-0000-4000-8000-000000000099',
          '11111111-1111-4111-8111-111111111111', 'Private proof message');

select my_street_proof.expect_rows('admin conversation listing never includes direct conversations',
  $$select 1 from public.admin_conversations('', null, 100, 0) where kind = 'direct'$$, 0);

select my_street_proof.expect_refused('a private message cannot be opened without a report',
  $$select public.admin_read_reported_message('a0000000-0000-4000-8000-000000000099', 'Routine look around')$$);

-- Bob reports the message; then the owner can read it and an access log row is written.
select my_street_proof.become('22222222-2222-4222-8222-222222222222');
select public.report_content('message', 'a0000000-0000-4000-8000-000000000099', 'Harassment');

select my_street_proof.become('11111111-1111-4111-8111-111111111111');
select my_street_proof.expect_true('a reported private message can be read with a reason',
  $$select (public.admin_read_reported_message('a0000000-0000-4000-8000-000000000099', 'Investigating the harassment report'))->>'body' = 'Private proof message'$$);
select my_street_proof.expect_rows('opening a reported message writes an access log entry',
  $$select 1 from public.conversation_access_log where message_id = 'a0000000-0000-4000-8000-000000000099'$$, 1);

-- ---------------------------------------------------------------------------
-- 4. Finish. Nothing from this test is kept.
-- ---------------------------------------------------------------------------
select 'ALL BACKEND PROOFS PASSED' as result;
rollback;
