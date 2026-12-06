globalThis.__nitro_main__ = import.meta.url;
import { i as serve, r as NodeResponse } from "./_libs/h3-v2+rou3+srvx.mjs";
import { a as toEventHandler, i as defineLazyEventHandler, n as HTTPError, r as defineHandler, t as H3Core } from "./_libs/h3+rou3+srvx.mjs";
import { i as withoutTrailingSlash, n as joinURL, r as withLeadingSlash, t as decodePath } from "./_libs/ufo.mjs";
import { promises } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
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
//#region node_modules/nitro/dist/runtime/internal/route-rules.mjs
var headers = ((m) => function headersRouteRule(event) {
	for (const [key, value] of Object.entries(m.options || {})) event.res.headers.set(key, value);
});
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
	"/features.css": {
		"type": "text/css; charset=utf-8",
		"etag": "\"64b0-jiD4OJYHhklQ0lsGWMhaCuu8udA\"",
		"mtime": "2026-12-03T18:05:17.241Z",
		"size": 25776,
		"path": "../public/features.css"
	},
	"/icon-512.png": {
		"type": "image/png",
		"etag": "\"f2c-qxbZ1N5G50FUMpLjnROLGPY53XY\"",
		"mtime": "2026-12-05T14:30:02.835Z",
		"size": 3884,
		"path": "../public/icon-512.png"
	},
	"/icon-192.png": {
		"type": "image/png",
		"etag": "\"4c0-0TSdEJvLIQ5Cn4cz9RmKA0Xj+EA\"",
		"mtime": "2026-12-05T14:30:02.719Z",
		"size": 1216,
		"path": "../public/icon-192.png"
	},
	"/robots.txt": {
		"type": "text/plain; charset=utf-8",
		"etag": "\"a0-CKGXSIe7TSsqDTmGm/nY1t/o5d0\"",
		"mtime": "2026-12-01T18:32:05.546Z",
		"size": 160,
		"path": "../public/robots.txt"
	},
	"/registerSW.js": {
		"type": "text/javascript; charset=utf-8",
		"etag": "\"86-uD38uo0sV8qINzJL85XzR0gDOlA\"",
		"mtime": "2026-12-06T01:00:57.809Z",
		"size": 134,
		"path": "../public/registerSW.js"
	},
	"/theme.css": {
		"type": "text/css; charset=utf-8",
		"etag": "\"15f-oz6WbQG7Cr00/a7s6yvCTFOA66o\"",
		"mtime": "2026-12-01T18:32:05.628Z",
		"size": 351,
		"path": "../public/theme.css"
	},
	"/manifest.webmanifest": {
		"type": "application/manifest+json",
		"etag": "\"1c6-6IDaINpJMF2dATpPSxosMHMpFGo\"",
		"mtime": "2026-12-06T01:00:57.585Z",
		"size": 454,
		"path": "../public/manifest.webmanifest"
	},
	"/sw.js": {
		"type": "text/javascript; charset=utf-8",
		"etag": "\"672-wiXbe8AwfWo7vQdR0hXVABw02XE\"",
		"mtime": "2026-12-01T21:02:10.917Z",
		"size": 1650,
		"path": "../public/sw.js"
	},
	"/favicon.ico": {
		"type": "image/vnd.microsoft.icon",
		"etag": "\"1108-V6jGZxct9cUOj0x2niYcmd4Pwto\"",
		"mtime": "2026-12-05T14:30:02.576Z",
		"size": 4360,
		"path": "../public/favicon.ico"
	},
	"/assets/adminCentre-BW_3vF8e.js": {
		"type": "text/javascript; charset=utf-8",
		"etag": "\"f8ce-cz1SyrJXSbhV1x2QFNAWBZyhzPQ\"",
		"mtime": "2026-12-06T01:00:48.276Z",
		"size": 63694,
		"path": "../public/assets/adminCentre-BW_3vF8e.js"
	},
	"/app.css": {
		"type": "text/css; charset=utf-8",
		"etag": "\"8175-bizDONU5u/2hV8SUoxCGBCCti+Y\"",
		"mtime": "2026-12-06T00:27:39.289Z",
		"size": 33141,
		"path": "../public/app.css"
	},
	"/assets/admin-BkEpUJOi.js": {
		"type": "text/javascript; charset=utf-8",
		"etag": "\"4a3-4NpgX80Ll9sF1Iwlx6Q+5QxWsR4\"",
		"mtime": "2026-12-06T01:00:48.161Z",
		"size": 1187,
		"path": "../public/assets/admin-BkEpUJOi.js"
	},
	"/assets/auth-Js37fgLN.js": {
		"type": "text/javascript; charset=utf-8",
		"etag": "\"f27-0eYAZ1z+4A7rqt9XikXMDIwof3U\"",
		"mtime": "2026-12-06T01:00:49.474Z",
		"size": 3879,
		"path": "../public/assets/auth-Js37fgLN.js"
	},
	"/assets/EtembeMap-qvkd0SPb.css": {
		"type": "text/css; charset=utf-8",
		"etag": "\"116ab-TE7TOz/rhGdRjRyxVWIvbAdOK7I\"",
		"mtime": "2026-12-06T01:00:57.101Z",
		"size": 71339,
		"path": "../public/assets/EtembeMap-qvkd0SPb.css"
	},
	"/assets/esm-2G661HHL.js": {
		"type": "text/javascript; charset=utf-8",
		"etag": "\"6e334-h3TZ1vEiqop95rdNaSCtmxTQ6eY\"",
		"mtime": "2026-12-06T01:00:49.624Z",
		"size": 451380,
		"path": "../public/assets/esm-2G661HHL.js"
	},
	"/assets/groups-BI_WvhWE.js": {
		"type": "text/javascript; charset=utf-8",
		"etag": "\"5da3-ipJYOEwGi7QQZf10mM+Ze1KOsRE\"",
		"mtime": "2026-12-06T01:00:52.446Z",
		"size": 23971,
		"path": "../public/assets/groups-BI_WvhWE.js"
	},
	"/assets/index-DtfvT1f6.js": {
		"type": "text/javascript; charset=utf-8",
		"etag": "\"51317-IqlPpeQ+f1kDvkWK0UhnPjmgops\"",
		"mtime": "2026-12-06T01:00:45.217Z",
		"size": 332567,
		"path": "../public/assets/index-DtfvT1f6.js"
	},
	"/assets/index.es-Bh5fFbl8.js": {
		"type": "text/javascript; charset=utf-8",
		"etag": "\"24f83-HFo9IL3lfNckDRdhILOR3UxEREk\"",
		"mtime": "2026-12-06T01:00:54.227Z",
		"size": 151427,
		"path": "../public/assets/index.es-Bh5fFbl8.js"
	},
	"/assets/map-Dht8T6Fs.js": {
		"type": "text/javascript; charset=utf-8",
		"etag": "\"e9d-rB6FA4hYcLOZ2ufRgJluz/EBDa8\"",
		"mtime": "2026-12-06T01:00:55.478Z",
		"size": 3741,
		"path": "../public/assets/map-Dht8T6Fs.js"
	},
	"/assets/html2canvas-ydWbLPCJ.js": {
		"type": "text/javascript; charset=utf-8",
		"etag": "\"30b46-IP/zQEbfXqt4Hk0jNBNNzCpjikQ\"",
		"mtime": "2026-12-06T01:00:53.001Z",
		"size": 199494,
		"path": "../public/assets/html2canvas-ydWbLPCJ.js"
	},
	"/assets/jspdf.es.min-rUICc3wP.js": {
		"type": "text/javascript; charset=utf-8",
		"etag": "\"617e7-fcw2hkDNkXSJHNXwhItmsZJ/Oec\"",
		"mtime": "2026-12-06T01:00:55.079Z",
		"size": 399335,
		"path": "../public/assets/jspdf.es.min-rUICc3wP.js"
	},
	"/assets/maplibre-gl-worker-D_KrE9O9.js": {
		"type": "text/javascript; charset=utf-8",
		"etag": "\"877fb-wDMmFebE19ovDFZ/WPSo2Lf+iLs\"",
		"mtime": "2026-12-06T01:00:57.109Z",
		"size": 555003,
		"path": "../public/assets/maplibre-gl-worker-D_KrE9O9.js"
	},
	"/assets/EtembeMap-TBwvb5hD.js": {
		"type": "text/javascript; charset=utf-8",
		"etag": "\"10eeac-LsvP/r8ftCVxF60s8LtwRbdHcgw\"",
		"mtime": "2026-12-06T01:00:48.017Z",
		"size": 1109676,
		"path": "../public/assets/EtembeMap-TBwvb5hD.js"
	},
	"/assets/callback-CSouHb2x.js": {
		"type": "text/javascript; charset=utf-8",
		"etag": "\"3a1-x4pyJ+VvQy6EDa3NK5xjGzQznyM\"",
		"mtime": "2026-12-06T01:00:49.563Z",
		"size": 929,
		"path": "../public/assets/callback-CSouHb2x.js"
	},
	"/assets/rolldown-runtime-CbXtAM7H.js": {
		"type": "text/javascript; charset=utf-8",
		"etag": "\"24d-+aXgvbJ1Wwcp2A8AXKIBByksYC8\"",
		"mtime": "2026-12-06T01:00:55.833Z",
		"size": 589,
		"path": "../public/assets/rolldown-runtime-CbXtAM7H.js"
	},
	"/assets/routes-Bs_F1iiY.js": {
		"type": "text/javascript; charset=utf-8",
		"etag": "\"6426-U3h15QDV3Xhn+joO5KTXv5oJQuw\"",
		"mtime": "2026-12-06T01:00:55.877Z",
		"size": 25638,
		"path": "../public/assets/routes-Bs_F1iiY.js"
	},
	"/assets/street-CISizMaj.js": {
		"type": "text/javascript; charset=utf-8",
		"etag": "\"36ae0-VhhwFscQ/QS5nBHduwhzPdGQpH0\"",
		"mtime": "2026-12-06T01:00:56.234Z",
		"size": 223968,
		"path": "../public/assets/street-CISizMaj.js"
	},
	"/assets/supabase-C516I8Jm.js": {
		"type": "text/javascript; charset=utf-8",
		"etag": "\"35fc7-Mlqb6MfiLarlRNpgpqZUH/QVR2s\"",
		"mtime": "2026-12-06T01:00:56.728Z",
		"size": 221127,
		"path": "../public/assets/supabase-C516I8Jm.js"
	},
	"/assets/typeof-B5XbjTb1.js": {
		"type": "text/javascript; charset=utf-8",
		"etag": "\"10f-yPXEOGyFHb1Ws7OoWyWNEEBz4mQ\"",
		"mtime": "2026-12-06T01:00:56.941Z",
		"size": 271,
		"path": "../public/assets/typeof-B5XbjTb1.js"
	},
	"/assets/ui-DedY_q9Z.js": {
		"type": "text/javascript; charset=utf-8",
		"etag": "\"1b0b-IyvZBx7ObSlgm2a7AEhXthRzX80\"",
		"mtime": "2026-12-06T01:00:57.019Z",
		"size": 6923,
		"path": "../public/assets/ui-DedY_q9Z.js"
	},
	"/assets/react-GitiQ0dt.js": {
		"type": "text/javascript; charset=utf-8",
		"etag": "\"1d6c-xttla+CyHbaEgZ54OZLXoYVp98o\"",
		"mtime": "2026-12-06T01:00:55.807Z",
		"size": 7532,
		"path": "../public/assets/react-GitiQ0dt.js"
	},
	"/assets/purify.es-DSPQAeNy.js": {
		"type": "text/javascript; charset=utf-8",
		"etag": "\"7574-4fYwnsUhbukPA2FyzSk1ApAHr28\"",
		"mtime": "2026-12-06T01:00:55.646Z",
		"size": 30068,
		"path": "../public/assets/purify.es-DSPQAeNy.js"
	},
	"/assets/payments-Dwc1rP5q.js": {
		"type": "text/javascript; charset=utf-8",
		"etag": "\"148a-BxvPWBistAZYxHazm8aZJmKgF5M\"",
		"mtime": "2026-12-06T01:00:55.569Z",
		"size": 5258,
		"path": "../public/assets/payments-Dwc1rP5q.js"
	}
};
//#endregion
//#region #nitro/virtual/public-assets-node
function readAsset(id) {
	const serverDir = dirname(fileURLToPath(globalThis.__nitro_main__));
	return promises.readFile(resolve(serverDir, public_assets_data_default[id].path));
}
//#endregion
//#region #nitro/virtual/public-assets
var publicAssetBases = {};
function isPublicAssetURL(id = "") {
	if (public_assets_data_default[id]) return true;
	for (const base in publicAssetBases) if (id.startsWith(base)) return true;
	return false;
}
function getAsset(id) {
	return public_assets_data_default[id];
}
//#endregion
//#region node_modules/nitro/dist/runtime/internal/static.mjs
var METHODS = /* @__PURE__ */ new Set(["HEAD", "GET"]);
var EncodingMap = {
	gzip: ".gz",
	br: ".br",
	zstd: ".zst"
};
var static_default = defineHandler((event) => {
	if (event.req.method && !METHODS.has(event.req.method)) return;
	let id = decodePath(withLeadingSlash(withoutTrailingSlash(event.url.pathname)));
	let asset;
	const encodings = [...(event.req.headers.get("accept-encoding") || "").split(",").map((e) => EncodingMap[e.trim()]).filter(Boolean).sort(), ""];
	for (const encoding of encodings) for (const _id of [id + encoding, joinURL(id, "index.html" + encoding)]) {
		const _asset = getAsset(_id);
		if (_asset) {
			asset = _asset;
			id = _id;
			break;
		}
	}
	if (!asset) {
		if (isPublicAssetURL(id)) {
			event.res.headers.delete("Cache-Control");
			throw new HTTPError({ status: 404 });
		}
		return;
	}
	if (encodings.length > 1) event.res.headers.append("Vary", "Accept-Encoding");
	if (event.req.headers.get("if-none-match") === asset.etag) {
		event.res.status = 304;
		event.res.statusText = "Not Modified";
		return "";
	}
	const ifModifiedSinceH = event.req.headers.get("if-modified-since");
	const mtimeDate = new Date(asset.mtime);
	if (ifModifiedSinceH && asset.mtime && new Date(ifModifiedSinceH) >= mtimeDate) {
		event.res.status = 304;
		event.res.statusText = "Not Modified";
		return "";
	}
	if (asset.type) event.res.headers.set("Content-Type", asset.type);
	if (asset.etag && !event.res.headers.has("ETag")) event.res.headers.set("ETag", asset.etag);
	if (asset.mtime && !event.res.headers.has("Last-Modified")) event.res.headers.set("Last-Modified", mtimeDate.toUTCString());
	if (asset.encoding && !event.res.headers.has("Content-Encoding")) event.res.headers.set("Content-Encoding", asset.encoding);
	if (asset.size > 0 && !event.res.headers.has("Content-Length")) event.res.headers.set("Content-Length", asset.size.toString());
	return readAsset(id);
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
var globalMiddleware = [toEventHandler(static_default)].filter(Boolean);
//#endregion
//#region node_modules/nitro/dist/runtime/internal/error/prod.mjs
var errorHandler = (error, event) => {
	const res = defaultHandler(error, event);
	return new NodeResponse(typeof res.body === "string" ? res.body : JSON.stringify(res.body, null, 2), res);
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
	h3App["~middleware"].push(...globalMiddleware);
	h3App["~getMiddleware"] = (event, route) => {
		const pathname = event.url.pathname;
		const method = event.req.method;
		const middleware = [];
		const routeRules = getRouteRules(method, pathname);
		event.context.routeRules = routeRules?.routeRules;
		if (routeRules?.routeRuleMiddleware.length) middleware.push(...routeRules.routeRuleMiddleware);
		middleware.push(...h3App["~middleware"]);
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
//#region node_modules/nitro/dist/runtime/internal/error/hooks.mjs
function _captureError(error, type) {
	console.error(`[${type}]`, error);
	useNitroApp().captureError?.(error, { tags: [type] });
}
function trapUnhandledErrors() {
	process.on("unhandledRejection", (error) => _captureError(error, "unhandledRejection"));
	process.on("uncaughtException", (error) => _captureError(error, "uncaughtException"));
}
//#endregion
//#region #nitro/virtual/tracing
var tracingSrvxPlugins = [];
//#endregion
//#region node_modules/nitro/dist/presets/node/runtime/node-server.mjs
var _parsedPort = Number.parseInt(process.env.NITRO_PORT ?? process.env.PORT ?? "");
var port = Number.isNaN(_parsedPort) ? 3e3 : _parsedPort;
var host = process.env.NITRO_HOST || process.env.HOST;
var cert = process.env.NITRO_SSL_CERT;
var key = process.env.NITRO_SSL_KEY;
var nitroApp = useNitroApp();
serve({
	port,
	hostname: host,
	tls: cert && key ? {
		cert,
		key
	} : void 0,
	fetch: nitroApp.fetch,
	plugins: [...tracingSrvxPlugins]
});
trapUnhandledErrors();
var node_server_default = {};
//#endregion
export { node_server_default as default };
