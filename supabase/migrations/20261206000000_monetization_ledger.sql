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

create index if not exists withdrawals_status_idx on public.withdrawals (status, created_at desc);
create unique index if not exists withdrawals_one_per_period on public.withdrawals (user_id, period)
  where status <> 'rejected';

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
