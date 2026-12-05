// @vitest-environment node
/**
 * Acceptance tests for the Super Admin Control Centre.
 *
 * The real install file is loaded into PGlite, then every administrative
 * action is attempted as the account that should (or should not) be allowed.
 * Nothing here trusts the browser: each check runs under RLS as that user.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../..");
const INSTALL = readFileSync(path.join(ROOT, "supabase/install_full_backend.sql"), "utf8");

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

const OWNER = "11111111-1111-4111-8111-111111111111";
const MOD = "22222222-2222-4222-8222-222222222222";
const REVIEWER = "33333333-3333-4333-8333-333333333333";
const ADA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const BOLA = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ETEMBE = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const OTHER = "ffffffff-ffff-4fff-8fff-ffffffffffff";

let client: PGlite;

async function asUser<T>(userId: string, run: () => Promise<T>): Promise<T> {
  await client.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${userId}', false);`);
  try {
    return await run();
  } finally {
    await client.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`);
  }
}

const one = async <T>(userId: string, sql: string) => {
  const result = await asUser(userId, () => client.query<T>(sql));
  return result.rows[0];
};

beforeAll(async () => {
  client = new PGlite();
  await client.exec(SUPABASE_STUBS);
  await client.exec(INSTALL);
  await client.exec(`
    insert into auth.users (id, email, raw_user_meta_data) values
      ('${OWNER}', 'owner@example.test', '{"display_name":"Owner"}'::jsonb),
      ('${MOD}', 'mod@example.test', '{"display_name":"Mod"}'::jsonb),
      ('${REVIEWER}', 'reviewer@example.test', '{"display_name":"Reviewer"}'::jsonb),
      ('${ADA}', 'ada@example.test', '{"display_name":"Ada"}'::jsonb),
      ('${BOLA}', 'bola@example.test', '{"display_name":"Bola"}'::jsonb);

    insert into public.communities (id, name, kind, area, status, created_by) values
      ('${ETEMBE}', 'Etembe Street', 'street', 'Calabar', 'verified', '${ADA}'),
      ('${OTHER}', 'Other Street', 'street', 'Calabar', 'verified', '${BOLA}');

    update public.profiles set community_id = '${ETEMBE}' where id in ('${ADA}','${MOD}','${REVIEWER}');
    update public.profiles set community_id = '${OTHER}' where id = '${BOLA}';
    update public.profiles set username = 'ada' where id = '${ADA}';
    update public.profiles set username = 'bola' where id = '${BOLA}';

    insert into public.memberships (community_id, user_id) values
      ('${ETEMBE}', '${ADA}'), ('${ETEMBE}', '${MOD}'), ('${ETEMBE}', '${OWNER}'),
      ('${OTHER}', '${BOLA}'), ('${OTHER}', '${ADA}');
  `);

  // Server-side owner provisioning, as the project owner would do in SQL.
  await client.exec(`select public.provision_platform_owner('${OWNER}', 'Acceptance test owner')`);

  await asUser(OWNER, async () => {
    await client.query(`select public.admin_grant_role('${MOD}', 'moderator', null, '{}'::text[], 'Moderation')`);
    await client.query(
      `select public.admin_grant_role('${REVIEWER}', 'verification_reviewer', null, '{}'::text[], 'Verification')`,
    );
  });
}, 240_000);

afterAll(async () => {
  await client?.close();
});

describe("admin authentication and roles", () => {
  it("gives an ordinary account no administrative surface", async () => {
    const me = await one<{ me: { roles: unknown[]; permissions: string[] } }>(ADA, "select public.admin_me() as me");
    expect(me?.me.roles).toEqual([]);
    expect(me?.me.permissions).toEqual([]);
    await expect(asUser(ADA, () => client.query("select public.admin_overview()"))).rejects.toThrow(/Not allowed/i);
  });

  it("prevents ordinary accounts from granting themselves roles", async () => {
    await expect(
      asUser(ADA, () =>
        client.query(`insert into public.admin_roles (user_id, role) values ('${ADA}', 'platform_admin')`),
      ),
    ).rejects.toThrow(/permission denied/i);
    await expect(
      asUser(ADA, () =>
        client.query(`select public.admin_grant_role('${ADA}', 'platform_admin', null, array['users'], 'self')`),
      ),
    ).rejects.toThrow(/Only the Super Admin/i);
    const roles = await client.query<{ count: number }>(
      `select count(*)::int as count from public.admin_roles where user_id = '${ADA}'`,
    );
    expect(roles.rows[0]?.count).toBe(0);
  });

  it("lets the provisioned owner see the dashboard and stops moderators reaching it", async () => {
    const me = await one<{ me: { is_owner: boolean; permissions: string[] } }>(
      OWNER,
      "select public.admin_me() as me",
    );
    expect(me?.me.is_owner).toBe(true);
    expect(me?.me.permissions).toContain("settings");
    expect(me?.me.permissions).toContain("roles");

    const overview = await one<{ overview: { users_total: number; streets_total: number } }>(
      OWNER,
      "select public.admin_overview() as overview",
    );
    expect(overview?.overview.users_total).toBe(5);
    expect(overview?.overview.streets_total).toBe(2);

    const mod = await one<{ me: { permissions: string[] } }>(MOD, "select public.admin_me() as me");
    expect(mod?.me.permissions).toContain("reports");
    expect(mod?.me.permissions).not.toContain("users");
    await expect(asUser(MOD, () => client.query("select public.admin_settings()"))).rejects.toThrow(/Not allowed/i);
    await expect(
      asUser(MOD, () =>
        client.query(`select public.admin_grant_role('${MOD}', 'platform_admin', null, array['users'], 'promote')`),
      ),
    ).rejects.toThrow(/Only the Super Admin/i);
    await expect(
      asUser(MOD, () => client.query(`select public.admin_publish_announcement('all', null, 'notice', 'info', 'Test', 'Body')`)),
    ).rejects.toThrow(/Not allowed/i);
  });

  it("records a granted role and refuses to revoke the owner", async () => {
    const roles = await client.query<{ count: number }>(
      `select count(*)::int as count from public.admin_roles where role = 'moderator' and user_id = '${MOD}'`,
    );
    expect(roles.rows[0]?.count).toBe(1);
    const ownerRole = await client.query<{ id: string }>(
      `select id from public.admin_roles where role = 'super_admin' and user_id = '${OWNER}'`,
    );
    await expect(
      asUser(OWNER, () => client.query(`select public.admin_revoke_role('${ownerRole.rows[0]!.id}', 'remove owner')`)),
    ).rejects.toThrow(/provisioned separately/i);
    const audit = await client.query<{ count: number }>(
      `select count(*)::int as count from public.admin_audit where action = 'role.granted'`,
    );
    expect(audit.rows[0]?.count).toBe(2);
  });
});

describe("account enforcement", () => {
  it("suspends posting, blocks the old session, and restores the account", async () => {
    await asUser(OWNER, () =>
      client.query(`select public.admin_enforce('${BOLA}', 'restrict_posting', 'Repeated spam in reports', 7)`),
    );
    // The same signed-in session is now refused by the database trigger.
    await expect(
      asUser(BOLA, () =>
        client.query(
          `insert into public.posts (community_id, category, body) values ('${OTHER}', 'community', 'Back again')`,
        ),
      ),
    ).rejects.toThrow(/restricted/i);

    const live = await one<{ active: number }>(
      OWNER,
      `select count(*)::int as active from public.account_enforcements where user_id = '${BOLA}' and revoked_at is null`,
    );
    expect(live?.active).toBe(1);

    const enforcement = await client.query<{ id: string }>(
      `select id from public.account_enforcements where user_id = '${BOLA}' and revoked_at is null`,
    );
    await asUser(OWNER, () =>
      client.query(`select public.admin_lift_enforcement('${enforcement.rows[0]!.id}', 'Warning was enough')`),
    );
    await asUser(BOLA, () =>
      client.query(`insert into public.posts (community_id, category, body) values ('${OTHER}', 'community', 'Restored')`),
    );
    const posts = await one<{ count: number }>(
      BOLA,
      `select count(*)::int as count from public.posts where author_id = '${BOLA}'`,
    );
    expect(posts?.count).toBe(1);
  });

  it("accepts an appeal from the affected account only", async () => {
    await asUser(OWNER, () =>
      client.query(`select public.admin_enforce('${BOLA}', 'ban', 'Serious repeated abuse', null)`),
    );
    const enforcement = await client.query<{ id: string }>(
      `select id from public.account_enforcements where user_id = '${BOLA}' and revoked_at is null`,
    );
    await expect(
      asUser(ADA, () =>
        client.query(`select public.admin_appeal('${enforcement.rows[0]!.id}', 'This is not my account at all.')`),
      ),
    ).rejects.toThrow(/No open restriction/i);
    await asUser(BOLA, () =>
      client.query(
        `select public.admin_appeal('${enforcement.rows[0]!.id}', 'I understand the rule and will not repeat it.')`,
      ),
    );
    const appeal = await one<{ appeal_status: string }>(
      BOLA,
      `select appeal_status from public.account_enforcements where id = '${enforcement.rows[0]!.id}'`,
    );
    expect(appeal?.appeal_status).toBe("open");

    await asUser(OWNER, () =>
      client.query(
        `select public.admin_lift_enforcement('${enforcement.rows[0]!.id}', 'Appeal reviewed and accepted')`,
      ),
    );
  });
});

describe("content moderation", () => {
  it("hides a reported post, keeps the author's original in the archive and audits the action", async () => {
    await asUser(BOLA, () =>
      client.query(`insert into public.posts (community_id, category, body) values ('${OTHER}', 'community', 'Buy my fake cure')`),
    );
    const post = await client.query<{ id: string }>(
      `select id from public.posts where author_id = '${BOLA}' and body = 'Buy my fake cure'`,
    );
    await asUser(ADA, () =>
      client.query(`select public.report_content('post', '${post.rows[0]!.id}', 'Fraudulent health claim')`),
    );

    const queue = await asUser(MOD, () =>
      client.query<{ id: string }>(
        `select id from public.admin_posts('fake cure', '${OTHER}', null, true, null, null, 20, 0)`,
      ),
    );
    expect(queue.rows[0]?.id).toBe(post.rows[0]!.id);

    await asUser(MOD, () => client.query(`select public.admin_post_action('${post.rows[0]!.id}', 'hide', 'Reported claim')`));
    const hidden = await client.query<{ hidden: boolean }>(
      `select hidden from public.posts where id = '${post.rows[0]!.id}'`,
    );
    expect(hidden.rows[0]?.hidden).toBe(true);
    const hiddenFromNeighbour = await one<{ count: number }>(
      ADA,
      `select count(*)::int as count from public.posts where id = '${post.rows[0]!.id}'`,
    );
    expect(hiddenFromNeighbour?.count).toBe(0);

    await asUser(MOD, () =>
      client.query(`select public.admin_post_action('${post.rows[0]!.id}', 'delete', 'Removed after review')`),
    );
    const archived = await client.query<{ body: string; reason: string }>(
      `select body, reason from public.content_archive where entity_id = '${post.rows[0]!.id}'`,
    );
    expect(archived.rows[0]).toEqual({ body: "Buy my fake cure", reason: "Removed after review" });
    const audit = await client.query<{ count: number }>(
      `select count(*)::int as count from public.admin_audit where action = 'post.delete'`,
    );
    expect(audit.rows[0]?.count).toBe(1);
  });
});

describe("verification and the owner exception", () => {
  it("approves a resident without documents and records the method", async () => {
    await asUser(ADA, () =>
      client.query(
        `insert into public.verification_requests (kind, reference, status, method)
         values ('address', 'Neighbour attestation: Bola confirms this home', 'pending', 'neighbour')`,
      ),
    );
    const request = await client.query<{ id: string }>(
      `select id from public.verification_requests where user_id = '${ADA}' and status = 'pending'`,
    );
    await asUser(REVIEWER, () =>
      client.query(
        `select public.admin_decide_verification('${request.rows[0]!.id}', 'approve', 'Neighbour evidence reviewed', 'neighbour')`,
      ),
    );
    const profile = await client.query<{ address_verified: boolean }>(
      `select address_verified from public.profiles where id = '${ADA}'`,
    );
    expect(profile.rows[0]?.address_verified).toBe(true);
    const decided = await client.query<{ method: string; status: string; reviewer_id: string }>(
      `select method, status, reviewer_id from public.verification_requests where id = '${request.rows[0]!.id}'`,
    );
    expect(decided.rows[0]).toEqual({ method: "neighbour", status: "approved", reviewer_id: REVIEWER });
    await expect(
      asUser(REVIEWER, () =>
        client.query(`select public.admin_decide_verification('${request.rows[0]!.id}', 'approve', 'again')`),
      ),
    ).rejects.toThrow(/already approved/i);
  });

  it("lets only the provisioned owner use the owner exception", async () => {
    await expect(
      asUser(ADA, () => client.query(`select public.owner_set_residency('${ETEMBE}', 'owner please')`)),
    ).rejects.toThrow(/provisioned platform owner/i);
    await expect(
      asUser(ADA, () => client.query(`select public.provision_platform_owner('${ADA}', 'make me owner')`)),
    ).rejects.toThrow(/permission denied/i);

    const before = await client.query<{ address_verified: boolean }>(
      `select address_verified from public.profiles where id = '${OWNER}'`,
    );
    expect(before.rows[0]?.address_verified).toBe(false);
    await asUser(OWNER, () => client.query(`select public.owner_set_residency('${ETEMBE}', 'Platform owner')`));
    const after = await client.query<{ address_verified: boolean; community_id: string }>(
      `select address_verified, community_id from public.profiles where id = '${OWNER}'`,
    );
    expect(after.rows[0]).toEqual({ address_verified: true, community_id: ETEMBE });
    const audit = await client.query<{ count: number }>(
      `select count(*)::int as count from public.admin_audit where action = 'owner.residency_assigned'`,
    );
    expect(audit.rows[0]?.count).toBe(1);
    const documents = await client.query<{ count: number }>(
      `select count(*)::int as count from public.verification_requests where user_id = '${OWNER}'`,
    );
    expect(documents.rows[0]?.count).toBe(0);
  });

  it("keeps private verification documents away from other accounts", async () => {
    await asUser(ADA, () =>
      client.query(
        `insert into public.verification_requests (kind, reference, status, document_path)
         values ('identity', 'National ID', 'pending', '${ADA}/id.pdf')`,
      ),
    );
    const seen = await one<{ count: number }>(
      BOLA,
      `select count(*)::int as count from public.verification_requests where document_path = '${ADA}/id.pdf'`,
    );
    expect(seen?.count).toBe(0);
  });
});

describe("chat privacy", () => {
  it("does not expose private conversations and requires a report to open a message", async () => {
    await asUser(ADA, () => client.query(`select public.create_direct_conversation('${BOLA}')`).catch(() => undefined));
    // BOLA lives on another street, so the app rule refuses a DM; create the
    // conversation directly to test the administrative boundary itself.
    const conversation = await client.query<{ id: string }>(
      `insert into public.conversations (kind, title, created_by) values ('direct', '', '${ADA}') returning id`,
    );
    const conversationId = conversation.rows[0]!.id;
    await client.exec(
      `insert into public.conversation_members (conversation_id, user_id, role, status) values
        ('${conversationId}', '${ADA}', 'admin', 'active'), ('${conversationId}', '${BOLA}', 'admin', 'active')`,
    );
    const message = await client.query<{ id: string }>(
      `insert into public.messages (conversation_id, sender_id, body)
       values ('${conversationId}', '${ADA}', 'A private line nobody reported') returning id`,
    );
    const messageId = message.rows[0]!.id;

    const groups = await asUser(MOD, () =>
      client.query<{ id: string }>(`select id from public.admin_conversations('', null, 50, 0)`),
    );
    expect(groups.rows.map((row) => row.id)).not.toContain(conversationId);

    await expect(
      asUser(MOD, () => client.query(`select public.admin_conversation_detail('${conversationId}')`)),
    ).rejects.toThrow(/Private conversations/i);
    await expect(
      asUser(MOD, () => client.query(`select public.admin_read_reported_message('${messageId}', 'Routine look around')`)),
    ).rejects.toThrow(/an open report is required/i);

    await asUser(BOLA, () => client.query(`select public.report_content('message', '${messageId}', 'Harassment')`));
    const read = await one<{ body: string }>(
      MOD,
      `select (public.admin_read_reported_message('${messageId}', 'Investigating the harassment report'))->>'body' as body`,
    );
    expect(read?.body).toBe("A private line nobody reported");

    const logged = await client.query<{ count: number }>(
      `select count(*)::int as count from public.conversation_access_log where message_id = '${messageId}'`,
    );
    expect(logged.rows[0]?.count).toBe(1);
    const entries = await one<{ count: number }>(BOLA, `select count(*)::int as count from public.conversation_access_log`);
    expect(entries?.count).toBe(0);
  });
});

describe("streets", () => {
  it("merges a duplicate street without losing its people or posts, then archives it", async () => {
    await asUser(BOLA, () =>
      client.query(`insert into public.posts (community_id, category, body) values ('${OTHER}', 'community', 'Keep this history')`),
    );
    await asUser(OWNER, () =>
      client.query(`select public.admin_street_merge('${OTHER}', '${ETEMBE}', 'Duplicate street record')`),
    );
    const moved = await client.query<{ count: number }>(
      `select count(*)::int as count from public.posts where community_id = '${ETEMBE}' and body = 'Keep this history'`,
    );
    expect(moved.rows[0]?.count).toBe(1);
    const membership = await client.query<{ count: number }>(
      `select count(*)::int as count from public.memberships where community_id = '${ETEMBE}' and user_id = '${BOLA}'`,
    );
    expect(membership.rows[0]?.count).toBe(1);
    const archived = await client.query<{ archived_at: string | null }>(
      `select archived_at from public.communities where id = '${OTHER}'`,
    );
    expect(archived.rows[0]?.archived_at).toBeTruthy();
    const visible = await one<{ count: number }>(
      BOLA,
      `select count(*)::int as count from public.communities where id = '${OTHER}'`,
    );
    expect(visible?.count).toBe(0);
    const audit = await client.query<{ count: number }>(
      `select count(*)::int as count from public.admin_audit where action = 'street.merged'`,
    );
    expect(audit.rows[0]?.count).toBe(1);
  });

  it("writes an official street notice that residents can read", async () => {
    await asUser(OWNER, () =>
      client.query(
        `select public.admin_publish_street_notice('${ETEMBE}', 'Water interruption', 'The tanker arrives at 8am on Saturday.', 'warning')`,
      ),
    );
    const notice = await one<{ title: string; official: boolean }>(
      ADA,
      `select title, official from public.community_notices where title = 'Water interruption'`,
    );
    expect(notice).toEqual({ title: "Water interruption", official: true });
  });
});

describe("audit protection", () => {
  it("refuses direct writes to the audit trail", async () => {
    await expect(
      asUser(MOD, () =>
        client.query(`insert into public.admin_audit (action, entity) values ('fake.action', 'post')`),
      ),
    ).rejects.toThrow(/permission denied/i);
    await expect(
      asUser(MOD, () => client.query(`delete from public.admin_audit where action = 'post.delete'`)),
    ).rejects.toThrow(/permission denied/i);
  });
});
