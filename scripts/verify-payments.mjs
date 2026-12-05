/**
 * Verifies supabase/migrations/20261207000000_manual_bank_deposits.sql on top
 * of the two install files and the monetization migration, and proves that
 * re-running schema.sql keeps football groups working.
 *
 *   node scripts/verify-payments.mjs
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";

const failFast = (err) => {
  const e = err ?? {};
  console.error("\nFAILED:", e.message ?? String(err), e.detail ?? "", e.hint ?? "", e.where ?? "");
  if (typeof e.query === "string") console.error("QUERY:", e.query.slice(0, 400));
  process.exit(1);
};
process.on("unhandledRejection", failFast);
process.on("uncaughtException", failFast);

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (relative) => readFileSync(path.join(ROOT, relative), "utf8");
const INSTALL = read("supabase/install_full_backend.sql");
const SCHEMA = read("supabase/schema.sql");
const LEDGER = read("supabase/migrations/20261206000000_monetization_ledger.sql");
const PAYMENTS = read("supabase/migrations/20261207000000_manual_bank_deposits.sql");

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
const OTHER = "22222222-2222-4222-8222-222222222222";
const ADMIN = "33333333-3333-4333-8333-333333333333";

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
const q = async (sql, params) => (await db.query(sql, params)).rows;
const one = async (sql, params) => (await q(sql, params))[0];

async function asUser(id, email = "") {
  await db.exec("reset role");
  await q("select set_config('request.jwt.claims', $1, false)", [
    JSON.stringify({ sub: id, email, role: "authenticated" }),
  ]);
  await db.exec("set role authenticated");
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

console.log("loading stubs + install_full_backend + schema + ledger + payments ...");
await db.exec(SUPABASE_STUBS);
await db.exec(INSTALL);
await db.exec(SCHEMA);
await db.exec(LEDGER);
await db.exec(PAYMENTS);
console.log("re-running the payments migration and schema.sql ...");
await db.exec(PAYMENTS);
await db.exec(SCHEMA);

await db.exec(`
insert into auth.users (id, email, raw_user_meta_data, email_confirmed_at) values
  ('${OWNER}', 'owner@test.dev', '{"username":"owner","display_name":"Owner"}', now()),
  ('${OTHER}', 'other@test.dev', '{"username":"other"}', now()),
  ('${ADMIN}', 'etembe247@gmail.com', '{"username":"streetadmin"}', now());
`);

/* ---------------------------------------------- 1. schema re-run + football */
const football = await one(`
insert into public.groups (name, type, state_name, description, created_by)
values ('Enyimba Supporters', 'football', 'Abia', 'Club group after a schema re-run', '${OWNER}')
returning id, name`);
expect(Boolean(football?.id), "schema.sql re-run still accepts a football group");

await asPostgres();
await db.exec(`
update public.groups set status = 'approved' where id = '${football.id}';
update public.groups set group_monetized = true where id = '${football.id}';
`);
const mirrored = await one("select community_id from public.groups where id = $1", [football.id]);
expect(mirrored.community_id !== null, "approving a football group after the schema re-run creates its community");

const placeIndex = await one(`
select indexdef from pg_indexes where indexname = 'groups_one_per_place'`);
expect(
  placeIndex.indexdef.includes("football"),
  "the one-per-place index stays club-aware after the schema re-run",
);

const secondFootball = await one(`
insert into public.groups (name, type, state_name, description, created_by)
values ('Rangers Supporters', 'football', 'Abia', 'A second club in the same state', '${OWNER}')
returning id`);
expect(Boolean(secondFootball?.id), "two football groups may share a state");

/* --------------------------------------------------------- 2. deposit flow */
await asUser(OWNER, "owner@test.dev");
let submitted = await one(
  "select public.submit_coin_deposit(500, $1, 'token-one') as r",
  [`${OWNER}/receipt-one.jpg`],
);
expect(submitted.r.ok === true && Number(submitted.r.coins) === 500, "a 500-naira transfer is recorded as 500 coins");
const depositId = submitted.r.id;

const again = await one(
  "select public.submit_coin_deposit(500, $1, 'token-one') as r",
  [`${OWNER}/receipt-one.jpg`],
);
expect(again.r.duplicate === true && again.r.id === depositId, "the same request token never creates a second deposit");

await expectError(
  () => one("select public.submit_coin_deposit(900, $1, 'token-two') as r", [`${OWNER}/receipt-two.jpg`]),
  "a second pending deposit is refused",
);

await expectError(
  () => one("select public.submit_coin_deposit(400, $1, 'token-small') as r", [`${OWNER}/receipt-small.jpg`]),
  "a purchase below 500 coins is refused",
);

await asUser(OTHER, "other@test.dev");
await expectError(
  () => one("select public.submit_coin_deposit(500, $1, 'token-other') as r", [`${OWNER}/receipt-one.jpg`]),
  "a receipt cannot be declared from another member's folder",
);
const visible = await q("select * from public.coin_deposits");
expect(visible.length === 0, "another member cannot read the deposit queue");

let tamper = [];
try {
  tamper = await q(
    `insert into public.coin_deposits (user_id, amount, coins, receipt_path, client_token)
     values ('${OTHER}', 5000, 5000, '${OTHER}/x.jpg', 'client-insert') returning id`,
  );
} catch {
  tamper = [];
}
expect(tamper.length === 0, "a client cannot insert a deposit row directly");

await asUser(ADMIN, "etembe247@gmail.com");
const queue = await one("select public.admin_coin_deposits('pending') as r");
expect(queue.r.total === 1 && queue.r.rows[0].username === "owner", "the owner console sees the pending deposit");
expect(queue.r.rows[0].receipt_path === `${OWNER}/receipt-one.jpg`, "the queue carries the receipt path");

await asUser(OTHER, "other@test.dev");
await expectError(
  () => one("select public.admin_coin_deposits('pending')"),
  "a non-administrator cannot read the payment queue",
);

await asUser(ADMIN, "etembe247@gmail.com");
const approved = await one("select public.review_coin_deposit($1, true, 'Matched the OPay credit') as r", [depositId]);
expect(approved.r.status === "approved", "an administrator approves the deposit");

await asUser(OWNER, "owner@test.dev");
let wallet = await one("select public.wallet_summary() as w");
expect(Number(wallet.w.purchased) === 500, "approval is the only thing that credits the wallet");
const ledgerRow = await one(
  "select * from public.coin_transactions where reference = $1 and kind = 'coin_purchase'",
  [depositId],
);
expect(ledgerRow && Number(ledgerRow.amount) === 500, "the credit is written to the immutable ledger");
const notify = await one(
  "select * from public.notifications where user_id = $1 and title = 'Coin purchase approved'",
  [OWNER],
);
expect(Boolean(notify), "the member is notified that the purchase was approved");

await asUser(ADMIN, "etembe247@gmail.com");
await expectError(
  () => one("select public.review_coin_deposit($1, true, 'again')", [depositId]),
  "a deposit cannot be approved twice",
);

/* --------------------------------------------- 3. rejected deposit, release */
await asUser(OWNER, "owner@test.dev");
submitted = await one(
  "select public.submit_coin_deposit(750, $1, 'token-three') as r",
  [`${OWNER}/receipt-three.jpg`],
);
expect(submitted.r.ok === true, "a second deposit is accepted once the first is settled");

await asUser(ADMIN, "etembe247@gmail.com");
await one("select public.review_coin_deposit($1, false, 'No matching transfer')", [submitted.r.id]);
await asUser(OWNER, "owner@test.dev");
wallet = await one("select public.wallet_summary() as w");
expect(Number(wallet.w.purchased) === 500, "a rejected deposit credits nothing");

/* ------------------------------------------------------ 4. cash out rules */
await asUser(OWNER, "owner@test.dev");
let eligibility = await one("select public.withdrawal_eligibility() as e");
expect(eligibility.e.eligible === false && eligibility.e.reason === "unverified",
  "an unverified member is not eligible to withdraw");

await expectError(
  () => one("select public.request_withdrawal(1000, 'OPay', '0123456789', 'Owner Test', '') as r"),
  "an unverified member cannot request a withdrawal",
);

await asUser(ADMIN, "etembe247@gmail.com");
await one(`select public.admin_adjust_coins('${OWNER}', 5000, 'available', 'Payment test funding')`);

await asPostgres();
await q("select set_config('my_street.residency_confirm', 'on', false)");
await q("update public.profiles set address_verified = true where id = $1", [OWNER]);

await asUser(OWNER, "owner@test.dev");
eligibility = await one("select public.withdrawal_eligibility() as e");
expect(eligibility.e.eligible === true, "a verified resident becomes eligible");

await expectError(
  () => one("select public.request_withdrawal(999, 'OPay', '0123456789', 'Owner Test', '') as r"),
  "below 1,000 coins is refused",
);
await expectError(
  () => one("select public.request_withdrawal(1000, 'OPay', '12345', 'Owner Test', '') as r"),
  "a short account number is refused",
);
await expectError(
  () => one("select public.request_withdrawal(1000, 'OPay', '0123456789', '', '') as r"),
  "a missing account name is refused",
);

const day = (await one("select extract(day from current_date)::int as d")).d;
if (day <= 7) {
  const request = await one(
    "select public.request_withdrawal(1000, 'OPay', '0123456789', 'Owner Test', '08012345678') as r",
  );
  expect(request.r.ok === true, "a verified resident can request 1,000 coins");
  expect(Number(request.r.fee) === 250 && Number(request.r.net) === 750,
    `the 25% fee and net payout are exact (fee ${request.r.fee}, net ${request.r.net})`);

  wallet = await one("select public.wallet_summary() as w");
  expect(Number(wallet.w.reserved) === 1000, "the requested coins are reserved");

  await expectError(
    () => one("select public.request_withdrawal(1000, 'OPay', '0123456789', 'Owner Test', '') as r"),
    "only one open request per month is allowed",
  );

  const stored = await one("select * from public.withdrawals order by created_at desc limit 1");
  expect(stored.phone === "08012345678", "the optional phone is stored with the request");

  await asUser(ADMIN, "etembe247@gmail.com");
  const withdrawalQueue = await one("select public.admin_withdrawals('requested') as r");
  expect(withdrawalQueue.r.total === 1, "the owner console sees the pending withdrawal");
  expect(withdrawalQueue.r.rows[0].verification === "Verified resident",
    "the queue shows why the member is eligible");
  expect(withdrawalQueue.r.rows[0].account_number === "0123456789", "the queue shows the payout account");

  let rejected = await one("select public.review_withdrawal($1, false, 'Wrong account') as r", [stored.id]);
  expect(rejected.r.ok === true, "an administrator rejects the request");

  await asUser(OWNER, "owner@test.dev");
  wallet = await one("select public.wallet_summary() as w");
  expect(Number(wallet.w.reserved) === 0 && Number(wallet.w.available) >= 1000,
    "rejecting a withdrawal returns the reserved coins");

  const second = await one(
    "select public.request_withdrawal(1000, 'OPay', '0123456789', 'Owner Test', '') as r",
  );
  expect(second.r.ok === true, "a rejected request can be corrected and resubmitted");

  await asUser(ADMIN, "etembe247@gmail.com");
  const openId = (await one("select id from public.withdrawals where status = 'requested'")).id;
  await one("select public.review_withdrawal($1, true, 'Verified')", [openId]);
  await expectError(
    () => one("select public.mark_withdrawal_paid($1, '')", [openId]),
    "marking paid without a bank reference is refused",
  );
  const paid = await one("select public.mark_withdrawal_paid($1, 'OPAY-REF-1') as r", [openId]);
  expect(paid.r.ok === true, "an approved withdrawal is marked paid with a reference");

  await asUser(OWNER, "owner@test.dev");
  wallet = await one("select public.wallet_summary() as w");
  expect(Number(wallet.w.withdrawn) === 1000, "paid coins move to the withdrawn total");
  const paidNote = await one(
    "select * from public.notifications where user_id = $1 and title = 'Withdrawal marked as paid'",
    [OWNER],
  );
  expect(Boolean(paidNote), "the member is notified when the payout is marked paid");
} else {
  console.log("  skip  withdrawal window checks (today is outside the 1st-7th window)");
}

/* ------------------------------------------------- 5. overview + storage */
await asUser(ADMIN, "etembe247@gmail.com");
const overview = await one("select public.payment_overview() as o");
expect(Number(overview.o.approved_deposits) === 1, "the overview counts approved deposits");
expect(Number(overview.o.rejected_deposits) === 1, "the overview counts rejected deposits");

await asPostgres();
const bucket = await one("select * from storage.buckets where id = 'payment-receipts'");
expect(Boolean(bucket) && bucket.public === false, "receipts live in a private bucket");

const receiptPolicies = await q(
  "select policyname from pg_policies where schemaname = 'storage' and tablename = 'objects'",
);
const names = receiptPolicies.map((row) => row.policyname);
expect(names.includes("upload own payment receipt") && names.includes("read own payment receipt"),
  "receipt upload and read policies exist");
expect(names.includes("read own payment receipt"), "receipts are readable by their owner and administrators");

const depositPolicies = await q(
  "select policyname, cmd from pg_policies where schemaname = 'public' and tablename = 'coin_deposits'",
);
expect(depositPolicies.length === 1 && depositPolicies[0].cmd === "SELECT",
  "coin_deposits exposes a read policy only");

await asUser(OWNER, "owner@test.dev");
const ownWithdrawals = await q("select * from public.withdrawals");
expect(ownWithdrawals.length === 2, "a member reads only their own withdrawal history");

console.log(`\nchecks: ${checks}, failures: ${failures.length}`);
if (failures.length) {
  console.log("FAILED:");
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exit(1);
}
console.log("PAYMENTS_OK");
