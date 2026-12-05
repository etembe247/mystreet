// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { getUser: async () => ({ data: { user: { id: "user-1" } } }) } },
}));

const IMAGE_URL =
  "https://res.cloudinary.com/demo-cloud/image/upload/v1/mystreet/post-media/user-1/photo.jpg";
const VOICE_URL =
  "https://res.cloudinary.com/demo-cloud/video/upload/v1/mystreet/chat-media/user-1/voice.webm";

const ok = (url: string) => new Response(JSON.stringify({ secure_url: url }), { status: 200 });

/** The adapter reads import.meta.env once, so each test imports it fresh. */
async function adapter() {
  vi.resetModules();
  return import("@/mesh/storage");
}

const file = (name = "photo.jpg", type = "image/jpeg", bytes = 12) =>
  new File(["x".repeat(bytes)], name, { type });

beforeEach(() => {
  vi.stubEnv("VITE_CLOUDINARY_CLOUD_NAME", "demo-cloud");
  vi.stubEnv("VITE_CLOUDINARY_UPLOAD_PRESET", "mystreet");
  vi.stubEnv("VITE_CLOUDINARY_PRESET", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Cloudinary media adapter", () => {
  it("uploads a post photo and returns only the Cloudinary secure_url", async () => {
    const fetchSpy = vi.fn(async () => ok(IMAGE_URL));
    vi.stubGlobal("fetch", fetchSpy);

    const { uploadMedia } = await adapter();
    const result = await uploadMedia("post-media", "street/photo.jpg", file());

    expect(result.error).toBeNull();
    expect(result.url).toBe(IMAGE_URL);

    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.cloudinary.com/v1_1/demo-cloud/image/upload");
    const form = init.body as FormData;
    expect(form.get("upload_preset")).toBe("mystreet");
    expect(String(form.get("folder"))).toContain("mystreet/post-media/user-1");
  });

  it("sends voice notes to the video endpoint, which Cloudinary uses for audio", async () => {
    const fetchSpy = vi.fn(async () => ok(VOICE_URL));
    vi.stubGlobal("fetch", fetchSpy);

    const { uploadMedia } = await adapter();
    const result = await uploadMedia("chat-media", "c1/voice.webm", file("voice.webm", "audio/webm"));

    expect(result.url).toBe(VOICE_URL);
    const [url] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.cloudinary.com/v1_1/demo-cloud/video/upload");
  });

  it("rejects a file over the size limit before contacting Cloudinary", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const { uploadMedia } = await adapter();
    const result = await uploadMedia("post-media", "big.jpg", file("big.jpg", "image/jpeg", 11 * 1024 * 1024));

    expect(result.url).toBeNull();
    expect(result.error?.message).toContain("limit is 10 MB");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("surfaces the Cloudinary error message", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: { message: "Upload preset not found" } }), { status: 400 })),
    );

    const { uploadMedia } = await adapter();
    const result = await uploadMedia("post-media", "photo.jpg", file());

    expect(result.error?.message).toContain("Upload preset not found");
  });

  it("resolves stored Cloudinary URLs unchanged and ignores legacy storage paths", async () => {
    const { mediaUrls } = await adapter();
    const urls = await mediaUrls("post-media", [IMAGE_URL, "street/old-photo.jpg"]);

    expect(urls.get(IMAGE_URL)).toBe(IMAGE_URL);
    expect(urls.has("street/old-photo.jpg")).toBe(false);
    expect(urls.size).toBe(1);
  });

  it("removes a reference without any network call", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const { removeMedia } = await adapter();
    await expect(removeMedia("post-media", [IMAGE_URL])).resolves.toBeUndefined();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
