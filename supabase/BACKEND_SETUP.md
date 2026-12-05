# MY STREET — Supabase backend setup and proof

Project: `hhszrluctovlpgmeywzw`
Dashboard: <https://supabase.com/dashboard/project/hhszrluctovlpgmeywzw>

This project (`hhszrluctovlpgmeywzw`) is **empty**: the app is connected to it
(`.env` holds its URL and publishable key) but it has no tables yet, every
screen that reads data will fail until you run the first file below.

You have three SQL files. Run them **in this order, one at a time**, in the SQL
editor: <https://supabase.com/dashboard/project/hhszrluctovlpgmeywzw/sql/new>

| # | File | What it does | Expected result |
|---|------|--------------|-----------------|
| 1 | `supabase/install_full_backend.sql` | Creates the whole backend on a fresh project: 52 tables, 124 functions, 130 RLS policies on those tables (plus storage policies), 6 storage buckets. Wrapped in `begin; … commit;`. | `Success. No rows returned` |
| 2 | `supabase/verify_backend.sql` | Read-only inventory: every table exists, has RLS on, has policies; buckets; functions. | 3 result grids (see below) |
| 3 | `supabase/backend_proof.sql` | Attacks the data as the wrong user, as a signed-out visitor and as a moderator, then rolls back. | 45 `PASS` notices + `ALL BACKEND PROOFS PASSED` |

Nothing else needs to be installed, deployed or configured for the database.

---

## 1. Apply the migration

1. Open <https://supabase.com/dashboard/project/hhszrluctovlpgmeywzw/sql/new>
2. Open `supabase/install_full_backend.sql` from this project, select all of it
   (Ctrl+A / Cmd+A), copy it into the editor.
3. Click **Run** (Ctrl+Enter / Cmd+Enter).

Expected: **Success. No rows returned**.

The file is one transaction. If any statement fails, PostgreSQL rolls the whole
thing back and the database is exactly as it was — so it is safe to fix the
error and run it again. Run it **once** on a successful database: it adds
columns and constraints, so a second run stops at `column … already exists`
(again with no changes made).

`install_full_backend.sql` is the core schema (`0000`–`0003`) plus the feature
migrations (`0004`–`0005`) and the community desk migration concatenated into
one transaction, with the defects fixed (0004 originally aborted with `cannot
change return type of existing function` and `function … is not unique`; the
missing grants and the `chat-media` / `place-photos` buckets are included;
publication changes are guarded).

On a database that already has the schema, apply the feature changes with the
migration files instead, in this order:

- `supabase/migrations/20261201000000_my_street_backend.sql` (needs `0000`–`0003`)
- `supabase/migrations/20261202000000_community_desk.sql` (needs the file above)
- `supabase/migrations/20261203000000_community_updates_and_residency.sql`
  (member updates, realtime publication, three-day residency checks)
- `supabase/migrations/20261204000000_r2_media_gateway.sql`
  (`media_objects` ownership plus the access functions the Cloudflare R2
  Worker calls)
- `supabase/migrations/20261205000000_super_admin_control_centre.sql`
  (administrative roles, enforcement, verification queues, announcements,
  audit trail and the owner exception — see section 8)

The halves are also kept separately for reference:
`drizzle/migrations/0000…`–`0003…` and the two files in `supabase/migrations/`.
Use `install_full_backend.sql` here.

## 2. Verify the objects exist

Run `supabase/verify_backend.sql`. You should get three grids:

1. **52 tables**, each with `table_exists = true`, `rls_enabled = true` and
   `policies > 0`. A `false` or `0` in any row means step 1 did not complete.
   The community desk is `community_notices`, `community_polls`,
   `poll_options`, `poll_votes`, `opportunity_posts`; residency is
   `residency_checks` and `residency_pings`; R2 uploads are tracked in
   `media_objects`.
2. **6 buckets**: `avatars` (public), and private `post-media`, `chat-media`,
   `place-photos`, `business-media`, `verification`.
3. **Every function**, each with at least one overload — `claim_username`,
   `complete_sale`, `adjust_stock`, `create_direct_conversation`,
   `public_catalogue`, `shared_document`, `review_verification`, `create_poll`,
   `start_residency_check`, `confirm_residency`, and so on.

## 3. Prove the security model

Run `supabase/backend_proof.sql`. Open the **Notices** tab of the results panel.

Expected: 45 lines beginning `PASS`, then one grid row
`ALL BACKEND PROOFS PASSED`.

The script creates four throwaway accounts (Alice, Bob, Carol, a moderator) plus
a street, post, comment, business, product, stock movement, invoice and a direct
chat, then tries to break in. It ends with `rollback;`, so **no test user or row
is left behind** — not even in `auth.users`. If a check fails it stops with
`FAIL <check name>` and rolls everything back.

What it proves, in plain terms:

- New signups get a profile and a unique username automatically.
- A signed-out visitor (the `anon` key) cannot read profiles, posts, messages,
  businesses, invoices or share links, and cannot create a business.
- A published catalogue is readable without an account but **never** exposes
  `cost_price` or `stock`.
- Another signed-in account cannot read or write your businesses, products,
  stock history, invoices, receipts, sale items or notifications; cannot change
  your prices; cannot ring up a sale, adjust stock or review verification
  requests; and cannot make itself an admin.
- A direct message is readable only by its two participants; an outsider cannot
  read it, cannot post into a street they have not joined, and cannot open a DM
  with a stranger.
- The owner can edit their own comment (and `edited_at` is stamped), restock,
  complete a sale (stock drops, receipt written) and file a report.
- A moderator can read the report queue.
- Only `avatars` is a public bucket; media for posts, chats, places, businesses
  and verification documents is private.

## 4. Auth settings (dashboard only)

Check <https://supabase.com/dashboard/project/hhszrluctovlpgmeywzw/auth/providers>
and <https://supabase.com/dashboard/project/hhszrluctovlpgmeywzw/auth/url-configuration>:

- **Email** provider: enabled. `Confirm email` is currently **on**, so a new
  signup must click the link in the email before it can sign in. Fine for
  production; while testing, either confirm through the inbox or toggle
  `Confirm email` off, then back on before launch.
- **Site URL** and **Redirect URLs** must include the address you open the app
  on (for local testing `http://localhost:5173`, plus your production domain).
  Otherwise the confirmation and password-reset links bounce to the wrong page.
- Nothing else is required — the app signs up and signs in with the publishable
  key in `.env`; no service-role key is used or needed in the browser.

## 5. App environment

`.env` already holds `SUPABASE_URL` / `SUPABASE_PUBLISHABLE_KEY` (and the
`VITE_` copies the client reads). Do **not** add a service-role key to a
`VITE_` variable — anything prefixed `VITE_` is shipped to the browser.

## 6. Cloudflare R2 media (optional)

Uploads work without this: Supabase Storage is the default and the fallback.
To store private media in R2 instead, deploy the Worker in
`workers/r2-gateway/` (its README has the exact commands), then set on the app:

```
VITE_R2_GATEWAY_URL=https://my-street-media.<account>.workers.dev
```

and rebuild. The Worker checks every read, upload and delete against
`storage_can_read`, `storage_can_write` and `storage_can_delete`, which mirror
the Storage policies, so moving bytes does not loosen who may see what. Save
address documents (`verification`) and chat media stay private; only `avatars`
remains on Supabase Storage because that bucket is public.

`npm test` includes `src/test/database.test.ts`, which loads this install file
into PGlite and proves member notices, problem reports (database-issued `MS-`
reference), polls and votes, three-day residency and the R2 access rules all
reach the database under RLS.

## 7. Smoke test in the app

After step 1, sign in with a real account and walk these paths once:

1. Sign up → profile appears, username is assigned.
2. Join a street → post → comment → edit the comment (shows "edited").
3. React and save a post; check the count changes after a reload.
4. Create a business → add a product with stock → adjust stock → make a sale
   → the receipt number is shown and stock went down.
5. Create an invoice; open its share link in a private window with the
   publishable key only — it should render without signing in.
6. Send a direct message from account A; account B receives a notification and
   can read it; account C cannot see the conversation at all.
7. Upload a post image and a business logo — both buckets exist now, so the
   upload should succeed instead of failing silently. With
   `VITE_R2_GATEWAY_URL` set, the same upload goes through the Worker and the
   photo still loads from a signed link.

## 8. Super Admin Control Centre

The control centre is a separate admin surface at `/admin`. It is not in the
Home | Map | Chat | Profile navigation; the profile card ("Control centre") and
the desktop drawer only open it for accounts the database says hold a role.

### Roles and permissions

Roles live in `admin_roles` (not in the legacy `user_roles` / `app_role` enum, so
the install stays one transaction):

| Role | Can do |
|---|---|
| `super_admin` | Everything; only the provisioned owner holds it |
| `platform_admin` | The permissions listed in its `permissions` array |
| `moderator` | Reports, content, community issues |
| `verification_reviewer` | Resident, street-change, neighbour, business and map queues |
| `street_admin` | One street (`community_id` scope), never platform-wide |

Permissions are checked by `admin_can(permission)` inside every SECURITY
DEFINER function. The page only renders what those functions return, so hiding
a button, editing the page or calling the RPC by hand changes nothing.
`admin_scopes()` returns `NULL` for platform-wide administrators and the assigned
street ids otherwise.

Only the Super Admin can grant or revoke roles (`admin_grant_role`,
`admin_revoke_role`), and `super_admin` cannot be granted through them.

### Provision the platform owner (once)

1. Create the owner's account through the app's normal sign-up, so a `profiles`
   row exists. Note its **immutable user id** in Authentication → Users.
2. Run this in the SQL editor (it runs as the project owner, the only role with
   `execute` on the function):

```sql
select public.provision_platform_owner(
  '00000000-0000-0000-0000-000000000000',  -- the owner's user id
  'Platform owner'
);
```

That writes `platform_owner`, the `super_admin` role and an `owner.provisioned`
audit entry. No frontend form and no ordinary user can call it: execute is
granted to `service_role` only and revoked from `public`, `authenticated` and
`anon`. A second, different account is refused.

The owner does **not** upload a rent receipt, utility bill or tenancy document.
Resident membership is assigned separately and explicitly, and only by the
provisioned owner's own session — for example from the app:

```js
await supabase.rpc('owner_set_residency', { _community: '<street uuid>', _note: 'Owner residency' })
```

It sets `address_verified`/`community_id` for that account, records method
`owner_exception` and writes `owner.residency_assigned` to the audit trail. It
never grants verification to anybody else and is not a general bypass.

### What is in the control centre

- Overview KPIs from live counts (`admin_overview`), recent audit activity.
- Users: search, profile, permitted edits, street correction, suspend, ban,
  restrict posting/commenting/messaging/group participation, lift, appeals,
  private notes. Restrictions are enforced by triggers and by
  `can_send_message`, so an old session cannot keep using a restricted feature.
- Content: posts, comments and community issues with search, reported-only
  filter, hide/restore, lock comments, pin, remove. Removing a post or comment
  copies the original into `content_archive` (readable with `content`
  permission) instead of rewriting the author's words.
- Streets: create, edit, archive/restore, merge duplicates through a safe
  migration (`admin_street_merge` moves records and archives the source), assign
  street administrators, publish/retract official notices.
- Groups: street groups only, create, correct, assign/remove admins, suspend,
  restore, reported messages.
- Verification: separate queues for residents, street changes, neighbour
  recommendations, businesses, map contributors and map contributions, with
  approve / reject / request information / revoke and recorded methods.
- Businesses, map places, reports, announcements, platform settings,
  administrators and the audit trail.

### Chat privacy

`admin_conversations` never returns direct conversations, `admin_conversation_detail`
refuses them, and `admin_read_reported_message` requires an existing report, a
reason of at least ten characters, and writes `conversation_access_log`. Street
administrators cannot read direct messages at all. Administrators cannot send
messages as another account.

### Notifications and audit

Every sensitive action writes `admin_audit` (actor, action, entity, before/after
state, reason, timestamp). `admin_audit` has `SELECT` for administrators with
the `audit` permission and no write grant: rows are written only by definer
functions, so nobody can erase their own trail.

---

## Troubleshooting

| Message | Cause / fix |
|---|---|
| `cannot change return type of existing function` | You ran `drizzle/migrations/0004…` directly. Run the merged `supabase/migrations/20261201000000_my_street_backend.sql` instead. |
| `function "create_community_conversation" is not unique` | Same — the merged file drops the ambiguous overload before recreating. |
| `permission denied for schema auth` / `must be owner of table objects` | You are not running as the project owner. Use the Dashboard SQL editor (runs as `postgres`), not a restricted connection. |
| `relation "supabase_realtime" does not exist` | You are pointed at a plain local Postgres. The guard only applies outside Supabase; on the real project this block succeeds. |
| `function auth.uid() does not exist` | Wrong database — this SQL only runs against Supabase. |
| Proof stops at `insert into auth.users …` | Your Supabase auth schema has a column set I have not seen. Send me the exact error line; everything before it rolled back and nothing was kept. |
| `FAIL …` in the proof | That is a real regression in the policies. Send me the FAIL line and I will fix the migration. |

## How residency verification works

Address verification (Level 2) offers three methods; the first is the location
check and the other two are the fallbacks:

1. **Three days of location.** The app asks the browser for the current
   position, then calls `start_residency_check(community, lat, lng, accuracy)`.
   One check-in is recorded per calendar day (`residency_pings` is unique on
   `check_id, ping_day`), and only when the position is within the community
   radius (default 1,500 m, stored on `communities.radius_m`). After three
   different days **and** 72 hours, `confirm_residency()` marks
   `profiles.address_verified = true` and records an approved
   `verification_requests` row. Check-ins outside the radius, same-day repeats
   and non-members are refused by the database, not by the browser.
2. **Proof of address document.** The existing `verification` bucket upload,
   reviewed in the moderation queue by `review_verification()`.
3. **Neighbour attestation or moderator visit.**
   `request_residency_review()` places a pending Level 2 request with the note
   for a moderator.

Coordinates are private: `residency_checks` and `residency_pings` are readable
only by the owner and moderators, and no coordinate is ever copied to a public
profile or post. The check works with the browser's own geolocation API in any
country; it does not depend on a map key, country list or currency.

`communities.latitude` / `longitude` are optional. When a community has no
centre yet, the first check-in defines it and later check-ins must be within
`radius_m` of that point; a moderator can set the exact centre later.

## Files in this folder

- `install_full_backend.sql` — the one to run on this fresh project.
- `migrations/20261201000000_my_street_backend.sql` — 0004+0005 only, for a
  database that already has the core schema.
- `migrations/20261202000000_community_desk.sql` — notices, polls, reports and
  the opportunity board.
- `migrations/20261203000000_community_updates_and_residency.sql` — member
  updates, realtime publication and the three-day residency check.
- `migrations/20261204000000_r2_media_gateway.sql` — R2 media ownership and
  the access functions the Worker calls.
- `migrations/20261205000000_super_admin_control_centre.sql` — the Super Admin
  Control Centre (roles, enforcement, verification, audit, owner exception).
- `../workers/r2-gateway/` — the Cloudflare Worker that enforces those rules.
- `verify_backend.sql` — object inventory.
- `backend_proof.sql` — the 45-check security test (rolls back).
- `BACKEND_SETUP.md` — this guide.
