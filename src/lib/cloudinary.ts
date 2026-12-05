/**
 * Cloudinary uploads (unsigned preset, browser only).
 *
 * MY STREET policy: every large file — photos, videos, voice notes and
 * documents — goes to Cloudinary and only the returned `secure_url` is saved
 * in Supabase. Nothing is written to Supabase Storage, base64 or the database.
 *
 * Only the cloud name and an unsigned upload preset are used, both public
 * identifiers. The API secret must never appear in a VITE_* variable or in
 * this file: VITE_* values are inlined into the browser bundle.
 */

const env = import.meta.env as unknown as Record<string, string | undefined>;

export const CLOUDINARY_CLOUD_NAME = (env["VITE_CLOUDINARY_CLOUD_NAME"] ?? "").trim();

/** `VITE_CLOUDINARY_UPLOAD_PRESET` is the documented name; the old alias still works. */
export const CLOUDINARY_UPLOAD_PRESET = (
  env["VITE_CLOUDINARY_UPLOAD_PRESET"] ??
  env["VITE_CLOUDINARY_PRESET"] ??
  ""
).trim();

export function cloudinaryConfigured(): boolean {
  return Boolean(CLOUDINARY_CLOUD_NAME && CLOUDINARY_UPLOAD_PRESET);
}

/** Anything that is already a hosted URL (a Cloudinary secure_url). */
export function isHostedUrl(value: string | null | undefined): boolean {
  return typeof value === "string" && /^https?:\/\//i.test(value);
}

export type CloudinaryResource = "image" | "video" | "raw";

const IMAGE_LIMIT = 10 * 1024 * 1024; // 10 MB
const VIDEO_LIMIT = 100 * 1024 * 1024; // 100 MB
const RAW_LIMIT = 10 * 1024 * 1024; // 10 MB

const mb = (bytes: number) => `${Math.round((bytes / (1024 * 1024)) * 10) / 10} MB`;

/** Cloudinary treats audio as a video resource, and PDFs/archives as raw. */
export function resourceFor(file: { type?: string; name?: string }): CloudinaryResource {
  const type = (file.type ?? "").toLowerCase();
  const name = (file.name ?? "").toLowerCase();
  if (type.startsWith("video/") || type.startsWith("audio/")) return "video";
  if (type.startsWith("image/")) return "image";
  if (/\.(mp4|webm|mov|m4v|ogv|mp3|m4a|wav|ogg|opus|aac|3gp)$/.test(name)) return "video";
  if (/\.(jpe?g|png|webp|gif|avif|heic|heif)$/.test(name)) return "image";
  return "raw";
}

export function limitFor(resource: CloudinaryResource): number {
  if (resource === "image") return IMAGE_LIMIT;
  if (resource === "video") return VIDEO_LIMIT;
  return RAW_LIMIT;
}

function sanitizeName(name: string): string {
  const withoutExtension = name.replace(/\.[^./\\]+$/, "");
  return (
    withoutExtension
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "upload"
  );
}

const FALLBACK_NAMES: Record<CloudinaryResource, string> = {
  image: "photo.jpg",
  video: "clip.webm",
  raw: "document",
};

export type UploadFolder =
  | "avatars"
  | "posts"
  | "covers"
  | "chat"
  | "receipts"
  | "verification"
  | "business"
  | "places"
  | "post-media"
  | "chat-media"
  | "business-media"
  | "payment-receipts"
  | "place-photos";

export type CloudinaryUpload = { url: string; resourceType: CloudinaryResource };

/**
 * Upload one file and return its public https URL plus the Cloudinary resource
 * type. Throws an Error with a message that is safe to show to the user.
 */
export async function uploadFileToCloudinary(
  file: File | Blob,
  userId: string,
  folder: UploadFolder | string,
): Promise<CloudinaryUpload> {
  try {
    if (!(file instanceof Blob) || file.size === 0) {
      throw new Error("Choose a file to upload.");
    }

    const resourceType = resourceFor(file);
    const limit = limitFor(resourceType);
    if (file.size > limit) {
      throw new Error(
        `That file is ${mb(file.size)}. The limit is ${mb(limit)}. Choose a smaller file.`,
      );
    }

    if (!cloudinaryConfigured()) {
      throw new Error(
        "Uploads are not configured yet. Add VITE_CLOUDINARY_CLOUD_NAME and VITE_CLOUDINARY_UPLOAD_PRESET.",
      );
    }

    const originalName = file instanceof File && file.name ? file.name : FALLBACK_NAMES[resourceType];
    const form = new FormData();
    form.append("file", file, originalName);
    form.append("upload_preset", CLOUDINARY_UPLOAD_PRESET);
    form.append("folder", `mystreet/${folder}/${userId || "guest"}`);
    form.append("public_id", `${Date.now()}-${sanitizeName(originalName)}`);

    const response = await fetch(
      `https://api.cloudinary.com/v1_1/${encodeURIComponent(CLOUDINARY_CLOUD_NAME)}/${resourceType}/upload`,
      { method: "POST", body: form },
    );

    const payload = (await response.json().catch(() => null)) as
      | { secure_url?: string; error?: { message?: string } }
      | null;

    if (!response.ok || !payload?.secure_url) {
      throw new Error(
        payload?.error?.message
          ? `Upload failed: ${payload.error.message}`
          : "Upload failed. Check your connection and try again.",
      );
    }

    return { url: payload.secure_url, resourceType };
  } catch (error) {
    if (error instanceof Error) throw error;
    throw new Error("Upload failed. Check your connection and try again.");
  }
}

/** Convenience wrapper for the older call sites: returns just the secure_url. */
export async function uploadToCloudinary(
  file: File | Blob,
  userId: string,
  folder: UploadFolder | string,
): Promise<string> {
  const upload = await uploadFileToCloudinary(file, userId, folder);
  return upload.url;
}
