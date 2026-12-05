// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker, { type Env } from "../../workers/r2-gateway/src/index";

const objects = new Map<string, { bytes: Uint8Array; contentType: string }>();
const calls: string[] = [];

let readAllowed = true;
let writeAllowed = true;
let deleteAllowed = true;
let claimOk = true;

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}

function makeEnv(): Env {
  return {
    MEDIA: {
      async put(key, value, options) {
        objects.set(key, { bytes: new Uint8Array(value), contentType: options?.httpMetadata?.contentType ?? "" });
        return {};
      },
      async get(key) {
        const found = objects.get(key);
        if (!found) return null;
        return {
          body: found.bytes.buffer as ArrayBuffer,
          httpMetadata: { contentType: found.contentType },
          size: found.bytes.byteLength,
        };
      },
      async delete(key) {
        objects.delete(key);
      },
    },
    SUPABASE_URL: "https://supabase.test",
    SUPABASE_ANON_KEY: "anon-key",
    SIGNING_SECRET: "test-signing-secret",
    ALLOWED_ORIGINS: "http://localhost:5173",
    MAX_UPLOAD_BYTES: "1024",
  };
}

function request(method: string, path: string, init: { token?: string; body?: unknown; origin?: string } = {}) {
  const headers = new Headers();
  if (init.token) headers.set("Authorization", `Bearer ${init.token}`);
  if (init.body !== undefined) headers.set("Content-Type", "application/json");
  if (init.origin) headers.set("Origin", init.origin);
  const options: RequestInit = { method, headers };
  if (init.body !== undefined) options.body = JSON.stringify(init.body);
  return new Request(`https://media.test${path}`, options);
}

const call = (req: Request, env: Env = makeEnv()) => worker.fetch(req, env);

beforeEach(() => {
  objects.clear();
  calls.length = 0;
  readAllowed = true;
  writeAllowed = true;
  deleteAllowed = true;
  claimOk = true;

  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      calls.push(url);
      const authorization = new Headers(init?.headers).get("Authorization");
      if (url.endsWith("/auth/v1/user")) {
        return authorization === "Bearer good-token" ? jsonResponse({ id: "user" }) : jsonResponse({}, 401);
      }
      if (url.endsWith("/rpc/storage_can_read")) return jsonResponse(readAllowed);
      if (url.endsWith("/rpc/storage_can_write")) return jsonResponse(writeAllowed);
      if (url.endsWith("/rpc/storage_can_delete")) return jsonResponse(deleteAllowed);
      if (url.endsWith("/rpc/claim_media_object")) return claimOk ? jsonResponse(true) : jsonResponse({}, 500);
      // Database should never be asked to decide anything else here.
      return jsonResponse({}, 404);
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("media gateway", () => {
  it("reports health without touching the database", async () => {
    const response = await call(request("GET", "/health"));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ok: true, r2: true });
    expect(calls).toHaveLength(0);
  });

  it("refuses uploads without a signed-in Supabase user", async () => {
    const response = await call(request("PUT", "/object?bucket=post-media&path=11111111/photo.jpg", { body: "x" }));
    expect(response.status).toBe(401);
    expect(objects.size).toBe(0);
    expect(calls.some((url) => url.includes("storage_can_write"))).toBe(false);
  });

  it("uploads only after the database allows it, then records ownership", async () => {
    const response = await call(
      request("PUT", "/object?bucket=post-media&path=11111111/photo.jpg", { token: "good-token", body: "jpeg-bytes" }),
    );
    expect(response.status).toBe(201);
    expect(objects.get("post-media/11111111/photo.jpg")?.bytes.byteLength).toBe(12);
    expect(calls.some((url) => url.endsWith("/rpc/storage_can_write"))).toBe(true);
    expect(calls.some((url) => url.endsWith("/rpc/claim_media_object"))).toBe(true);
  });

  it("does not store a file the database refuses", async () => {
    writeAllowed = false;
    const response = await call(
      request("PUT", "/object?bucket=verification&path=aaaaaaaa/proof.pdf", { token: "good-token", body: "pdf" }),
    );
    expect(response.status).toBe(403);
    expect(objects.size).toBe(0);
    expect(calls.some((url) => url.endsWith("claim_media_object"))).toBe(false);
  });

  it("rejects files above the configured limit", async () => {
    const response = await call(
      request("PUT", "/object?bucket=post-media&path=11111111/big.jpg", {
        token: "good-token",
        body: "x".repeat(2048),
      }),
    );
    expect(response.status).toBe(413);
    expect(objects.size).toBe(0);
  });

  it("refuses path traversal", async () => {
    const response = await call(
      request("PUT", "/object?bucket=post-media&path=11111111/../22222222/x.jpg", { token: "good-token", body: "x" }),
    );
    expect(response.status).toBe(400);
    expect(objects.size).toBe(0);
  });

  it("signs a short-lived read link, serves the bytes, and rejects tampering or expiry", async () => {
    objects.set("post-media/11111111/photo.jpg", { bytes: new Uint8Array([1, 2, 3]), contentType: "image/jpeg" });
    const signed = await call(
      request("POST", "/sign", { token: "good-token", body: { bucket: "post-media", paths: ["11111111/photo.jpg"], expiresIn: 600 } }),
    );
    expect(signed.status).toBe(200);
    const body = (await signed.json()) as { urls: Record<string, string> };
    const link = body.urls["11111111/photo.jpg"];
    expect(link).toMatch(/^https:\/\/media\.test\/object\?/);

    const read = await call(request("GET", new URL(link!).pathname + new URL(link!).search));
    expect(read.status).toBe(200);
    expect(read.headers.get("Content-Type")).toBe("image/jpeg");
    expect(new Uint8Array(await read.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));

    const tampered = new URL(link!);
    tampered.searchParams.set("sig", `${tampered.searchParams.get("sig")}0`);
    expect((await call(request("GET", tampered.pathname + tampered.search))).status).toBe(403);

    const expired = new URL(link!);
    expired.searchParams.set("exp", "1");
    expect((await call(request("GET", expired.pathname + expired.search))).status).toBe(403);
  });

  it("omits paths the database says the reader cannot open", async () => {
    readAllowed = false;
    const signed = await call(
      request("POST", "/sign", { token: "good-token", body: { bucket: "verification", paths: ["bbbbbbbb/proof.pdf"] } }),
    );
    const body = (await signed.json()) as { urls: Record<string, string> };
    expect(body.urls).toEqual({});
  });

  it("deletes only when the database allows it", async () => {
    objects.set("post-media/11111111/photo.jpg", { bytes: new Uint8Array([1]), contentType: "image/jpeg" });
    deleteAllowed = false;
    const denied = await call(
      request("DELETE", "/object?bucket=post-media&path=11111111/photo.jpg", { token: "good-token" }),
    );
    expect(denied.status).toBe(403);
    expect(objects.size).toBe(1);

    deleteAllowed = true;
    const allowed = await call(
      request("DELETE", "/object?bucket=post-media&path=11111111/photo.jpg", { token: "good-token" }),
    );
    expect(allowed.status).toBe(204);
    expect(objects.size).toBe(0);
  });

  it("returns per-path results for a batch delete", async () => {
    objects.set("chat-media/c1/a.jpg", { bytes: new Uint8Array([1]), contentType: "image/jpeg" });
    const response = await call(
      request("POST", "/delete", { token: "good-token", body: { bucket: "chat-media", paths: ["c1/a.jpg"] } }),
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ removed: ["c1/a.jpg"], denied: [] });
    expect(objects.size).toBe(0);
  });

  it("answers CORS preflight only for configured origins", async () => {
    const allowed = await call(request("OPTIONS", "/object", { origin: "http://localhost:5173" }));
    expect(allowed.status).toBe(204);
    expect(allowed.headers.get("Access-Control-Allow-Origin")).toBe("http://localhost:5173");

    const stranger = await call(request("OPTIONS", "/object", { origin: "https://evil.example" }));
    expect(stranger.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });

  it("rejects an expired link before reading storage", async () => {
    const response = await call(request("GET", "/object?bucket=post-media&path=11111111/x.jpg&exp=1&sig=abc"));
    expect(response.status).toBe(403);
    expect(objects.size).toBe(0);
  });
});
