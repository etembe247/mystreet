/**
 * MY STREET media gateway (Cloudflare Worker + R2).
 *
 * The browser uploads private media here instead of Supabase Storage. This
 * Worker does not decide access by itself: it presents the caller's Supabase
 * JWT to the database functions `storage_can_read`, `storage_can_write` and
 * `storage_can_delete`, which mirror the storage.objects policies. Bytes live
 * in R2 under `<bucket>/<path>`.
 *
 * Endpoints
 *   POST   /sign    { bucket, paths[], expiresIn }  -> { urls: { path: url } }
 *   PUT    /object?bucket=&path=                     -> 201 { bucket, path }
 *   GET    /object?bucket=&path=&exp=&sig=           -> bytes
 *   DELETE /object?bucket=&path=                     -> 204
 *   POST   /delete  { bucket, paths[] }              -> { removed[], denied[] }
 *   GET    /health                                   -> { ok, r2 }
 *
 * Secrets: SUPABASE_ANON_KEY, SIGNING_SECRET.
 * Vars: SUPABASE_URL, ALLOWED_ORIGINS, MAX_UPLOAD_BYTES.
 */

export interface R2ObjectLike {
  body: ReadableStream | ArrayBuffer;
  httpMetadata?: { contentType?: string };
  size?: number;
}

export interface R2BucketLike {
  put(key: string, value: ArrayBuffer, options?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
  get(key: string): Promise<R2ObjectLike | null>;
  delete(key: string): Promise<void>;
}

export interface Env {
  MEDIA: R2BucketLike;
  SUPABASE_URL: string;
  SUPABASE_ANON_KEY: string;
  SIGNING_SECRET: string;
  ALLOWED_ORIGINS?: string;
  MAX_UPLOAD_BYTES?: string;
}

const BUCKETS = new Set(["post-media", "chat-media", "business-media", "verification", "place-photos"]);
const DEFAULT_MAX_BYTES = 8 * 1024 * 1024;
const MAX_EXPIRY = 86_400;
const MIN_EXPIRY = 60;

const json = (data: unknown, status = 200, headers: HeadersInit = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers },
  });

function allowedOrigin(request: Request, env: Env): string | null {
  const origin = request.headers.get("Origin");
  if (!origin) return null;
  const allowed = (env.ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  if (allowed.includes("*") || allowed.includes(origin)) return origin;
  return null;
}

function cors(request: Request, env: Env): Record<string, string> {
  const origin = allowedOrigin(request, env);
  if (!origin) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Allow-Methods": "GET, PUT, POST, DELETE, OPTIONS",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

function safePath(path: string | null): string | null {
  if (!path) return null;
  if (path.length < 3 || path.length > 512) return null;
  if (path.includes("..") || path.includes("//") || path.startsWith("/")) return null;
  if (!/^[A-Za-z0-9_][A-Za-z0-9_./-]*$/.test(path)) return null;
  if (!path.includes("/")) return null;
  return path;
}

const keyFor = (bucket: string, path: string) => `${bucket}/${path}`;
const bearer = (request: Request) => request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") ?? "";

async function supabase(
  env: Env,
  token: string,
  route: string,
  init: RequestInit = {},
): Promise<Response> {
  return fetch(`${env.SUPABASE_URL.replace(/\/+$/, "")}${route}`, {
    ...init,
    headers: {
      apikey: env.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
  });
}

async function signedIn(env: Env, token: string): Promise<boolean> {
  if (!token) return false;
  const response = await supabase(env, token, "/auth/v1/user");
  return response.ok;
}

async function can(env: Env, token: string, fn: string, bucket: string, path: string): Promise<boolean> {
  const response = await supabase(env, token, `/rest/v1/rpc/${fn}`, {
    method: "POST",
    body: JSON.stringify({ _bucket: bucket, _path: path }),
  });
  if (!response.ok) return false;
  return (await response.json().catch(() => false)) === true;
}

async function hmac(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return [...new Uint8Array(signature)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function sameSecret(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let index = 0; index < a.length; index += 1) diff |= a.charCodeAt(index) ^ b.charCodeAt(index);
  return diff === 0;
}

async function readJson<T>(request: Request): Promise<T | null> {
  try {
    return (await request.json()) as T;
  } catch {
    return null;
  }
}

async function handleSign(request: Request, env: Env): Promise<Response> {
  const token = bearer(request);
  if (!(await signedIn(env, token))) return json({ error: "Sign in to read this media" }, 401);
  const body = await readJson<{ bucket?: string; paths?: string[]; expiresIn?: number }>(request);
  if (!body || typeof body.bucket !== "string" || !BUCKETS.has(body.bucket) || !Array.isArray(body.paths)) {
    return json({ error: "bucket and paths are required" }, 400);
  }
  const requested = body.paths.slice(0, 100);
  const expires = Math.min(MAX_EXPIRY, Math.max(MIN_EXPIRY, Math.round(Number(body.expiresIn) || 3600)));
  const expiresAt = Math.floor(Date.now() / 1000) + expires;
  const urls: Record<string, string> = {};
  const origin = new URL(request.url).origin;
  for (const path of requested) {
    const safe = safePath(path);
    if (!safe) continue;
    if (!(await can(env, token, "storage_can_read", body.bucket, safe))) continue;
    const signature = await hmac(env.SIGNING_SECRET, `${body.bucket}/${safe}:${expiresAt}`);
    urls[safe] =
      `${origin}/object?bucket=${encodeURIComponent(body.bucket)}&path=${encodeURIComponent(safe)}` +
      `&exp=${expiresAt}&sig=${signature}`;
  }
  return json({ urls, expiresAt });
}

async function handleRead(request: Request, url: URL, env: Env): Promise<Response> {
  const bucket = url.searchParams.get("bucket") ?? "";
  const path = safePath(url.searchParams.get("path"));
  if (!BUCKETS.has(bucket) || !path) return json({ error: "Unknown media" }, 400);

  const exp = Number(url.searchParams.get("exp"));
  const sig = url.searchParams.get("sig") ?? "";
  if (!Number.isFinite(exp) || exp * 1000 < Date.now()) return json({ error: "This media link has expired" }, 403);
  const expected = await hmac(env.SIGNING_SECRET, `${bucket}/${path}:${exp}`);
  if (!sameSecret(sig, expected)) return json({ error: "This media link is not valid" }, 403);

  const object = await env.MEDIA.get(keyFor(bucket, path));
  if (!object) return json({ error: "Not found" }, 404);
  return new Response(object.body, {
    headers: {
      "Content-Type": object.httpMetadata?.contentType ?? "application/octet-stream",
      "Cache-Control": "private, max-age=300",
      "Content-Length": String(object.size ?? ""),
      "X-Content-Type-Options": "nosniff",
    },
  });
}

async function handleUpload(request: Request, url: URL, env: Env): Promise<Response> {
  const token = bearer(request);
  if (!(await signedIn(env, token))) return json({ error: "Sign in to upload" }, 401);
  const bucket = url.searchParams.get("bucket") ?? "";
  const path = safePath(url.searchParams.get("path"));
  if (!BUCKETS.has(bucket) || !path) return json({ error: "Unknown upload destination" }, 400);

  const limit = Math.max(1024, Number(env.MAX_UPLOAD_BYTES) || DEFAULT_MAX_BYTES);
  const declared = Number(request.headers.get("Content-Length") ?? 0);
  if (declared > limit) return json({ error: "This file is too large" }, 413);
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength === 0) return json({ error: "The file is empty" }, 400);
  if (bytes.byteLength > limit) return json({ error: "This file is too large" }, 413);

  if (!(await can(env, token, "storage_can_write", bucket, path))) {
    return json({ error: "You cannot upload this file here" }, 403);
  }

  const contentType = request.headers.get("Content-Type") ?? "application/octet-stream";
  await env.MEDIA.put(keyFor(bucket, path), bytes, { httpMetadata: { contentType } });

  const claimed = await supabase(env, token, "/rest/v1/rpc/claim_media_object", {
    method: "POST",
    body: JSON.stringify({ _bucket: bucket, _path: path, _bytes: bytes.byteLength }),
  });
  if (!claimed.ok) {
    await env.MEDIA.delete(keyFor(bucket, path));
    return json({ error: "The upload could not be recorded" }, 500);
  }
  return json({ bucket, path, bytes: bytes.byteLength }, 201);
}

async function handleDelete(request: Request, url: URL, env: Env): Promise<Response> {
  const token = bearer(request);
  if (!(await signedIn(env, token))) return json({ error: "Sign in to delete" }, 401);
  const bucket = url.searchParams.get("bucket") ?? "";
  const path = safePath(url.searchParams.get("path"));
  if (!BUCKETS.has(bucket) || !path) return json({ error: "Unknown media" }, 400);
  if (!(await can(env, token, "storage_can_delete", bucket, path))) {
    return json({ error: "You cannot delete this file" }, 403);
  }
  await env.MEDIA.delete(keyFor(bucket, path));
  return new Response(null, { status: 204 });
}

async function handleBatchDelete(request: Request, env: Env): Promise<Response> {
  const token = bearer(request);
  if (!(await signedIn(env, token))) return json({ error: "Sign in to delete" }, 401);
  const body = await readJson<{ bucket?: string; paths?: string[] }>(request);
  if (!body || typeof body.bucket !== "string" || !BUCKETS.has(body.bucket) || !Array.isArray(body.paths)) {
    return json({ error: "bucket and paths are required" }, 400);
  }
  const removed: string[] = [];
  const denied: string[] = [];
  for (const candidate of body.paths.slice(0, 50)) {
    const path = safePath(candidate);
    if (!path) continue;
    if (!(await can(env, token, "storage_can_delete", body.bucket, path))) {
      denied.push(candidate);
      continue;
    }
    await env.MEDIA.delete(keyFor(body.bucket, path));
    removed.push(path);
  }
  return json({ removed, denied });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const headers = cors(request, env);

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });

    try {
      if (url.pathname === "/health") {
        return json({ ok: true, r2: Boolean(env.MEDIA) }, 200, headers);
      }
      if (url.pathname === "/sign" && request.method === "POST") {
        return withCors(await handleSign(request, env), headers);
      }
      if (url.pathname === "/object") {
        if (request.method === "GET") return withCors(await handleRead(request, url, env), headers);
        if (request.method === "PUT") return withCors(await handleUpload(request, url, env), headers);
        if (request.method === "DELETE") return withCors(await handleDelete(request, url, env), headers);
        return json({ error: "Method not allowed" }, 405, headers);
      }
      if (url.pathname === "/delete" && request.method === "POST") {
        return withCors(await handleBatchDelete(request, env), headers);
      }
      return json({ error: "Not found" }, 404, headers);
    } catch (error) {
      console.error("media gateway error", error);
      return json({ error: "The media service failed. Try again." }, 500, headers);
    }
  },
};

function withCors(response: Response, headers: Record<string, string>): Response {
  for (const [name, value] of Object.entries(headers)) response.headers.set(name, value);
  return response;
}
