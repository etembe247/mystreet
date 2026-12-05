import { supabase } from "@/integrations/supabase/client";
import { isHostedUrl, uploadFileToCloudinary } from "@/lib/cloudinary";

/**
 * Media adapter for every upload in MY STREET.
 *
 * POLICY: all images, videos, voice notes and documents go to Cloudinary and
 * only the returned `secure_url` is stored in Supabase. Nothing is uploaded to
 * Supabase Storage, encoded as base64, or kept in the database.
 *
 * Callers keep their existing API: `uploadMedia(bucket, path, file)` returns
 * `{ error, url }`; store `url` in the row (media_path, attachment_path,
 * image_path, document_path, receipt_path, photo_path …). `mediaUrls` then
 * resolves those values for rendering — a Cloudinary URL is already public and
 * final, so it is returned unchanged.
 */

type UploadOptions = { contentType?: string; upsert?: boolean };
export type UploadResult = { error: { message: string } | null; url: string | null };

async function currentUserId(): Promise<string> {
  const { data } = await supabase.auth.getUser();
  return data.user?.id ?? "guest";
}

function withName(file: File | Blob, bucket: string): File {
  if (typeof File !== "undefined" && file instanceof File) return file;
  const extension = (file.type || "").split("/")[1]?.split(";")[0] || "bin";
  return new File([file], `${bucket}-${Date.now()}.${extension}`, {
    type: file.type || "application/octet-stream",
  });
}

/**
 * Upload one file to Cloudinary. `bucket` becomes the Cloudinary folder, so
 * post media, chat media, business products and receipts stay grouped.
 */
export async function uploadMedia(
  bucket: string,
  _path: string,
  file: File | Blob,
  _options: UploadOptions = {},
): Promise<UploadResult> {
  try {
    const userId = await currentUserId();
    const upload = await uploadFileToCloudinary(withName(file, bucket), userId, bucket);
    return { error: null, url: upload.url };
  } catch (error) {
    return {
      error: {
        message:
          error instanceof Error ? error.message : "Upload failed. Check your connection and try again.",
      },
      url: null,
    };
  }
}

/**
 * Resolve stored media values for rendering. Cloudinary URLs are final public
 * links, so they map to themselves. Values that are not hosted URLs (leftover
 * Supabase Storage paths from before the Cloudinary switch) cannot be served
 * and are omitted rather than producing a broken link.
 */
export async function mediaUrls(
  _bucket: string,
  paths: string[],
  _expiresIn = 3600,
): Promise<Map<string, string>> {
  const urls = new Map<string, string>();
  for (const path of paths) {
    if (path && isHostedUrl(path)) urls.set(path, path);
  }
  return urls;
}

/**
 * Removing a row's media is enough: Cloudinary unsigned uploads are public
 * assets and can only be deleted with the API secret, which never ships to the
 * browser. Kept as a no-op so existing call sites stay unchanged.
 */
export async function removeMedia(_bucket: string, _paths: string[]): Promise<void> {
  return;
}
