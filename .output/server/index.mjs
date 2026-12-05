globalThis.__nitro_main__ = import.meta.url;
import { n as HTTPError, r as defineLazyEventHandler, t as H3Core } from "./_libs/h3+rou3+srvx.mjs";
import { t as HookableCore } from "./_libs/hookable.mjs";
import { r as FastResponse } from "./_libs/h3-v2+rou3+srvx.mjs";
//#region #nitro-vite-setup
function lazyService(loader) {
	let promise, mod;
	return { fetch(req) {
		if (mod) return mod.fetch(req);
		if (!promise) promise = loader().then((_mod) => mod = _mod.default || _mod);
		return promise.then((mod) => mod.fetch(req));
	} };
}
var services = { ["ssr"]: lazyService(() => import("./_ssr/ssr.mjs")) };
globalThis.__nitro_vite_envs__ = services;
//#endregion
//#region #nitro/virtual/public-assets-data
var public_assets_data_default = {
	"/admin.css": {
		"type": "text/css; charset=utf-8",
		"etag": "\"204d-xQx6Kzjfls3iQ5/grT6ZMqE1dJI\"",
		"mtime": "2026-12-03T18:02:48.289Z",
		"size": 8269,
		"path": "../public/admin.css"
	},
	"/icon-192.png": {
		"type": "image/png",
		"etag": "\"411e-97JwnrvKowRdX0adVtDJqbMPL6Y\"",
		"mtime": "2026-12-03T19:41:46.863Z",
		"size": 16670,
		"path": "../public/icon-192.png"
	},
	"/manifest.webmanifest": {
		"type": "application/manifest+json",
		"etag": "\"1c6-6IDaINpJMF2dATpPSxosMHMpFGo\"",
		"mtime": "2026-12-05T00:58:49.955Z",
		"size": 454,
		"path": "../public/manifest.webmanifest"
	},
	"/registerSW.js": {
		"type": "text/javascript; charset=utf-8",
		"etag": "\"86-uD38uo0sV8qINzJL85XzR0gDOlA\"",
		"mtime": "2026-12-05T00:58:50.015Z",
		"size": 134,
		"path": "../public/registerSW.js"
	},
	"/icon-512.png": {
		"type": "image/png",
		"etag": "\"ebce-XeA+BdvG7BLCuZD4vqNyK7yYoCY\"",
		"mtime": "2026-12-03T19:41:46.946Z",
		"size": 60366,
		"path": "../public/icon-512.png"
	},
	"/robots.txt": {
		"type": "text/plain; charset=utf-8",
		"etag": "\"a0-CKGXSIe7TSsqDTmGm/nY1t/o5d0\"",
		"mtime": "2026-12-01T18:32:05.546Z",
		"size": 160,
		"path": "../public/robots.txt"
	},
	"/sw.js": {
		"type": "text/javascript; charset=utf-8",
		"etag": "\"672-wiXbe8AwfWo7vQdR0hXVABw02XE\"",
		"mtime": "2026-12-01T21:02:10.917Z",
		"size": 1650,
		"path": "../public/sw.js"
	},
	"/theme.css": {
		"type": "text/css; charset=utf-8",
		"etag": "\"15f-oz6WbQG7Cr00/a7s6yvCTFOA66o\"",
		"mtime": "2026-12-01T18:32:05.628Z",
		"size": 351,
		"path": "../public/theme.css"
	},
	"/favicon.ico": {
		"type": "image/vnd.microsoft.icon",
		"etag": "\"4f95-3RXc3p2mhEAs1WBwaIvE0Y0uu0Y\"",
		"mtime": "2026-12-01T18:32:05.472Z",
		"size": 20373,
		"path": "../public/favicon.ico"
	},
	"/assets/esm-2G661HHL.js": {
		"type": "text/javascript; charset=utf-8",
		"etag": "\"6e334-h3TZ1vEiqop95rdNaSCtmxTQ6eY\"",
		"mtime": "2026-12-05T00:58:43.558Z",
		"size": 451380,
		"path": "../public/assets/esm-2G661HHL.js"
	},
	"/app.css": {
		"type": "text/css; charset=utf-8",
		"etag": "\"8057-mzVRzeQ5wamK0DbwYc5NKzVCxh8\"",
		"mtime": "2026-12-01T19:34:41.768Z",
		"size": 32855,
		"path": "../public/app.css"
	},
	"/assets/adminCentre-D6K5IGXX.js": {
		"type": "text/javascript; charset=utf-8",
		"etag": "\"f8da-RgK2T5Qa1tK2zDhrxC9QMZr8V/o\"",
		"mtime": "2026-12-05T00:58:43.012Z",
		"size": 63706,
		"path": "../public/assets/adminCentre-D6K5IGXX.js"
	},
	"/assets/groups-C1apyRs3.js": {
		"type": "text/javascript; charset=utf-8",
		"etag": "\"5da5-YdYHsOCSSSw2jP3rVdhKxaYj2sc\"",
		"mtime": "2026-12-05T00:58:44.658Z",
		"size": 23973,
		"path": "../public/assets/groups-C1apyRs3.js"
	},
	"/assets/html2canvas-ydWbLPCJ.js": {
		"type": "text/javascript; charset=utf-8",
		"etag": "\"30b46-IP/zQEbfXqt4Hk0jNBNNzCpjikQ\"",
		"mtime": "2026-12-05T00:58:44.796Z",
		"size": 199494,
		"path": "../public/assets/html2canvas-ydWbLPCJ.js"
	},
	"/assets/index.es-Bh5fFbl8.js": {
		"type": "text/javascript; charset=utf-8",
		"etag": "\"24f83-HFo9IL3lfNckDRdhILOR3UxEREk\"",
		"mtime": "2026-12-05T00:58:45.512Z",
		"size": 151427,
		"path": "../public/assets/index.es-Bh5fFbl8.js"
	},
	"/assets/jspdf.es.min-DYeq6Esf.js": {
		"type": "text/javascript; charset=utf-8",
		"etag": "\"617e7-tzmqXH8mvQDjtPVXL+fd3TWWnSE\"",
		"mtime": "2026-12-05T00:58:47.927Z",
		"size": 399335,
		"path": "../public/assets/jspdf.es.min-DYeq6Esf.js"
	},
	"/features.css": {
		"type": "text/css; charset=utf-8",
		"etag": "\"64b0-jiD4OJYHhklQ0lsGWMhaCuu8udA\"",
		"mtime": "2026-12-03T18:05:17.241Z",
		"size": 25776,
		"path": "../public/features.css"
	},
	"/assets/EtembeMap-qvkd0SPb.css": {
		"type": "text/css; charset=utf-8",
		"etag": "\"116ab-TE7TOz/rhGdRjRyxVWIvbAdOK7I\"",
		"mtime": "2026-12-05T00:58:49.501Z",
		"size": 71339,
		"path": "../public/assets/EtembeMap-qvkd0SPb.css"
	},
	"/assets/map-Dht8T6Fs.js": {
		"type": "text/javascript; charset=utf-8",
		"etag": "\"e9d-rB6FA4hYcLOZ2ufRgJluz/EBDa8\"",
		"mtime": "2026-12-05T00:58:48.446Z",
		"size": 3741,
		"path": "../public/assets/map-Dht8T6Fs.js"
	},
	"/assets/payments-DsaticWV.js": {
		"type": "text/javascript; charset=utf-8",
		"etag": "\"148c-27GNIGcHzEYM9jcW/FmV7KMu6To\"",
		"mtime": "2026-12-05T00:58:48.501Z",
		"size": 5260,
		"path": "../public/assets/payments-DsaticWV.js"
	},
	"/assets/admin-C_-dqU8E.js": {
		"type": "text/javascript; charset=utf-8",
		"etag": "\"4ee-nUIP9yQHyy9XF7h2iUmoEy/IPVY\"",
		"mtime": "2026-12-05T00:58:42.442Z",
		"size": 1262,
		"path": "../public/assets/admin-C_-dqU8E.js"
	},
	"/assets/purify.es-DSPQAeNy.js": {
		"type": "text/javascript; charset=utf-8",
		"etag": "\"7574-4fYwnsUhbukPA2FyzSk1ApAHr28\"",
		"mtime": "2026-12-05T00:58:48.584Z",
		"size": 30068,
		"path": "../public/assets/purify.es-DSPQAeNy.js"
	},
	"/assets/index-CmxSfYmB.js": {
		"type": "text/javascript; charset=utf-8",
		"etag": "\"8818c-W/CJ6ARLcCQD11VlOkT00RdZahw\"",
		"mtime": "2026-12-05T00:58:40.333Z",
		"size": 557452,
		"path": "../public/assets/index-CmxSfYmB.js"
	},
	"/assets/maplibre-gl-worker-D_KrE9O9.js": {
		"type": "text/javascript; charset=utf-8",
		"etag": "\"877fb-wDMmFebE19ovDFZ/WPSo2Lf+iLs\"",
		"mtime": "2026-12-05T00:58:49.524Z",
		"size": 555003,
		"path": "../public/assets/maplibre-gl-worker-D_KrE9O9.js"
	},
	"/assets/EtembeMap-Cwsowbku.js": {
		"type": "text/javascript; charset=utf-8",
		"etag": "\"10e4e7-FiANNnNLBGuLKpbQuHV2ChpVsUI\"",
		"mtime": "2026-12-05T00:58:42.209Z",
		"size": 1107175,
		"path": "../public/assets/EtembeMap-Cwsowbku.js"
	},
	"/assets/rolldown-runtime-CbXtAM7H.js": {
		"type": "text/javascript; charset=utf-8",
		"etag": "\"24d-+aXgvbJ1Wwcp2A8AXKIBByksYC8\"",
		"mtime": "2026-12-05T00:58:48.864Z",
		"size": 589,
		"path": "../public/assets/rolldown-runtime-CbXtAM7H.js"
	},
	"/assets/react-GitiQ0dt.js": {
		"type": "text/javascript; charset=utf-8",
		"etag": "\"1d6c-xttla+CyHbaEgZ54OZLXoYVp98o\"",
		"mtime": "2026-12-05T00:58:48.684Z",
		"size": 7532,
		"path": "../public/assets/react-GitiQ0dt.js"
	},
	"/assets/ui-BWdH9vh0.js": {
		"type": "text/javascript; charset=utf-8",
		"etag": "\"1669-GfNfiMfFYgtqdF5Z1C26KCNml1c\"",
		"mtime": "2026-12-05T00:58:49.424Z",
		"size": 5737,
		"path": "../public/assets/ui-BWdH9vh0.js"
	},
	"/assets/typeof-B5XbjTb1.js": {
		"type": "text/javascript; charset=utf-8",
		"etag": "\"10f-yPXEOGyFHb1Ws7OoWyWNEEBz4mQ\"",
		"mtime": "2026-12-05T00:58:49.340Z",
		"size": 271,
		"path": "../public/assets/typeof-B5XbjTb1.js"
	},
	"/assets/street-CWjxwBUB.js": {
		"type": "text/javascript; charset=utf-8",
		"etag": "\"3745b-UPc8wyYjORmy2pErj4l02nYk4OA\"",
		"mtime": "2026-12-05T00:58:49.061Z",
		"size": 226395,
		"path": "../public/assets/street-CWjxwBUB.js"
	},
	"/assets/routes-CLD-yNa5.js": {
		"type": "text/javascript; charset=utf-8",
		"etag": "\"6184-rxNM2Yc5Z0IqbPGSXxTN7Ly0LeE\"",
		"mtime": "2026-12-05T00:58:48.940Z",
		"size": 24964,
		"path": "../public/assets/routes-CLD-yNa5.js"
	}
};
//#endregion
//#region #nitro/virtual/public-assets
var publicAssetBases = {};
function isPublicAssetURL(id = "") {
	if (public_assets_data_default[id]) return true;
	for (const base in publicAssetBases) if (id.startsWith(base)) return true;
	return false;
}
//#endregion
//#region node_modules/nitro/dist/runtime/internal/route-rules.mjs
var headers = ((m) => function headersRouteRule(event) {
	for (const [key, value] of Object.entries(m.options || {})) event.res.headers.set(key, value);
});
//#endregion
//#region #nitro/virtual/routing
var findRouteRules = /* @__PURE__ */ (() => {
	const $0 = [{
		name: "headers",
		route: "/assets/**",
		handler: headers,
		options: { "cache-control": "public, max-age=31536000, immutable" }
	}];
	return (m, p) => {
		let r = [];
		if (p.charCodeAt(p.length - 1) === 47) p = p.slice(0, -1) || "/";
		let s = p.split("/");
		if (s.length > 1) {
			if (s[1] === "assets") r.unshift({
				data: $0,
				params: { "_": s.slice(2).join("/") }
			});
		}
		return r;
	};
})();
var _lazy_G7uyGC = defineLazyEventHandler(() => import("./_chunks/ssr-renderer.mjs"));
var findRoute = /* @__PURE__ */ (() => {
	const data = {
		route: "/**",
		handler: _lazy_G7uyGC
	};
	return ((_m, p) => {
		return {
			data,
			params: { "_": p.slice(1) }
		};
	});
})();
[].filter(Boolean);
//#endregion
//#region node_modules/nitro/dist/runtime/internal/error/prod.mjs
var errorHandler = (error, event) => {
	const res = defaultHandler(error, event);
	return new FastResponse(typeof res.body === "string" ? res.body : JSON.stringify(res.body, null, 2), res);
};
function defaultHandler(error, event) {
	const unhandled = error.unhandled ?? !HTTPError.isError(error);
	const { status = 500, statusText = "" } = unhandled ? {} : error;
	if (status === 404) {
		const url = event.url || new URL(event.req.url);
		const baseURL = "/";
		if (/^\/[^/]/.test(baseURL) && !url.pathname.startsWith(baseURL)) return {
			status: 302,
			headers: new Headers({ location: `${baseURL}${url.pathname.slice(1)}${url.search}` })
		};
	}
	const headers = new Headers(unhandled ? {} : error.headers);
	headers.set("content-type", "application/json; charset=utf-8");
	return {
		status,
		statusText,
		headers,
		body: {
			error: true,
			...unhandled ? {
				status,
				unhandled: true
			} : typeof error.toJSON === "function" ? error.toJSON() : {
				status,
				statusText,
				message: error.message
			}
		}
	};
}
//#endregion
//#region #nitro/virtual/error-handler
var errorHandlers = [errorHandler];
async function error_handler_default(error, event) {
	for (const handler of errorHandlers) try {
		const response = await handler(error, event, { defaultHandler });
		if (response) return response;
	} catch (error) {
		console.error(error);
	}
}
//#endregion
//#region #nitro/virtual/app
function createNitroApp() {
	const captureError = (error, errorCtx) => {
		if (errorCtx?.event) {
			const errors = errorCtx.event.req.context?.nitro?.errors;
			if (errors) errors.push({
				error,
				context: errorCtx
			});
		}
	};
	const h3App = createH3App({ onError(error, event) {
		return error_handler_default(error, event);
	} });
	let appHandler = (req) => {
		req.context ||= {};
		req.context.nitro = req.context.nitro || { errors: [] };
		return h3App.fetch(req);
	};
	return {
		fetch: appHandler,
		h3: h3App,
		hooks: void 0,
		captureError
	};
}
function createH3App(config) {
	const h3App = new H3Core(config);
	h3App["~findRoute"] = (event) => findRoute(event.req.method, event.url.pathname);
	h3App["~getMiddleware"] = (event, route) => {
		const pathname = event.url.pathname;
		const method = event.req.method;
		const middleware = [];
		const routeRules = getRouteRules(method, pathname);
		event.context.routeRules = routeRules?.routeRules;
		if (routeRules?.routeRuleMiddleware.length) middleware.push(...routeRules.routeRuleMiddleware);
		if (route?.data?.middleware?.length) middleware.push(...route.data.middleware);
		return middleware;
	};
	return h3App;
}
//#endregion
//#region node_modules/nitro/dist/runtime/internal/app.mjs
var APP_ID = "default";
function useNitroApp() {
	let instance = useNitroApp._instance;
	if (instance) return instance;
	instance = useNitroApp._instance = createNitroApp();
	globalThis.__nitro__ = globalThis.__nitro__ || {};
	globalThis.__nitro__[APP_ID] = instance;
	return instance;
}
function useNitroHooks() {
	const nitroApp = useNitroApp();
	const hooks = nitroApp.hooks;
	if (hooks) return hooks;
	return nitroApp.hooks = new HookableCore();
}
function getRouteRules(method, pathname) {
	const m = findRouteRules(method, pathname);
	if (!m?.length) return { routeRuleMiddleware: [] };
	const routeRules = {};
	for (const layer of m) for (const rule of layer.data) {
		const currentRule = routeRules[rule.name];
		if (currentRule) {
			if (rule.options === false) {
				delete routeRules[rule.name];
				continue;
			}
			if (typeof currentRule.options === "object" && typeof rule.options === "object") currentRule.options = {
				...currentRule.options,
				...rule.options
			};
			else currentRule.options = rule.options;
			currentRule.route = rule.route;
			currentRule.params = {
				...currentRule.params,
				...layer.params
			};
		} else if (rule.options !== false) routeRules[rule.name] = {
			...rule,
			params: layer.params
		};
	}
	const middleware = [];
	const orderedRules = Object.values(routeRules).sort((a, b) => (a.handler?.order || 0) - (b.handler?.order || 0));
	for (const rule of orderedRules) {
		if (rule.options === false || !rule.handler) continue;
		middleware.push(rule.handler(rule));
	}
	return {
		routeRules,
		routeRuleMiddleware: middleware
	};
}
//#endregion
//#region node_modules/nitro/dist/presets/cloudflare/runtime/_module-handler.mjs
function createHandler(hooks) {
	const nitroApp = useNitroApp();
	const nitroHooks = useNitroHooks();
	return {
		async fetch(request, env, context) {
			globalThis.__env__ = env;
			augmentReq(request, {
				env,
				context
			});
			const ctxExt = {};
			const url = new URL(request.url);
			if (hooks.fetch) {
				const res = await hooks.fetch(request, env, context, url, ctxExt);
				if (res) return res;
			}
			return await nitroApp.fetch(request);
		},
		scheduled(controller, env, context) {
			globalThis.__env__ = env;
			context.waitUntil(nitroHooks.callHook("cloudflare:scheduled", {
				controller,
				env,
				context
			}) || Promise.resolve());
		},
		email(message, env, context) {
			globalThis.__env__ = env;
			context.waitUntil(nitroHooks.callHook("cloudflare:email", {
				message,
				event: message,
				env,
				context
			}) || Promise.resolve());
		},
		queue(batch, env, context) {
			globalThis.__env__ = env;
			context.waitUntil(nitroHooks.callHook("cloudflare:queue", {
				batch,
				event: batch,
				env,
				context
			}) || Promise.resolve());
		},
		tail(traces, env, context) {
			globalThis.__env__ = env;
			context.waitUntil(nitroHooks.callHook("cloudflare:tail", {
				traces,
				env,
				context
			}) || Promise.resolve());
		},
		trace(traces, env, context) {
			globalThis.__env__ = env;
			context.waitUntil(nitroHooks.callHook("cloudflare:trace", {
				traces,
				env,
				context
			}) || Promise.resolve());
		}
	};
}
function augmentReq(cfReq, ctx) {
	const req = cfReq;
	req.ip = cfReq.headers.get("cf-connecting-ip") || void 0;
	req.runtime ??= { name: "cloudflare" };
	req.runtime.cloudflare = {
		...req.runtime.cloudflare,
		...ctx
	};
	req.waitUntil = ctx.context?.waitUntil.bind(ctx.context);
}
//#endregion
//#region node_modules/nitro/dist/presets/cloudflare/runtime/cloudflare-module.mjs
var cloudflare_module_default = createHandler({ fetch(cfRequest, env, context, url) {
	if (env.ASSETS && isPublicAssetURL(url.pathname)) return env.ASSETS.fetch(cfRequest);
} });
//#endregion
export { cloudflare_module_default as default };
