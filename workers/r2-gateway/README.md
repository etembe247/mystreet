# MY STREET media gateway (Cloudflare R2)

Private media — post photos, chat images and voice notes, business product
images, place photos and verification documents — can be stored in Cloudflare
R2 instead of Supabase Storage. The browser uploads through this Worker.

**Access is still decided by Supabase.** The Worker forwards the caller's
Supabase JWT to `storage_can_read`, `storage_can_write` and
`storage_can_delete`, which mirror the `storage.objects` policies. It never
invents its own rules, and it stores bytes only after the database says yes.
Supabase Storage remains the fallback path in `src/mesh/storage.ts`, so the app
keeps working if the Worker is not configured or is unreachable.

## What you need

- The backend SQL applied, including section 12 (`media_objects` and the four
  gateway functions). Run `supabase/install_full_backend.sql` on a fresh
  project, or `supabase/migrations/20261204000000_r2_media_gateway.sql` on an
  existing one.
- A Cloudflare account with R2 enabled.

## Deploy

```bash
cd workers/r2-gateway
npx wrangler login
npx wrangler r2 bucket create my-street-media
npx wrangler secret put SUPABASE_ANON_KEY   # paste the project's publishable key
npx wrangler secret put SIGNING_SECRET      # paste a long random string, e.g. openssl rand -hex 32
npx wrangler deploy
```

Then set `ALLOWED_ORIGINS` in `wrangler.toml` to the exact origins that serve
the app (local dev, preview, production), and deploy again.

Wrangler prints the Worker URL, for example
`https://my-street-media.<account>.workers.dev`. Add it to the app's build
environment:

```
VITE_R2_GATEWAY_URL=https://my-street-media.<account>.workers.dev
```

Rebuild the app. Without that variable every upload keeps going to Supabase
Storage exactly as before.

## Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/sign` | `{ bucket, paths[], expiresIn }` → short-lived signed read links for the paths the database allows |
| `PUT` | `/object?bucket=&path=` | Upload; requires `Authorization: Bearer <supabase access token>` |
| `GET` | `/object?bucket=&path=&exp=&sig=` | Read a signed link |
| `DELETE` | `/object?bucket=&path=` | Delete one object |
| `POST` | `/delete` | `{ bucket, paths[] }` → `{ removed, denied }` |
| `GET` | `/health` | `{ ok, r2 }` |

Buckets: `post-media`, `chat-media`, `business-media`, `place-photos`,
`verification`. Objects are stored as `<bucket>/<path>`, matching the folder
layout the Storage policies already use.

Avatars stay in the public `avatars` bucket on Supabase Storage; there is no
private access to enforce for a public image.

## Verify locally

```bash
cd workers/r2-gateway
npx wrangler dev --local --port 8788
curl http://127.0.0.1:8788/health
```

`npm test` covers the Worker itself: JWT rejection, database-authorised
uploads, refused uploads, size limits, path traversal, signed reads, tampering,
expiry, deletes, batch deletes and CORS.

## Limits and notes

- Maximum upload is `MAX_UPLOAD_BYTES` (8 MB by default); the UI already caps
  files at 8–10 MB.
- Signed links last 60 seconds to 24 hours; the app asks for 1 hour.
- The Worker does not proxy uploads through Supabase, so R2 egress is billed by
  Cloudflare. Nothing else in the app changes.
