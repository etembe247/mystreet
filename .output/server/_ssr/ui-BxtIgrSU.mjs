import { n as supabase } from "./supabase-D0N7m_tL.mjs";
//#region node_modules/.nitro/vite/services/ssr/assets/ui-BxtIgrSU.js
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
var env = {
	"BASE_URL": "/",
	"DEV": false,
	"MODE": "production",
	"PROD": true,
	"SSR": true,
	"TSS_DEV_SERVER": "false",
	"TSS_DEV_SSR_STYLES_BASEPATH": "/",
	"TSS_DEV_SSR_STYLES_ENABLED": "true",
	"TSS_DISABLE_CSRF_MIDDLEWARE_WARNING": "false",
	"TSS_INLINE_CSS_ENABLED": "false",
	"TSS_ROUTER_BASEPATH": "",
	"TSS_SERVER_FN_BASE": "/_serverFn/",
	"VITE_ADMIN_EMAIL": "etembe247@gmail.com",
	"VITE_CLOUDINARY_CLOUD_NAME": "rvlff9bq",
	"VITE_CLOUDINARY_PRESET": "mystreet",
	"VITE_CLOUDINARY_UPLOAD_PRESET": "mystreet",
	"VITE_SUPABASE_ANON_KEY": "sb_publishable_Qqz95n2Q84g28AT2vNW1Gg_bvycqwP0",
	"VITE_SUPABASE_PROJECT_ID": "hhszrluctovlpgmeywzw",
	"VITE_SUPABASE_PUBLISHABLE_KEY": "sb_publishable_Qqz95n2Q84g28AT2vNW1Gg_bvycqwP0",
	"VITE_SUPABASE_URL": "https://dghssfhlbeycdjvusipb.supabase.co"
};
var CLOUDINARY_CLOUD_NAME = (env["VITE_CLOUDINARY_CLOUD_NAME"] ?? "").trim();
/** `VITE_CLOUDINARY_UPLOAD_PRESET` is the documented name; the old alias still works. */
var CLOUDINARY_UPLOAD_PRESET = (env["VITE_CLOUDINARY_UPLOAD_PRESET"] ?? env["VITE_CLOUDINARY_PRESET"] ?? "").trim();
function cloudinaryConfigured() {
	return Boolean(CLOUDINARY_CLOUD_NAME && CLOUDINARY_UPLOAD_PRESET);
}
/** Anything that is already a hosted URL (a Cloudinary secure_url). */
function isHostedUrl(value) {
	return typeof value === "string" && /^https?:\/\//i.test(value);
}
var IMAGE_LIMIT = 10485760;
var VIDEO_LIMIT = 104857600;
var RAW_LIMIT = 10485760;
var mb = (bytes) => `${Math.round(bytes / 1048576 * 10) / 10} MB`;
/** Cloudinary treats audio as a video resource, and PDFs/archives as raw. */
function resourceFor(file) {
	const type = (file.type ?? "").toLowerCase();
	const name = (file.name ?? "").toLowerCase();
	if (type.startsWith("video/") || type.startsWith("audio/")) return "video";
	if (type.startsWith("image/")) return "image";
	if (/\.(mp4|webm|mov|m4v|ogv|mp3|m4a|wav|ogg|opus|aac|3gp)$/.test(name)) return "video";
	if (/\.(jpe?g|png|webp|gif|avif|heic|heif)$/.test(name)) return "image";
	return "raw";
}
function limitFor(resource) {
	if (resource === "image") return IMAGE_LIMIT;
	if (resource === "video") return VIDEO_LIMIT;
	return RAW_LIMIT;
}
function sanitizeName(name) {
	return name.replace(/\.[^./\\]+$/, "").toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "upload";
}
var FALLBACK_NAMES = {
	image: "photo.jpg",
	video: "clip.webm",
	raw: "document"
};
/**
* Shrink a chosen picture until it fits the 80 KB profile-photo cap. Small
* files pass through untouched; large ones are re-encoded as JPEG at a few
* sizes and qualities. Throws a user-safe message when it cannot fit.
*/
async function prepareProfilePhoto(file) {
	if (!(file instanceof Blob) || file.size === 0) throw new Error("Choose a photo for your profile picture.");
	if (!file.type.startsWith("image/")) throw new Error("Profile pictures must be a JPG, PNG or WebP image.");
	if (file.size <= 81920) return file;
	if (typeof createImageBitmap !== "function") throw new Error("That photo is over 80 KB and this browser cannot resize it. Choose a smaller photo.");
	const bitmap = await createImageBitmap(file).catch(() => null);
	if (!bitmap) throw new Error("That photo could not be read. Choose a different one.");
	const canvas = document.createElement("canvas");
	const context = canvas.getContext("2d");
	if (!context) {
		bitmap.close?.();
		throw new Error("Your device could not resize that photo. Choose a smaller photo.");
	}
	try {
		for (const max of [
			512,
			400,
			320,
			240
		]) {
			const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
			canvas.width = Math.max(1, Math.round(bitmap.width * scale));
			canvas.height = Math.max(1, Math.round(bitmap.height * scale));
			context.fillStyle = "#ffffff";
			context.fillRect(0, 0, canvas.width, canvas.height);
			context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
			for (const quality of [
				.9,
				.8,
				.7,
				.6,
				.5,
				.4
			]) {
				const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
				if (blob && blob.size <= 81920) return new File([blob], "profile.jpg", { type: "image/jpeg" });
			}
		}
	} finally {
		bitmap.close?.();
	}
	throw new Error("That photo is still over 80 KB after resizing. Choose a smaller photo.");
}
/**
* Upload one file and return its public https URL plus the Cloudinary resource
* type. Throws an Error with a message that is safe to show to the user.
*/
async function uploadFileToCloudinary(file, userId, folder) {
	try {
		if (!(file instanceof Blob) || file.size === 0) throw new Error("Choose a file to upload.");
		const resourceType = resourceFor(file);
		const limit = limitFor(resourceType);
		if (file.size > limit) throw new Error(`That file is ${mb(file.size)}. The limit is ${mb(limit)}. Choose a smaller file.`);
		if (!cloudinaryConfigured()) throw new Error("Uploads are not configured yet. Add VITE_CLOUDINARY_CLOUD_NAME and VITE_CLOUDINARY_UPLOAD_PRESET.");
		const originalName = file instanceof File && file.name ? file.name : FALLBACK_NAMES[resourceType];
		const form = new FormData();
		form.append("file", file, originalName);
		form.append("upload_preset", CLOUDINARY_UPLOAD_PRESET);
		form.append("folder", `mystreet/${folder}/${userId || "guest"}`);
		form.append("public_id", `${Date.now()}-${sanitizeName(originalName)}`);
		const response = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(CLOUDINARY_CLOUD_NAME)}/${resourceType}/upload`, {
			method: "POST",
			body: form
		});
		const payload = await response.json().catch(() => null);
		if (!response.ok || !payload?.secure_url) throw new Error(payload?.error?.message ? `Upload failed: ${payload.error.message}` : "Upload failed. Check your connection and try again.");
		return {
			url: payload.secure_url,
			resourceType
		};
	} catch (error) {
		if (error instanceof Error) throw error;
		throw new Error("Upload failed. Check your connection and try again.");
	}
}
/** Convenience wrapper for the older call sites: returns just the secure_url. */
async function uploadToCloudinary(file, userId, folder) {
	return (await uploadFileToCloudinary(file, userId, folder)).url;
}
async function currentUserId() {
	const { data } = await supabase.auth.getUser();
	return data.user?.id ?? "guest";
}
function withName(file, bucket) {
	if (typeof File !== "undefined" && file instanceof File) return file;
	const extension = (file.type || "").split("/")[1]?.split(";")[0] || "bin";
	return new File([file], `${bucket}-${Date.now()}.${extension}`, { type: file.type || "application/octet-stream" });
}
/**
* Upload one file to Cloudinary. `bucket` becomes the Cloudinary folder, so
* post media, chat media, business products and receipts stay grouped.
*/
async function uploadMedia(bucket, _path, file, _options = {}) {
	try {
		const userId = await currentUserId();
		return {
			error: null,
			url: (await uploadFileToCloudinary(withName(file, bucket), userId, bucket)).url
		};
	} catch (error) {
		return {
			error: { message: error instanceof Error ? error.message : "Upload failed. Check your connection and try again." },
			url: null
		};
	}
}
/**
* Resolve stored media values for rendering. Cloudinary URLs are final public
* links, so they map to themselves. Values that are not hosted URLs (leftover
* Supabase Storage paths from before the Cloudinary switch) cannot be served
* and are omitted rather than producing a broken link.
*/
async function mediaUrls(_bucket, paths, _expiresIn = 3600) {
	const urls = /* @__PURE__ */ new Map();
	for (const path of paths) if (path && isHostedUrl(path)) urls.set(path, path);
	return urls;
}
/**
* Removing a row's media is enough: Cloudinary unsigned uploads are public
* assets and can only be deleted with the API secret, which never ships to the
* browser. Kept as a no-op so existing call sites stay unchanged.
*/
async function removeMedia(_bucket, _paths) {}
var $ = (id) => document.getElementById(id);
var esc = (v = "") => v.replace(/[&<>"']/g, (c) => ({
	"&": "&amp;",
	"<": "&lt;",
	">": "&gt;",
	"\"": "&quot;",
	"'": "&#39;"
})[c]);
var initials = (v = "") => v.trim().split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase() ?? "").join("") || "M";
var avatarColors = [
	"",
	"purple",
	"blue",
	"amber",
	"coral"
];
var avatarClass = (t = "") => avatarColors[[...t].reduce((a, c) => a + c.charCodeAt(0), 0) % avatarColors.length];
var fmt = (ts) => {
	const d = new Date(ts), now = /* @__PURE__ */ new Date();
	return d.toDateString() === now.toDateString() ? d.toLocaleTimeString([], {
		hour: "numeric",
		minute: "2-digit"
	}) : d.toLocaleDateString([], {
		month: "short",
		day: "numeric"
	});
};
var money = (value, currency = "NGN") => {
	const amount = Number.isFinite(value) ? value : 0;
	try {
		return new Intl.NumberFormat(void 0, {
			style: "currency",
			currency,
			maximumFractionDigits: 2
		}).format(amount);
	} catch {
		return `${currency} ${amount.toFixed(2)}`;
	}
};
var toastTimer;
function toast(msg) {
	const t = document.getElementById("toast");
	if (!t) return;
	t.textContent = msg;
	t.classList.add("show");
	clearTimeout(toastTimer);
	toastTimer = setTimeout(() => t.classList.remove("show"), 2800);
}
var modalLocked = false;
function openModal(html, after, locked = false) {
	modalLocked = locked;
	const card = $("modalCard"), backdrop = $("modalBackdrop");
	if (!card || !backdrop) return;
	card.innerHTML = html;
	backdrop.classList.remove("hidden");
	card.querySelector(".modal-close")?.addEventListener("click", closeModal);
	backdrop.onclick = (e) => {
		if (e.target === backdrop && !modalLocked) closeModal();
	};
	after?.();
}
function closeModal() {
	$("modalBackdrop")?.classList.add("hidden");
	modalLocked = false;
}
/** Promise-based confirmation built from the existing modal card. */
function confirmAction(title, body, confirmLabel = "Confirm") {
	return new Promise((resolve) => {
		openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">PLEASE CONFIRM</p><h2>${esc(title)}</h2><p>${esc(body)}</p>
      <div class="modal-actions"><button class="button-secondary" id="confirmNo">Cancel</button><button class="button-primary" id="confirmYes">${esc(confirmLabel)}</button></div>`, () => {
			$("confirmNo").onclick = () => {
				closeModal();
				resolve(false);
			};
			$("confirmYes").onclick = () => {
				closeModal();
				resolve(true);
			};
		});
	});
}
function busy(button, on, label = "Working…") {
	if (!button) return;
	if (on) {
		button.dataset["previous"] = button.textContent ?? "";
		button.textContent = label;
		button.disabled = true;
	} else {
		button.textContent = button.dataset["previous"] ?? button.textContent;
		button.disabled = false;
	}
}
var download = (blob, filename) => {
	const url = URL.createObjectURL(blob);
	const a = document.createElement("a");
	a.href = url;
	a.download = filename;
	document.body.append(a);
	a.click();
	a.remove();
	setTimeout(() => URL.revokeObjectURL(url), 4e3);
};
async function shareLink(url, title) {
	if (navigator.share) try {
		await navigator.share({
			title,
			url
		});
		return true;
	} catch {}
	try {
		await navigator.clipboard.writeText(url);
		toast("Link copied.");
		return true;
	} catch {
		toast("Copy this link: " + url);
		return false;
	}
}
function timeAgo(ts) {
	const diff = Date.now() - new Date(ts).getTime();
	const mins = Math.round(diff / 6e4);
	if (mins < 1) return "just now";
	if (mins < 60) return `${mins}m ago`;
	const hours = Math.round(mins / 60);
	if (hours < 24) return `${hours}h ago`;
	return `${Math.round(hours / 24)}d ago`;
}
//#endregion
export { toast as _, confirmAction as a, fmt as c, money as d, openModal as f, timeAgo as g, shareLink as h, closeModal as i, initials as l, removeMedia as m, avatarClass as n, download as o, prepareProfilePhoto as p, busy as r, esc as s, $ as t, mediaUrls as u, uploadMedia as v, uploadToCloudinary as y };
