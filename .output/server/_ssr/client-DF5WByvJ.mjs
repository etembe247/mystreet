import { t as createClient } from "../_libs/supabase__supabase-js.mjs";
import processModule from "node:process";
//#region node_modules/.nitro/vite/services/ssr/assets/client-DF5WByvJ.js
var RESULT = "lovable-preview-auth:result";
function readBrokerReply(data, requestId) {
	if (typeof data !== "object" || data === null) return null;
	if (!("type" in data) || data.type !== RESULT) return null;
	if (!("requestId" in data) || data.requestId !== requestId) return null;
	return {
		ok: "ok" in data && Boolean(data.ok),
		value: "value" in data && typeof data.value === "string" ? data.value : null
	};
}
/** Undefined when the browser blocks storage, so Supabase keeps the session in memory. */
function safeLocalStorage() {
	try {
		const storage = localStorage;
		storage.getItem("__lovable_storage_probe__");
		return storage;
	} catch {
		return;
	}
}
/**
* On a Lovable preview surface, broker the auth session to the editor over
* postMessage so the project's preview surfaces share one login; else localStorage.
*/
function brokeredPreviewStorage() {
	if (typeof window === "undefined") return void 0;
	const host = location.hostname;
	const projectId = [
		"lovableproject.com",
		"lovableproject-dev.com",
		"lovable.app",
		"gpt-eng.com",
		"gptengineer.run"
	].some((z) => host === z || host.endsWith("." + z)) ? (/* @__PURE__ */ new RegExp("^(?:id-preview(?:-[a-z0-9]+)?|project)--([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:-dev)?(?=\\.|$)", "i")).exec(host)?.[1] ?? (/* @__PURE__ */ new RegExp("^live--([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:-thr_[a-z0-9]+)?(?=\\.|$)", "i")).exec(host)?.[1] ?? (/* @__PURE__ */ new RegExp("^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?=[.-])", "i")).exec(host)?.[1] : void 0;
	const parentWindow = window.parent;
	if (!projectId || !(parentWindow !== null && parentWindow !== window)) return safeLocalStorage();
	const dev = host.endsWith(".lovableproject-dev.com") || host.endsWith(".gpt-eng.com");
	const EDITOR = dev ? /^https:\/\/([a-z0-9-]+\.)*(lovable\.dev|gptengineer\.app)$|^http:\/\/localhost:3000$/ : /^https:\/\/([a-z0-9-]+\.)*(lovable\.dev|gptengineer\.app)$/;
	const ancestor = location.ancestorOrigins?.[0] ?? (document.referrer ? new URL(document.referrer).origin : "");
	const editorOrigins = ancestor && EDITOR.test(ancestor) ? [ancestor] : dev ? ["https://lovable.dev", "http://localhost:3000"] : ["https://lovable.dev"];
	const TIMEOUT = 2e3;
	const newId = () => Math.random().toString(36).slice(2) + Date.now().toString(36);
	const request = (type, key, value) => new Promise((resolve) => {
		const requestId = newId();
		let done = false;
		const finish = (reply) => {
			if (done) return;
			done = true;
			clearTimeout(timer);
			window.removeEventListener("message", onMessage);
			resolve(reply);
		};
		const onMessage = (e) => {
			if (!editorOrigins.includes(e.origin)) return;
			const reply = readBrokerReply(e.data, requestId);
			if (reply) finish(reply);
		};
		window.addEventListener("message", onMessage);
		const timer = setTimeout(() => {
			finish(null);
		}, TIMEOUT);
		const msg = {
			type,
			requestId,
			projectId,
			key
		};
		if (value !== void 0) msg.value = value;
		for (const origin of editorOrigins) window.parent.postMessage(msg, origin);
	});
	let firstGet = true;
	const RETRY_DELAY = 250;
	const readLocal = (key) => {
		try {
			return localStorage.getItem(key);
		} catch {
			return;
		}
	};
	return {
		getItem: async (key) => {
			const local = readLocal(key);
			let res = await request("lovable-preview-auth:get", key, local ?? void 0);
			if (!res && firstGet) {
				await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY));
				res = await request("lovable-preview-auth:get", key, local ?? void 0);
			}
			firstGet = false;
			if (res?.ok && res.value !== null) {
				if (res.value === "") {
					if (local !== void 0 && readLocal(key) === local) try {
						localStorage.removeItem(key);
					} catch {}
					return null;
				}
				if (local === null && readLocal(key) === null) try {
					localStorage.setItem(key, res.value);
				} catch {}
				return res.value;
			}
			return readLocal(key) ?? null;
		},
		setItem: (key, value) => {
			try {
				localStorage.setItem(key, value);
			} catch {}
			return request("lovable-preview-auth:set", key, value).then((res) => {
				if (res?.ok && res.value !== null && readLocal(key) === value) try {
					if (res.value === "") localStorage.removeItem(key);
					else localStorage.setItem(key, res.value);
				} catch {}
			});
		},
		removeItem: (key) => {
			const local = readLocal(key);
			try {
				localStorage.removeItem(key);
			} catch {}
			return request("lovable-preview-auth:remove", key, local ?? void 0).then(() => {});
		}
	};
}
function isNewSupabaseApiKey(value) {
	return value.startsWith("sb_publishable_") || value.startsWith("sb_secret_");
}
function serverSupabaseUrl(publicUrl, supabaseKey) {
	if (typeof window !== "undefined" || typeof processModule === "undefined") return void 0;
	const serverUrl = processModule.env["SUPABASE_URL"]?.replace(/\/+$/, "");
	const serverKey = processModule.env["SUPABASE_PUBLISHABLE_KEY"] || processModule.env["SUPABASE_ANON_KEY"];
	if (!serverUrl || serverUrl === publicUrl || serverKey !== supabaseKey) return void 0;
	return serverUrl;
}
function createSupabaseFetch(supabaseUrl, supabaseKey) {
	const publicUrl = supabaseUrl.replace(/\/+$/, "");
	const serverUrl = serverSupabaseUrl(publicUrl, supabaseKey);
	return (input, init) => {
		const headers = new Headers(typeof Request !== "undefined" && input instanceof Request ? input.headers : void 0);
		if (init?.headers) new Headers(init.headers).forEach((value, key) => headers.set(key, value));
		if (isNewSupabaseApiKey(supabaseKey) && headers.get("Authorization") === `Bearer ${supabaseKey}`) headers.delete("Authorization");
		headers.set("apikey", supabaseKey);
		if (serverUrl) {
			const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
			if (url.startsWith(`${publicUrl}/`)) {
				const target = serverUrl + url.slice(publicUrl.length);
				const request = typeof input === "string" || input instanceof URL ? target : new Request(target, input);
				return fetch(request, {
					...init,
					headers
				});
			}
		}
		return fetch(input, {
			...init,
			headers
		});
	};
}
function createSupabaseClient() {
	const SUPABASE_URL = {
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
	}["VITE_SUPABASE_URL"] || processModule.env["SUPABASE_URL"];
	const SUPABASE_PUBLISHABLE_KEY = {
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
	}["VITE_SUPABASE_PUBLISHABLE_KEY"] || {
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
	}["VITE_SUPABASE_ANON_KEY"] || processModule.env["SUPABASE_PUBLISHABLE_KEY"] || processModule.env["SUPABASE_ANON_KEY"];
	if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) {
		const message = `Missing Supabase environment variable(s): ${[...!SUPABASE_URL ? ["VITE_SUPABASE_URL"] : [], ...!SUPABASE_PUBLISHABLE_KEY ? ["VITE_SUPABASE_ANON_KEY"] : []].join(", ")}. Add them to .env (local) and Cloudflare Pages → Settings → Environment Variables.`;
		console.error(`[Supabase] ${message}`);
		throw new Error(message);
	}
	return createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
		global: { fetch: createSupabaseFetch(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY) },
		auth: {
			storage: brokeredPreviewStorage(),
			persistSession: true,
			autoRefreshToken: true
		}
	});
}
var _supabase;
var supabase = new Proxy({}, { get(_, prop, receiver) {
	if (!_supabase) _supabase = createSupabaseClient();
	return Reflect.get(_supabase, prop, receiver);
} });
//#endregion
export { supabase as t };
