// @vitest-environment node
/**
 * Proves the community desk and residency flows reach a real PostgreSQL
 * database: the actual install file is loaded into PGlite, then the same
 * inserts and RPCs the app sends are executed under RLS as signed-in users.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../..");
const INSTALL = readFileSync(path.join(ROOT, "supabase/install_full_backend.sql"), "utf8");

/* Supabase-only pieces the install file expects to already exist. */
const SUPABASE_STUBS = `
create schema if not exists auth;
create schema if not exists storage;

create table if not exists auth.users (
  id uuid primary key default gen_random_uuid(),
  email text,
  phone text,
  raw_user_meta_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create or replace function auth.uid() returns uuid
language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;

create table if not exists storage.buckets (
  id text primary key,
  name text,
  public boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text,
  name text,
  owner_id text,
  metadata jsonb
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

const ADA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const BOLA = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ETEMBE = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

let client: PGlite;

async function asUser<T>(userId: string, run: () => Promise<T>): Promise<T> {
  await client.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${userId}', false);`);
  try {
    return await run();
  } finally {
    await client.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`);
  }
}

beforeAll(async () => {
  client = new PGlite();
  await client.exec(SUPABASE_STUBS);
  await client.exec(INSTALL);
  await client.exec(`
    insert into auth.users (id, email, raw_user_meta_data) values
      ('${ADA}', 'ada@example.test', '{"display_name":"Ada"}'::jsonb),
      ('${BOLA}', 'bola@example.test', '{"display_name":"Bola"}'::jsonb);

    insert into public.communities (id, name, kind, area, status, created_by) values
      ('${ETEMBE}', 'Etembe Street', 'street', 'Calabar', 'verified', '${ADA}'),
      ('${OTHER}', 'Other Street', 'street', 'Calabar', 'verified', '${ADA}');

    update public.profiles set community_id = '${ETEMBE}', display_name = 'Ada' where id = '${ADA}';
    update public.profiles set community_id = '${OTHER}', display_name = 'Bola' where id = '${BOLA}';

    insert into public.memberships (community_id, user_id) values
      ('${ETEMBE}', '${ADA}'),
      ('${OTHER}', '${BOLA}');
  `);
}, 180_000);

afterAll(async () => {
  await client?.close();
});

describe("community posting", () => {
  it("stores a problem report with a database-issued reference and hides it from another street", async () => {
    const inserted = await asUser(ADA, () =>
      client.query<{ id: string; issue_reference: string; issue_status: string }>(
        `insert into public.posts (community_id, category, body, location_label)
         values ('${ETEMBE}', 'road', 'Pothole by the school gate', 'school gate')
         returning id, issue_reference, issue_status`,
      ),
    );
    const report = inserted.rows[0]!;
    expect(report.issue_reference).toMatch(/^MS-\d{4}-\d{5}$/);
    expect(report.issue_status).toBe("submitted");

    const persisted = await asUser(ADA, () =>
      client.query<{ body: string }>(`select body from public.posts where id = '${report.id}'`),
    );
    expect(persisted.rows[0]?.body).toBe("Pothole by the school gate");

    const hiddenFromOtherStreet = await asUser(BOLA, () =>
      client.query<{ count: number }>(`select count(*)::int as count from public.posts where id = '${report.id}'`),
    );
    expect(hiddenFromOtherStreet.rows[0]?.count).toBe(0);
  });

  it("stores a member notice that the street can read and marks who wrote it", async () => {
    const inserted = await asUser(ADA, () =>
      client.query<{ id: string; official: boolean }>(
        `insert into public.community_notices (community_id, kind, severity, title, body, official)
         values ('${ETEMBE}', 'notice', 'info', 'Water off on Saturday', 'Tanker arrives at 8am.', false)
         returning id, official`,
      ),
    );
    expect(inserted.rows[0]?.official).toBe(false);
    const seen = await asUser(ADA, () =>
      client.query<{ title: string }>(`select title from public.community_notices where id = '${inserted.rows[0]!.id}'`),
    );
    expect(seen.rows[0]?.title).toBe("Water off on Saturday");

    // A non-moderator cannot publish an official notice.
    await expect(
      asUser(ADA, () =>
        client.query(
          `insert into public.community_notices (community_id, kind, severity, title, body, official)
           values ('${ETEMBE}', 'notice', 'info', 'Official?', 'Not allowed.', true)`,
        ),
      ),
    ).rejects.toThrow();
  });
});

describe("community polls and voting", () => {
  it("creates a poll with its options, records a vote, and enforces one vote per person", async () => {
    const created = await asUser(ADA, () =>
      client.query<{ create_poll: string }>(
        `select public.create_poll('${ETEMBE}', 'Should we repair the gate this month?', array['Yes','No'], true, null) as create_poll`,
      ),
    );
    const pollId = created.rows[0]!.create_poll;
    expect(pollId).toBeTruthy();

    const options = await asUser(ADA, () =>
      client.query<{ id: string; label: string; position: number }>(
        `select id, label, position from public.poll_options where poll_id = '${pollId}' order by position`,
      ),
    );
    expect(options.rows.map((row) => row.label)).toEqual(["Yes", "No"]);
    const yes = options.rows[0]!.id;

    await asUser(ADA, () =>
      client.query(`insert into public.poll_votes (poll_id, option_id) values ('${pollId}', '${yes}')`),
    );
    const stored = await asUser(ADA, () =>
      client.query<{ count: number }>(
        `select count(*)::int as count from public.poll_votes where poll_id = '${pollId}' and user_id = '${ADA}'`,
      ),
    );
    expect(stored.rows[0]?.count).toBe(1);

    // The primary key is (poll_id, user_id): a second vote cannot be added.
    await expect(
      asUser(ADA, () =>
        client.query(`insert into public.poll_votes (poll_id, option_id) values ('${pollId}', '${yes}')`),
      ),
    ).rejects.toThrow();

    // Withdrawing and changing the vote is what the desk does.
    await asUser(ADA, () =>
      client.query(`delete from public.poll_votes where poll_id = '${pollId}' and user_id = '${ADA}'`),
    );
    const no = options.rows[1]!.id;
    await asUser(ADA, () =>
      client.query(`insert into public.poll_votes (poll_id, option_id) values ('${pollId}', '${no}')`),
    );
    const changed = await asUser(ADA, () =>
      client.query<{ option_id: string }>(
        `select option_id from public.poll_votes where poll_id = '${pollId}' and user_id = '${ADA}'`,
      ),
    );
    expect(changed.rows[0]?.option_id).toBe(no);

    // Someone from another street cannot vote in this poll.
    await expect(
      asUser(BOLA, () =>
        client.query(`insert into public.poll_votes (poll_id, option_id) values ('${pollId}', '${yes}')`),
      ),
    ).rejects.toThrow();
  });
});

describe("three-day residency verification", () => {
  it("counts three different days, refuses a far location, then confirms residency", async () => {
    const started = await asUser(ADA, () =>
      client.query<{ start_residency_check: string }>(
        `select public.start_residency_check('${ETEMBE}', 4.96, 8.33, 12) as start_residency_check`,
      ),
    );
    const checkId = started.rows[0]!.start_residency_check;
    expect(checkId).toBeTruthy();

    const dayOne = await asUser(ADA, () =>
      client.query<{ record_residency_ping: number }>(
        `select public.record_residency_ping('${checkId}', 4.96, 8.33, 10) as record_residency_ping`,
      ),
    );
    expect(dayOne.rows[0]?.record_residency_ping).toBe(1);

    // A second check-in on the same UTC day does not count twice.
    const sameDay = await asUser(ADA, () =>
      client.query<{ record_residency_ping: number }>(
        `select public.record_residency_ping('${checkId}', 4.9601, 8.3301, 10) as record_residency_ping`,
      ),
    );
    expect(sameDay.rows[0]?.record_residency_ping).toBe(1);

    // Move the recorded days into the past, as three real days would.
    await client.exec(`update public.residency_pings set ping_day = ping_day - 1 where check_id = '${checkId}'`);
    const dayTwo = await asUser(ADA, () =>
      client.query<{ record_residency_ping: number }>(
        `select public.record_residency_ping('${checkId}', 4.96, 8.33, 10) as record_residency_ping`,
      ),
    );
    expect(dayTwo.rows[0]?.record_residency_ping).toBe(2);

    await client.exec(`update public.residency_pings set ping_day = ping_day - 1 where check_id = '${checkId}'`);
    const dayThree = await asUser(ADA, () =>
      client.query<{ record_residency_ping: number }>(
        `select public.record_residency_ping('${checkId}', 4.96, 8.33, 10) as record_residency_ping`,
      ),
    );
    expect(dayThree.rows[0]?.record_residency_ping).toBe(3);

    // Coordinates far from the street centre are refused.
    await expect(
      asUser(ADA, () =>
        client.query(`select public.record_residency_ping('${checkId}', 6.5, 3.4, 10)`),
      ),
    ).rejects.toThrow(/too far/i);

    // Confirming before the 72 hours pass is refused.
    await expect(
      asUser(ADA, () => client.query(`select public.confirm_residency('${checkId}')`)),
    ).rejects.toThrow(/three different days/i);

    await client.exec(
      `update public.residency_checks set confirm_after = now() - interval '1 hour' where id = '${checkId}'`,
    );
    const confirmed = await asUser(ADA, () =>
      client.query<{ confirm_residency: boolean }>(`select public.confirm_residency('${checkId}') as confirm_residency`),
    );
    expect(confirmed.rows[0]?.confirm_residency).toBe(true);

    const profile = await client.query<{ address_verified: boolean }>(
      `select address_verified from public.profiles where id = '${ADA}'`,
    );
    expect(profile.rows[0]?.address_verified).toBe(true);

    const request = await client.query<{ count: number }>(
      `select count(*)::int as count from public.verification_requests
       where user_id = '${ADA}' and kind = 'address' and status = 'approved'`,
    );
    expect(request.rows[0]?.count).toBe(1);
  });

  it("refuses a residency check from someone outside the street", async () => {
    await expect(
      asUser(BOLA, () =>
        client.query(`select public.start_residency_check('${ETEMBE}', 4.96, 8.33, 10)`),
      ),
    ).rejects.toThrow(/Join this community/i);
  });
});

describe("schema inventory", () => {
  it("installs every table with row-level security and the media gateway functions", async () => {
    const tables = await client.query<{ count: number }>(
      `select count(*)::int as count from pg_tables where schemaname = 'public'`,
    );
    const withoutRls = await client.query<{ count: number }>(
      `select count(*)::int as count from pg_tables t
       where t.schemaname = 'public' and not exists (
         select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = 'public' and c.relname = t.tablename and c.relrowsecurity
       )`,
    );
    const functions = await client.query<{ count: number }>(
      `select count(*)::int as count from pg_proc p
       join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'`,
    );
    const policies = await client.query<{ count: number }>(
      `select count(*)::int as count from pg_policies where schemaname = 'public'`,
    );
    const buckets = await client.query<{ count: number }>(`select count(*)::int as count from storage.buckets`);
    const gateway = await client.query<{ count: number }>(
      `select count(*)::int as count from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname in
         ('storage_can_read','storage_can_write','storage_can_delete','claim_media_object')`,
    );

    expect(withoutRls.rows[0]?.count).toBe(0);
    expect(gateway.rows[0]?.count).toBe(4);
    expect(buckets.rows[0]?.count).toBe(6);
    expect(tables.rows[0]?.count).toBe(52);
    expect(functions.rows[0]?.count).toBe(124);
    expect(policies.rows[0]?.count).toBe(130);
  });
});

describe("R2 media access rules", () => {
  it("mirrors the bucket policies for read, write and delete", async () => {
    const own = await asUser(ADA, () =>
      client.query<{ can_write: boolean; can_read: boolean; other_write: boolean }>(
        `select public.storage_can_write('post-media', '${ETEMBE}/photo.jpg') as can_write,
                public.storage_can_read('post-media', '${ETEMBE}/photo.jpg') as can_read,
                public.storage_can_write('post-media', '${OTHER}/photo.jpg') as other_write`,
      ),
    );
    expect(own.rows[0]).toEqual({ can_write: true, can_read: true, other_write: false });

    const privateDoc = await asUser(ADA, () =>
      client.query<{ own: boolean; other: boolean }>(
        `select public.storage_can_write('verification', '${ADA}/proof.pdf') as own,
                public.storage_can_write('verification', '${BOLA}/proof.pdf') as other`,
      ),
    );
    expect(privateDoc.rows[0]).toEqual({ own: true, other: false });

    await asUser(ADA, () =>
      client.query(`select public.claim_media_object('post-media', '${ETEMBE}/photo.jpg', 2048)`),
    );
    const owner = await client.query<{ owner_id: string }>(
      `select owner_id from public.media_objects where bucket = 'post-media' and path = '${ETEMBE}/photo.jpg'`,
    );
    expect(owner.rows[0]?.owner_id).toBe(ADA);

    const deletable = await asUser(ADA, () =>
      client.query<{ own: boolean; other: boolean }>(
        `select public.storage_can_delete('post-media', '${ETEMBE}/photo.jpg') as own,
                public.storage_can_delete('post-media', '${ETEMBE}/someone-else.jpg') as other`,
      ),
    );
    expect(deletable.rows[0]).toEqual({ own: true, other: false });

    // Unauthenticated callers get nothing, and traversal paths are refused.
    const anonymous = await client.query<{ allowed: boolean }>(
      `select public.storage_can_read('post-media', '${ETEMBE}/photo.jpg') as allowed`,
    );
    expect(anonymous.rows[0]?.allowed).toBe(false);
    const traversal = await asUser(ADA, () =>
      client.query<{ allowed: boolean }>(
        `select public.storage_can_write('post-media', '${ETEMBE}/../${OTHER}/x.jpg') as allowed`,
      ),
    );
    expect(traversal.rows[0]?.allowed).toBe(false);
  });
});
