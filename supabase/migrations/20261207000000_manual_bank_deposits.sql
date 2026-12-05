-- ============================================================================
-- MY STREET — MANUAL BANK TRANSFERS
-- Deposits (official OPay account), cash out, and owner payment review.
--
-- Run AFTER install_full_backend.sql, schema.sql and
-- 20261206000000_monetization_ledger.sql. Safe to re-run.
--
-- Rules enforced by the database, not the browser:
--   * 1 coin = NGN 1. A deposit is credited ONLY by an administrator, and only
--     through public.ledger_apply, which writes an immutable ledger row.
--   * A member can never insert, update or delete a deposit or withdrawal row:
--     there are no client write policies. Every change goes through a
--     SECURITY DEFINER function that re-checks who is calling.
--   * One pending deposit per member, one deposit per client token (so a double
--     tap or a retried request can never create two records).
--   * Cash out requires a verified resident or a verified business, a 10-digit
--     account number, and enough available coins. The coins are reserved while
--     the request is open and returned if it is rejected.
--   * Receipts live in the PRIVATE payment-receipts bucket: a member reads only
--     their own folder, administrators read the queue.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Deposits: a bank transfer a member declares, waiting for review
-- ----------------------------------------------------------------------------
create table if not exists public.coin_deposits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  amount numeric(18,2) not null check (amount >= 500),
  coins numeric(18,2) not null,
  receipt_path text not null,
  narration text not null default '',
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected')),
  client_token text not null unique,
  review_note text not null default '',
  reviewed_by uuid references public.profiles (id) on delete set null,
  reviewed_at timestamptz,
  credited_transaction uuid references public.coin_transactions (id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists coin_deposits_user_idx on public.coin_deposits (user_id, created_at desc);
create index if not exists coin_deposits_status_idx on public.coin_deposits (status, created_at desc);

-- One open deposit at a time, so a member cannot stack unverified transfers.
create unique index if not exists coin_deposits_one_pending
  on public.coin_deposits (user_id) where status = 'pending';

revoke all on public.coin_deposits from anon, authenticated;
grant select on public.coin_deposits to authenticated;
grant all on public.coin_deposits to service_role;
alter table public.coin_deposits enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'coin_deposits' and policyname = 'own coin deposits'
  ) then
    create policy "own coin deposits" on public.coin_deposits for select to authenticated
      using (user_id = auth.uid() or public.is_platform_admin());
  end if;
end $$;

/*
 * Declare a transfer. The receipt must already be in the caller's own folder of
 * the private bucket: the client uploads it, then passes the path here.
 * Nothing is credited. The row waits for an administrator.
 */
create or replace function public.submit_coin_deposit(
  _amount numeric,
  _receipt_path text,
  _client_token text,
  _narration text default ''
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  _me uuid := auth.uid();
  _amount numeric := round(coalesce(_amount, 0), 2);
  _path text := btrim(coalesce(_receipt_path, ''));
  _token text := btrim(coalesce(_client_token, ''));
  _id uuid;
  _existing public.coin_deposits;
begin
  if _me is null then raise exception 'Sign in first'; end if;
  if _amount < 500 then
    raise exception 'The minimum purchase is 500 coins (NGN 500)';
  end if;
  if _amount <> floor(_amount) then
    raise exception 'Enter a whole naira amount';
  end if;
  if _path = '' or _path not like _me::text || '/%' then
    raise exception 'Upload the payment receipt first';
  end if;
  if _token = '' then raise exception 'Missing request token'; end if;

  select * into _existing from public.coin_deposits where client_token = _token;
  if _existing.id is not null then
    if _existing.user_id <> _me then raise exception 'Not allowed'; end if;
    return jsonb_build_object('ok', true, 'duplicate', true, 'id', _existing.id);
  end if;

  if exists (
    select 1 from public.coin_deposits where user_id = _me and status = 'pending'
  ) then
    raise exception 'You already have a deposit awaiting review';
  end if;

  insert into public.coin_deposits
    (user_id, amount, coins, receipt_path, narration, status, client_token)
  values
    (_me, _amount, _amount, _path, left(btrim(coalesce(_narration, '')), 200), 'pending', _token)
  returning id into _id;

  insert into public.notifications (user_id, kind, title, body)
  values (_me, 'deposit', 'Payment received for review',
          'Your coin purchase of ' || _amount || ' coins is awaiting administrator review. Coins are credited only after the transfer is confirmed.');

  if to_regclass('public.admin_audit') is not null then
    insert into public.admin_audit (actor_id, action, entity, entity_id, after_state)
    values (_me, 'payment.deposit_submitted', 'coin_deposit', _id,
            jsonb_build_object('amount', _amount, 'receipt', _path));
  end if;

  return jsonb_build_object('ok', true, 'id', _id, 'coins', _amount);
end $$;
revoke all on function public.submit_coin_deposit(numeric,text,text,text) from public, anon;
grant execute on function public.submit_coin_deposit(numeric,text,text,text) to authenticated;

/* Administrator decision. Approving is the ONLY way coins enter the wallet. */
create or replace function public.review_coin_deposit(
  _id uuid,
  _approve boolean,
  _note text default ''
) returns jsonb language plpgsql security definer set search_path = public as $$
declare _d public.coin_deposits; _tx uuid;
begin
  if not public.is_platform_admin() then raise exception 'Not allowed'; end if;

  select * into _d from public.coin_deposits where id = _id for update;
  if _d.id is null then raise exception 'Deposit not found'; end if;
  if _d.status <> 'pending' then raise exception 'This deposit has already been reviewed'; end if;

  if _approve then
    _tx := public.ledger_apply(
      _d.user_id, 'purchased', _d.coins, 'coin_purchase',
      'deposit:' || _d.id, 'Bank transfer deposit approved', _d.id::text, 'posted', auth.uid()
    );

    update public.coin_deposits
       set status = 'approved', reviewed_by = auth.uid(), reviewed_at = now(),
           review_note = left(coalesce(_note, ''), 500), credited_transaction = _tx
     where id = _id;

    insert into public.notifications (user_id, kind, title, body)
    values (_d.user_id, 'deposit', 'Coin purchase approved',
            'Your coin purchase has been approved. Your wallet has been credited with ' || _d.coins || ' coins.');
  else
    update public.coin_deposits
       set status = 'rejected', reviewed_by = auth.uid(), reviewed_at = now(),
           review_note = left(coalesce(_note, ''), 500)
     where id = _id;

    insert into public.notifications (user_id, kind, title, body)
    values (_d.user_id, 'deposit', 'Coin purchase rejected',
            'Your coin purchase was not approved: ' || coalesce(nullif(left(btrim(coalesce(_note, '')), 160), ''), 'the transfer could not be matched.'));
  end if;

  if to_regclass('public.admin_audit') is not null then
    insert into public.admin_audit (actor_id, action, entity, entity_id, before_state, after_state, reason)
    values (auth.uid(),
            case when _approve then 'payment.deposit_approved' else 'payment.deposit_rejected' end,
            'coin_deposit', _id,
            jsonb_build_object('status', 'pending'),
            jsonb_build_object('status', case when _approve then 'approved' else 'rejected' end,
                               'coins', _d.coins, 'ledger', _tx),
            left(coalesce(_note, ''), 500));
  end if;

  return jsonb_build_object('ok', true, 'status', case when _approve then 'approved' else 'rejected' end);
end $$;
revoke all on function public.review_coin_deposit(uuid,boolean,text) from public, anon;
grant execute on function public.review_coin_deposit(uuid,boolean,text) to authenticated;

-- ----------------------------------------------------------------------------
-- 2. Private receipt storage
-- ----------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('payment-receipts', 'payment-receipts', false)
on conflict (id) do nothing;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'upload own payment receipt'
  ) then
    create policy "upload own payment receipt" on storage.objects for insert to authenticated
      with check (
        bucket_id = 'payment-receipts'
        and (storage.foldername(name))[1] = auth.uid()::text
      );
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'read own payment receipt'
  ) then
    create policy "read own payment receipt" on storage.objects for select to authenticated
      using (
        bucket_id = 'payment-receipts'
        and ((storage.foldername(name))[1] = auth.uid()::text or public.is_platform_admin())
      );
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'delete own payment receipt'
  ) then
    create policy "delete own payment receipt" on storage.objects for delete to authenticated
      using (
        bucket_id = 'payment-receipts'
        and (storage.foldername(name))[1] = auth.uid()::text
        and public.is_platform_admin() = false
      );
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- 3. Cash out eligibility
-- ----------------------------------------------------------------------------
create or replace function public.withdrawal_eligibility(_user uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  _me uuid := coalesce(_user, auth.uid());
  _resident boolean := false;
  _business boolean := false;
  _blocked boolean := false;
begin
  if _me is null then
    return jsonb_build_object('eligible', false, 'resident', false, 'business', false,
                              'blocked', false, 'reason', 'signed_out');
  end if;

  select coalesce(p.address_verified, false) or coalesce(p.identity_verified, false)
    into _resident
    from public.profiles p where p.id = _me;

  if to_regclass('public.businesses') is not null then
    execute 'select exists (select 1 from public.businesses where owner_id = $1 and verification_status = ''verified'')'
      into _business using _me;
  end if;

  if to_regclass('public.account_enforcements') is not null then
    execute 'select exists (
               select 1 from public.account_enforcements
                where user_id = $1 and action in (''suspend'', ''ban'')
                  and revoked_at is null
                  and (expires_at is null or expires_at > now()))'
      into _blocked using _me;
  end if;

  return jsonb_build_object(
    'eligible', (coalesce(_resident, false) or coalesce(_business, false)) and not coalesce(_blocked, false),
    'resident', coalesce(_resident, false),
    'business', coalesce(_business, false),
    'blocked', coalesce(_blocked, false),
    'reason', case
                when coalesce(_blocked, false) then 'blocked'
                when coalesce(_resident, false) or coalesce(_business, false) then ''
                else 'unverified'
              end
  );
end $$;
revoke all on function public.withdrawal_eligibility(uuid) from public;
grant execute on function public.withdrawal_eligibility(uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- 4. Cash out: phone for the payout, lower minimum, verified accounts only
-- ----------------------------------------------------------------------------
alter table public.withdrawals add column if not exists phone text not null default '';

alter table public.withdrawals drop constraint if exists withdrawals_amount_check;
alter table public.withdrawals add constraint withdrawals_amount_check check (amount >= 1000);

-- The old four-argument signature is replaced, so drop it before recreating.
drop function if exists public.request_withdrawal(numeric, text, text, text);

create or replace function public.request_withdrawal(
  _amount numeric,
  _bank_name text,
  _account_number text,
  _account_name text,
  _phone text default ''
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  _me uuid := auth.uid();
  _fee numeric;
  _net numeric;
  _available numeric;
  _id uuid;
  _key uuid := gen_random_uuid();
  _eligibility jsonb;
begin
  if _me is null then raise exception 'Sign in first'; end if;
  if extract(day from current_date) > 7 then
    raise exception 'Withdrawals open on the 1st and close on the 7th';
  end if;
  if _amount is null or round(_amount, 2) < 1000 then
    raise exception 'Minimum withdrawal is 1,000 coins';
  end if;
  if btrim(coalesce(_bank_name, '')) = '' or btrim(coalesce(_account_name, '')) = ''
     or btrim(coalesce(_account_number, '')) = '' then
    raise exception 'Bank name, account number and account name are required';
  end if;
  if btrim(_account_number) !~ '^[0-9]{10}$' then
    raise exception 'Enter a 10-digit account number';
  end if;
  if _phone is not null and btrim(_phone) <> '' and btrim(_phone) !~ '^[0-9+][0-9 ]{6,19}$' then
    raise exception 'Enter a valid phone number';
  end if;

  _eligibility := public.withdrawal_eligibility(_me);
  if not coalesce((_eligibility ->> 'eligible')::boolean, false) then
    if coalesce((_eligibility ->> 'blocked')::boolean, false) then
      raise exception 'This account cannot withdraw while it is suspended or banned';
    end if;
    raise exception 'Cash withdrawals are available only to Verified Residents and Verified Businesses. Complete verification to unlock withdrawals.';
  end if;

  if exists (
    select 1 from public.withdrawals
    where user_id = _me and period = date_trunc('month', current_date)::date
      and status <> 'rejected'
  ) then
    raise exception 'You already requested a withdrawal this month';
  end if;

  select coins_available into _available from public.wallet_accounts where user_id = _me;
  if coalesce(_available, 0) < round(_amount, 2) then
    raise exception 'Not enough available coins';
  end if;

  _fee := round(_amount * 0.25, 2);
  _net := round(_amount - _fee, 2);

  /* The key is per request, not per month: a rejected request that is
     corrected and resubmitted must reserve coins again. */
  perform public.ledger_apply(_me, 'available', -_amount, 'withdrawal_request',
    'withdrawal-request:' || _key,
    'Withdrawal request reserved');
  perform public.ledger_apply(_me, 'reserved', _amount, 'withdrawal_request',
    'withdrawal-reserve:' || _key,
    'Withdrawal request reserved');

  insert into public.withdrawals
    (user_id, amount, fee, net, bank_name, account_number, account_name, phone, status, period)
  values
    (_me, round(_amount, 2), _fee, _net, btrim(_bank_name), btrim(_account_number),
     btrim(_account_name), left(btrim(coalesce(_phone, '')), 32), 'requested',
     date_trunc('month', current_date)::date)
  returning id into _id;

  insert into public.notifications (user_id, kind, title, body)
  values (_me, 'withdrawal', 'Withdrawal request received',
          'Your withdrawal request has been received and is awaiting review.');

  if to_regclass('public.admin_audit') is not null then
    insert into public.admin_audit (actor_id, action, entity, entity_id, after_state)
    values (_me, 'payment.withdrawal_requested', 'withdrawal', _id,
            jsonb_build_object('amount', round(_amount, 2), 'fee', _fee, 'net', _net));
  end if;

  return jsonb_build_object('ok', true, 'id', _id, 'fee', _fee, 'net', _net);
end $$;
revoke all on function public.request_withdrawal(numeric,text,text,text,text) from public, anon;
grant execute on function public.request_withdrawal(numeric,text,text,text,text) to authenticated;

-- ----------------------------------------------------------------------------
-- 5. Owner payment queues
-- ----------------------------------------------------------------------------
create or replace function public.admin_coin_deposits(
  _status text default 'all',
  _limit integer default 50,
  _offset integer default 0
) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  _rows jsonb;
  _total bigint;
  _status text := coalesce(nullif(btrim(_status), ''), 'all');
  _limit integer := greatest(1, least(coalesce(_limit, 50), 200));
  _offset integer := greatest(0, coalesce(_offset, 0));
begin
  if not public.is_platform_admin() then raise exception 'Not allowed'; end if;

  select count(*) into _total from public.coin_deposits d
   where _status = 'all' or d.status = _status;

  select coalesce(jsonb_agg(row_to_json(x) order by x.created_at desc), '[]'::jsonb)
    into _rows
    from (
      select d.id, d.user_id, p.username, p.display_name,
             (coalesce(p.address_verified, false) or coalesce(p.identity_verified, false)) as verified_resident,
             d.amount, d.coins, d.receipt_path, d.narration, d.status,
             d.review_note, d.created_at, d.reviewed_at
        from public.coin_deposits d
        join public.profiles p on p.id = d.user_id
       where _status = 'all' or d.status = _status
       order by d.created_at desc
       limit _limit offset _offset
    ) x;

  return jsonb_build_object('rows', _rows, 'total', _total);
end $$;
revoke all on function public.admin_coin_deposits(text,integer,integer) from public, anon;
grant execute on function public.admin_coin_deposits(text,integer,integer) to authenticated;

create or replace function public.admin_withdrawals(
  _status text default 'all',
  _limit integer default 50,
  _offset integer default 0
) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  _rows jsonb;
  _total bigint;
  _status text := coalesce(nullif(btrim(_status), ''), 'all');
  _limit integer := greatest(1, least(coalesce(_limit, 50), 200));
  _offset integer := greatest(0, coalesce(_offset, 0));
begin
  if not public.is_platform_admin() then raise exception 'Not allowed'; end if;

  select count(*) into _total from public.withdrawals w
   where _status = 'all' or w.status = _status;

  select coalesce(jsonb_agg(row_to_json(x) order by x.created_at desc), '[]'::jsonb)
    into _rows
    from (
      select w.id, w.user_id, p.username, p.display_name,
             case
               when coalesce(p.address_verified, false) or coalesce(p.identity_verified, false)
                 then 'Verified resident'
               when exists (
                 select 1 from public.businesses b
                  where b.owner_id = w.user_id and b.verification_status = 'verified'
               ) then 'Verified business'
               else 'Unverified'
             end as verification,
             w.amount, w.fee, w.net, w.bank_name, w.account_number, w.account_name,
             w.phone, w.status, w.reference, w.review_note, w.created_at, w.reviewed_at, w.paid_at
        from public.withdrawals w
        join public.profiles p on p.id = w.user_id
       where _status = 'all' or w.status = _status
       order by w.created_at desc
       limit _limit offset _offset
    ) x;

  return jsonb_build_object('rows', _rows, 'total', _total);
end $$;
revoke all on function public.admin_withdrawals(text,integer,integer) from public, anon;
grant execute on function public.admin_withdrawals(text,integer,integer) to authenticated;

-- A paid withdrawal is only ever created from an approved request; keep both
-- functions audited so "mark as paid" is traceable to a bank transfer.
create or replace function public.mark_withdrawal_paid(_id uuid, _reference text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _w public.withdrawals;
begin
  if not public.is_platform_admin() then raise exception 'Not allowed'; end if;
  select * into _w from public.withdrawals where id = _id for update;
  if _w.id is null then raise exception 'Withdrawal not found'; end if;
  if _w.status <> 'approved' then raise exception 'Approve the request first'; end if;
  if btrim(coalesce(_reference, '')) = '' then raise exception 'A payment reference is required'; end if;

  perform public.ledger_apply(_w.user_id, 'reserved', -_w.amount, 'withdrawal_paid',
    'withdrawal-paid-out:' || _id, 'Withdrawal paid out', _reference);
  perform public.ledger_apply(_w.user_id, 'withdrawn', _w.amount, 'withdrawal_paid',
    'withdrawal-paid-in:' || _id, 'Withdrawal paid out', _reference);

  update public.withdrawals
     set status = 'paid', paid_at = now(), reference = btrim(_reference)
   where id = _id;

  insert into public.notifications (user_id, kind, title, body)
  values (_w.user_id, 'withdrawal', 'Withdrawal marked as paid',
          'Your withdrawal has been marked as paid. ' || _w.net || ' coins were sent to '
          || _w.bank_name || ' ' || _w.account_number || '. Reference ' || btrim(_reference));

  if to_regclass('public.admin_audit') is not null then
    insert into public.admin_audit (actor_id, action, entity, entity_id, before_state, after_state, reason)
    values (auth.uid(), 'payment.withdrawal_paid', 'withdrawal', _id,
            jsonb_build_object('status', 'approved'),
            jsonb_build_object('status', 'paid', 'reference', btrim(_reference)),
            left(coalesce(_reference, ''), 500));
  end if;

  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.mark_withdrawal_paid(uuid,text) from public, anon;
grant execute on function public.mark_withdrawal_paid(uuid,text) to authenticated;

-- ----------------------------------------------------------------------------
-- 6. Payment totals for the owner console
-- ----------------------------------------------------------------------------
create or replace function public.payment_overview()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_platform_admin() then raise exception 'Not allowed'; end if;

  return jsonb_build_object(
    'pending_deposits', (select count(*) from public.coin_deposits where status = 'pending'),
    'pending_deposit_coins', coalesce((select sum(coins) from public.coin_deposits where status = 'pending'), 0),
    'approved_deposits', (select count(*) from public.coin_deposits where status = 'approved'),
    'rejected_deposits', (select count(*) from public.coin_deposits where status = 'rejected'),
    'approved_deposit_coins', coalesce((select sum(coins) from public.coin_deposits where status = 'approved'), 0),
    'pending_withdrawals', (select count(*) from public.withdrawals where status in ('requested', 'under_review')),
    'pending_withdrawal_coins', coalesce((select sum(amount) from public.withdrawals where status in ('requested', 'under_review')), 0),
    'approved_withdrawals', (select count(*) from public.withdrawals where status in ('approved', 'processing')),
    'paid_withdrawals', (select count(*) from public.withdrawals where status = 'paid'),
    'paid_withdrawal_coins', coalesce((select sum(amount) from public.withdrawals where status = 'paid'), 0),
    'rejected_withdrawals', (select count(*) from public.withdrawals where status = 'rejected')
  );
end $$;
revoke all on function public.payment_overview() from public, anon;
grant execute on function public.payment_overview() to authenticated;
