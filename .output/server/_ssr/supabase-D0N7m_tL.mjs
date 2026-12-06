import { t as createClient } from "../_libs/supabase__supabase-js.mjs";
//#region node_modules/.nitro/vite/services/ssr/assets/supabase-D0N7m_tL.js
function isNewSupabaseApiKey(value) {
	return value.startsWith("sb_publishable_") || value.startsWith("sb_secret_");
}
function serverSupabaseUrl(publicUrl, supabaseKey) {
	if (typeof window !== "undefined" || typeof process === "undefined") return void 0;
	const serverUrl = process.env["SUPABASE_URL"]?.replace(/\/+$/, "");
	const serverKey = process.env["SUPABASE_PUBLISHABLE_KEY"] || process.env["SUPABASE_ANON_KEY"];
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
	}["VITE_SUPABASE_URL"] || process.env["SUPABASE_URL"];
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
	}["VITE_SUPABASE_ANON_KEY"] || process.env["SUPABASE_PUBLISHABLE_KEY"] || process.env["SUPABASE_ANON_KEY"];
	if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) {
		const message = `Missing Supabase environment variable(s): ${[...!SUPABASE_URL ? ["VITE_SUPABASE_URL"] : [], ...!SUPABASE_PUBLISHABLE_KEY ? ["VITE_SUPABASE_ANON_KEY"] : []].join(", ")}. Add them to .env (local) and Cloudflare Pages → Settings → Environment Variables.`;
		console.error(`[Supabase] ${message}`);
		throw new Error(message);
	}
	return createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
		global: { fetch: createSupabaseFetch(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY) },
		auth: {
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
/**
* Typed client for the tables added in 0004_complete_my_street.sql.
* `src/integrations/supabase/types.ts` is generated, so the new
* tables are addressed through this untyped handle until it is regenerated.
* Row-level security still decides what any query may return.
*/
var db = supabase;
//#endregion
export { supabase as n, db as t };
