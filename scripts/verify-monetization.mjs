/**
 * Verifies supabase/migrations/20261206000000_monetization_ledger.sql against a
 * real PostgreSQL engine (PGlite), on top of the two install files it extends.
 *
 *   node scripts/verify-monetization.mjs
 *
 * It loads, in order: install_full_backend.sql, schema.sql, the migration (twice,
 * to prove it is idempotent), then exercises every financial flow.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";

const failFast = (err) => {
  const e = err ?? {};
  console.error("\nFAILED:", e.message ?? String(err), e.detail ?? "", e.hint ?? "", e.where ?? "");
  if (typeof e.query === "string") console.error("QUERY:", e.query.slice(0, 400));
  if (e.params !== undefined) console.error("PARAMS:", JSON.stringify(e.params));
  process.exit(1);
};
process.on("unhandledRejection", failFast);
process.on("uncaughtException", failFast);

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const INSTALL = readFileSync(path.join(ROOT, "supabase/install_full_backend.sql"), "utf8");
const SCHEMA = readFileSync(path.join(ROOT, "supabase/schema.sql"), "utf8");
const MIGRATION = readFileSync(
  path.join(ROOT, process.env.MIGRATION_FILE ?? "supabase/migrations/20261206000000_monetization_ledger.sql"),
  "utf8"
);

const SUPABASE_STUBS = `
create schema if not exists auth;
create schema if not exists storage;

create table if not exists auth.users (
  id uuid primary key default gen_random_uuid(),
  email text,
  phone text,
  raw_user_meta_data jsonb not null default '{}'::jsonb,
  email_confirmed_at timestamptz,
  created_at timestamptz not null default now()
);

create or replace function auth.uid() returns uuid
language sql stable as $$
  select nullif(current_setting('request.jwt.claims', true)::jsonb ->> 'sub', '')::uuid;
$$;

create or replace function auth.jwt() returns jsonb
language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb);
$$;

create table if not exists storage.buckets (
  id text primary key, name text, public boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists storage.objects (
  id uuid primary key default gen_random_uuid(), bucket_id text, name text,
  owner_id text, metadata jsonb
);

create or replace function storage.foldername(name text) returns text[]
language sql immutable as $$ select string_to_array(name, '/'); $$;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if;
end $$;
`;

const OWNER = "11111111-1111-4111-8111-111111111111";
const INVITEE = "22222222-2222-4222-8222-222222222222";
const ADMIN = "33333333-3333-4333-8333-333333333333";
const VIEWER1 = "44444444-4444-4444-8444-444444444444";

let checks = 0;
const failures = [];

function expect(condition, label) {
  checks += 1;
  if (!condition) {
    failures.push(label);
    console.log(`  FAIL  ${label}`);
  }
}

const db = new PGlite();

async function q(sql, params) {
  const result = await db.query(sql, params);
  return result.rows;
}

async function one(sql, params) {
  const rows = await q(sql, params);
  return rows[0];
}

async function asUser(id, email = "") {
  await db.exec("reset role");
  await q("select set_config('request.jwt.claims', $1, false)", [
    JSON.stringify({ sub: id, email, role: "authenticated" }),
  ]);
  await db.exec("set role authenticated");
}

async function asService() {
  await db.exec("reset role");
  await q("select set_config('request.jwt.claims', '{}', false)");
  await db.exec("set role service_role");
}

async function asPostgres() {
  await db.exec("reset role");
  await q("select set_config('request.jwt.claims', '{}', false)");
}

async function expectError(fn, label) {
  let failed = false;
  try {
    await fn();
  } catch {
    failed = true;
  }
  expect(failed, label);
}

console.log("loading Supabase stubs + install_full_backend.sql + schema.sql + migration ...");
await db.exec(SUPABASE_STUBS);
await db.exec(INSTALL);
await db.exec(SCHEMA);
await db.exec(MIGRATION);
console.log("running the migration a second time (idempotency) ...");
await db.exec(MIGRATION);

/* ---------------------------------------------------------------- fixtures */
await db.exec(`
insert into auth.users (id, email, raw_user_meta_data, email_confirmed_at) values
  ('${OWNER}', 'owner@test.dev', '{"username":"owner","display_name":"Owner"}', now()),
  ('${INVITEE}', 'invitee@test.dev', '{"username":"invitee"}', now()),
  ('${ADMIN}', 'etembe247@gmail.com', '{"username":"streetadmin"}', now()),
  ('${VIEWER1}', 'viewer1@test.dev', '{"username":"viewer1"}', now());

insert into auth.users (id, email, raw_user_meta_data, email_confirmed_at)
select ('00000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid,
       'neighbour' || g || '@test.dev',
       jsonb_build_object('username', 'neighbour' || g),
       now()
from generate_series(1, 60) g;
`);

const community = await one(`
insert into public.communities (name, kind, area, status, created_by)
values ('Verify Street', 'street', 'Ikeja, Lagos', 'verified', '${OWNER}') returning id`);
const post = await one(`
insert into public.posts (community_id, author_id, body)
values ('${community.id}', '${OWNER}', 'A real post used to verify earnings.')
returning id`);

/* ------------------------------------------------------------ 1. wallet base */
await asUser(OWNER, "owner@test.dev");
let wallet = await one("select public.wallet_summary() as w");
expect(Number(wallet.w.purchased) === 0, "a new wallet starts at zero");
expect(typeof wallet.w.referral_code === "string" && wallet.w.referral_code.length === 8,
  "every profile gets an 8-character referral code");
expect(wallet.w.is_monetized === false, "monetization starts off");

/* ------------------------------------------------------- 2. engagement events */
await asUser(VIEWER1, "viewer1@test.dev");
let ev = await one(`select public.record_post_event('${post.id}','view', null) as r`);
expect(ev.r.ok === true, "a neighbour can record a view");
ev = await one(`select public.record_post_event('${post.id}','view', null) as r`);
expect(ev.r.reason === "duplicate", "the same user cannot record two views in a day");

ev = await one(`select public.record_post_event('${post.id}','comment', 'c1') as r`);
expect(ev.r.ok === true, "a comment event is recorded");
await one(`select public.record_post_event('${post.id}','comment', 'c2') as r`);
await one(`select public.record_post_event('${post.id}','comment', 'c3') as r`);
ev = await one(`select public.record_post_event('${post.id}','comment', 'c4') as r`);
expect(ev.r.reason === "daily_cap", "a fourth comment by one user in a day is refused");

await asUser(OWNER, "owner@test.dev");
ev = await one(`select public.record_post_event('${post.id}','view', null) as r`);
expect(ev.r.reason === "self", "self-engagement never counts");

/* 120 neighbours view the post: 120 * 0.03 = 3.60 -> FLOOR 3 coins */
await asPostgres();
await db.exec(`
insert into public.post_events (post_id, owner_id, actor_id, kind, event_day, dedupe)
select '${post.id}', '${OWNER}', u.id, 'view', current_date,
       'view:${post.id}:' || u.id || ':' || current_date
from auth.users u
where u.email like 'neighbour%@test.dev'
on conflict (dedupe) do nothing;
`);

let settled = await one("select public.settle_post_earnings(current_date) as r");
expect(settled.r.settled === 1, "daily settlement writes one row for the day");
const earning = await one("select * from public.post_earnings where post_id = $1", [post.id]);
expect(Number(earning.amount) === 1, `FLOOR applies to the day total, not per event (60 views = 1.80 -> 1, got ${earning.amount})`);
expect(earning.status === "pending", "earnings stay pending for three days");

await asUser(OWNER, "owner@test.dev");
wallet = await one("select public.wallet_summary() as w");
expect(Number(wallet.w.pending) === 1, "pending earnings appear in the wallet");

/* re-running the same day must not pay twice */
await asPostgres();
settled = await one("select public.settle_post_earnings(current_date) as r");
expect(settled.r.settled === 0, "settlement is idempotent for the same day");

/* ------------------------------------------------- 3. three-day release hold */
await db.exec(`
update public.post_earnings set release_at = now() - interval '1 minute' where post_id = '${post.id}';
`);
const released = await one("select public.release_due_earnings() as r");
expect(released.r.released === 1, "due earnings are released");
await asUser(OWNER, "owner@test.dev");
wallet = await one("select public.wallet_summary() as w");
expect(Number(wallet.w.available) === 1 && Number(wallet.w.pending) === 0,
  "released coins move from pending to available");

/* ------------------------------------------------------ 4. admin funding + activation */
await asUser(ADMIN, "etembe247@gmail.com");
const adjusted = await one(`select public.admin_adjust_coins('${OWNER}', 100, 'promo', 'Verification grant') as r`);
expect(adjusted.r.ok === true, "an administrator can adjust a balance with a reason");
const audit = await one("select * from public.coin_adjustments order by created_at desc limit 1");
expect(audit && Number(audit.adjustment) === 100 && audit.reason === "Verification grant",
  "every adjustment is recorded in the audit table");

await asUser(OWNER, "owner@test.dev");
const activation = await one("select public.activate_monetization() as r");
expect(activation.r.ok === true, "monetization activates after paying 50 coins");
wallet = await one("select public.wallet_summary() as w");
expect(wallet.w.is_monetized === true, "the profile is marked monetized");
expect(Number(wallet.w.promo) === 50, `50 coins were charged from the promo bucket (promo ${wallet.w.promo})`);
const again = await one("select public.activate_monetization() as r");
expect(again.r.reason === "already_monetized", "activation cannot be charged twice");

/* ------------------------------------------------------------- 5. referrals */
await asUser(INVITEE, "invitee@test.dev");
const code = (await one(`select referral_code from public.profiles where id = '${OWNER}'`)).referral_code;
const referred = await one("select public.apply_referral($1) as r", [code]);
expect(referred.r.ok === true && referred.r.status === "rewarded", "an invitation pays both sides");
const self = await one("select public.apply_referral($1) as r", [code]);
expect(self.r.reason === "already_referred", "one account cannot be referred twice");
wallet = await one("select public.wallet_summary() as w");
expect(Number(wallet.w.locked) === 2, "the invitee's 2 coins are locked until they monetize");

await asUser(OWNER, "owner@test.dev");
wallet = await one("select public.wallet_summary() as w");
expect(Number(wallet.w.locked) === 5, "the inviter's 5 coins are locked");

/* ------------------------------------------------------ 6. follower rewards */
await asPostgres();
await db.exec(`
insert into public.user_follows (follower_id, following_id)
select u.id, '${OWNER}' from auth.users u
where u.email like 'neighbour%' order by u.email limit 20;

update public.profiles set last_active_at = now()
where id in (
  select u.id from auth.users u where u.email like 'neighbour%' order by u.email limit 10
);
`);
const followers = await one("select public.settle_follower_rewards(date_trunc('month', current_date)::date) as r");
expect(followers.r.paid === 1, "follower rewards settle once for the month");
const fr = await one(`select * from public.follower_rewards where user_id = '${OWNER}'`);
expect(fr.total_followers === 20 && fr.active_followers === 10, "the snapshot records 20 total / 10 active");
expect(Number(fr.reward) === 1, "20 followers at 50% active pays FLOOR(20 * 0.05) = 1 coin");

/* ----------------------------------------------------------- 7. group economy */
const group = await one(`
insert into public.groups
  (name, type, state_name, description, created_by, status, created_at)
values ('Arsenal Fans Lagos', 'football', 'Lagos', 'Verification group', '${OWNER}', 'pending', now() - interval '40 days')
returning id, name, community_id`);
expect(group.name === "Arsenal Fans Lagos", "a football group is accepted and named by its club");

await db.exec(`update public.groups set status = 'approved', total_visits = 10000 where id = '${group.id}'`);
const approved = await one("select * from public.groups where id = $1", [group.id]);
expect(approved.community_id !== null, "an approved group gets its mirroring community");
expect(approved.monetization_fee_paid === false, "the activation fee starts unpaid");

await asUser(OWNER, "owner@test.dev");
const qualified = await one(`select public.qualify_group('${group.id}') as q`);
expect(qualified.q.ok === true, "the group meets age and visit requirements");
const noFee = await one(`select public.activate_group_monetization('${group.id}') as r`);
expect(noFee.r.reason === "fee_required", "a football group needs its 100-coin fee first");

await asUser(ADMIN, "etembe247@gmail.com");
await one(`select public.admin_adjust_coins('${OWNER}', 300, 'promo', 'Group test funding')`);
await asUser(OWNER, "owner@test.dev");
const fee = await one(`select public.pay_group_activation('${group.id}') as r`);
expect(fee.r.ok === true, "the group administrator pays the 100-coin activation fee");
const activated = await one(`select public.activate_group_monetization('${group.id}') as r`);
expect(activated.r.ok === true, "the group becomes monetized once qualified and paid");

await asPostgres();
await db.exec(`
insert into public.group_follows (group_id, user_id, created_at)
select '${group.id}', u.id, now() - interval '2 days'
from auth.users u where u.email like 'neighbour%' order by u.email limit 10;

insert into public.group_visits (group_id, user_id, visit_day, seconds, qualified)
select '${group.id}', u.id, current_date, 45, true
from auth.users u where u.email like 'neighbour%' order by u.email limit 10;
`);
await asUser(VIEWER1, "viewer1@test.dev");
const visit = await one(`select public.record_group_visit('${group.id}', 45) as r`);
expect(visit.r.ok === true, "a group visit is recorded");

await asPostgres();
const groupDay = await one("select public.settle_daily_group_earnings(current_date) as r");
expect(groupDay.r.paid === 1, "daily group earnings settle");
const ge = await one(`select * from public.group_earnings where group_id = '${group.id}'`);
expect(Number(ge.amount) === 1, `FLOOR(10 visits * 0.10) = 1 coin (got ${ge.amount})`);

/* --------------------------------------------------------- 8. business fees */
const biz = await one(`
insert into public.businesses (owner_id, name, category, phone, verification_status, group_id, verified_at)
values ('${OWNER}', 'Verify Pharmacy', 'pharmacy', '08000000000', 'verified', '${group.id}', now())
returning id`);
const counted = await one("select verified_business_count from public.groups where id = $1", [group.id]);
expect(counted.verified_business_count === 1, "verified businesses are counted toward the group threshold");

await asUser(ADMIN, "etembe247@gmail.com");
await one(`select public.admin_adjust_coins('${OWNER}', 10000, 'promo', 'Business test funding')`);

await asUser(OWNER, "owner@test.dev");
const listing = await one(`select public.buy_map_listing('${biz.id}') as r`);
expect(listing.r.ok === true, "a verified business can buy a map listing");
const listed = await one("select is_listed from public.businesses where id = $1", [biz.id]);
expect(listed.is_listed === true, "the listing flag is switched on");

const pin = await one(`select public.buy_group_pin('${biz.id}','${group.id}', 7) as r`);
expect(Number(pin.r.cost) === 140, "a seven-day group pin costs 140 coins");

const sponsor = await one(`select public.buy_sponsorship('${biz.id}') as r`);
expect(sponsor.r.ok === true, "a verified business can sponsor the platform");
const slots = await one("select count(*)::int as c from public.sponsorships where status = 'active'");
expect(slots.c === 1, "the sponsorship is active");

/* ------------------------------------------------------------- 9. coin purchase */
const purchase = await one(`select public.create_coin_purchase('ref-verify-1', 100) as r`);
expect(purchase.r.ok === true && Number(purchase.r.amount_kobo) === 10000,
  "a 100-coin purchase is created for NGN 100");

await asService();
const confirmed = await one(`select public.confirm_coin_purchase('ref-verify-1', 10000) as r`);
expect(confirmed.r.ok === true, "a verified payment credits the coins");
const dup = await one(`select public.confirm_coin_purchase('ref-verify-1', 10000) as r`);
expect(dup.r.duplicate === true, "a duplicate webhook does not credit twice");
await asUser(OWNER, "owner@test.dev");
wallet = await one("select public.wallet_summary() as w");
expect(Number(wallet.w.purchased) === 100, "only the verified purchase lands in the purchased bucket");
await expectError(
  () => one(`select public.confirm_coin_purchase('ref-verify-1', 10000)`),
  "a client cannot confirm its own payment"
);

/* ------------------------------------------------------------- 10. withdrawal */
await asUser(ADMIN, "etembe247@gmail.com");
await one(`select public.admin_adjust_coins('${OWNER}', 6000, 'available', 'Withdrawal test funding')`);

/* Cash out is limited to verified residents and verified businesses. */
await asPostgres();
await q("select set_config('my_street.residency_confirm', 'on', false)");
await q("update public.profiles set address_verified = true where id = $1", [OWNER]);

await asUser(OWNER, "owner@test.dev");
wallet = await one("select public.wallet_summary() as w");
const availableBefore = Number(wallet.w.available);
/* Today must fall inside the 1st-7th window for this check to be meaningful. */
const day = (await one("select extract(day from current_date)::int as d")).d;
if (day <= 7) {
  const request = await one(
    `select public.request_withdrawal(5000, 'Test Bank', '0123456789', 'Owner Test') as r`
  );
  expect(request.r.ok === true, "a withdrawal request inside the window is accepted");
  expect(Number(request.r.fee) === 1250 && Number(request.r.net) === 3750,
    "the 25% fee and 75% net payout are exact");
  wallet = await one("select public.wallet_summary() as w");
  expect(Number(wallet.w.reserved) === 5000, "the requested coins are reserved");
  expect(Number(wallet.w.available) === availableBefore - 5000, "reserved coins leave the available balance");

  const second = await one(
    `select public.request_withdrawal(5000, 'Test Bank', '0123456789', 'Owner Test') as r`
  ).catch(() => null);
  expect(second === null || second.r.ok === false, "one withdrawal per month is enforced");

  const wid = (await one("select id from public.withdrawals order by created_at desc limit 1")).id;
  await asUser(ADMIN, "etembe247@gmail.com");
  await one(`select public.review_withdrawal('${wid}', true, 'Checked')`);
  const paid = await one(`select public.mark_withdrawal_paid('${wid}', 'PAYSTACK-TEST-1') as r`);
  expect(paid.r.ok === true, "an approved withdrawal can be marked paid with a reference");
  await asUser(OWNER, "owner@test.dev");
  wallet = await one("select public.wallet_summary() as w");
  expect(Number(wallet.w.withdrawn) === 5000 && Number(wallet.w.reserved) === 0,
    "paid coins move from reserved to withdrawn");
} else {
  console.log("  skip  withdrawal window (today is outside the 1st-7th window)");
}

/* ------------------------------------------------- 11. platform administration */
await asUser(ADMIN, "etembe247@gmail.com");
const stats = await one("select public.platform_stats() as s");
expect(Number(stats.s.users) >= 64, "the owner overview counts real users");
expect(Number(stats.s.posts) === 1, "the owner overview counts real posts");
expect(Number(stats.s.coins_in_circulation) > 0, "coins in circulation are reported");

/* ------------------------------------------------------------- 12. RLS checks */
await asUser(VIEWER1, "viewer1@test.dev");
const wallets = await q("select * from public.wallet_accounts");
expect(wallets.length === 1 && wallets[0].user_id === VIEWER1, "a user reads only their own wallet");
let tamper = [];
try {
  tamper = await q(
    "update public.wallet_accounts set coins_available = 999999 where user_id = $1 returning user_id",
    [VIEWER1]
  );
} catch {
  tamper = [];
}
expect(tamper.length === 0, "a client cannot write a balance");
const profileTamper = await q(
  "update public.profiles set coins_available = 999999, is_monetized = true where id = $1 returning id",
  [VIEWER1]
);
expect(profileTamper.length === 1, "a client may still edit its own profile");
const afterTamper = await one("select coins_available, is_monetized from public.profiles where id = $1", [VIEWER1]);
expect(Number(afterTamper.coins_available) === 0 && afterTamper.is_monetized === false,
  "financial profile columns are pinned by the guard trigger");

/* --------------------------------------------------------- 13. nightly jobs */
await asPostgres();
const jobs = await one("select public.run_scheduled_jobs() as r");
expect(jobs.r.post_earnings, "the nightly job reports post earnings");
const run = await one("select * from public.job_runs where job = 'nightly'");
expect(run && run.status === "ok", "the job run is recorded");

/* --------------------------------------------------------------- summary */
const ledger = await one("select count(*)::int as c from public.coin_transactions");
const byKind = await q("select kind, count(*)::int as c from public.coin_transactions group by kind order by kind");
console.log(`\nledger rows: ${ledger.c}`);
for (const row of byKind) console.log(`  ${row.kind}: ${row.c}`);
console.log(`\nchecks: ${checks}, failures: ${failures.length}`);
if (failures.length) {
  console.log("FAILED:");
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
console.log("MONETIZATION_OK");
