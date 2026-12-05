import { i as __toESM } from "../_runtime.mjs";
import { n as require_jsx_runtime, r as require_react } from "../_libs/react+tanstack__react-query.mjs";
//#region node_modules/.nitro/vite/services/ssr/assets/admin-D20Qy3CI.js
var import_react = /* @__PURE__ */ __toESM(require_react());
var import_jsx_runtime = require_jsx_runtime();
/**
* /admin — the protected Super Admin Control Centre.
*
* Not part of the public navigation, and not protected by this file: the page
* is a renderer. src/mesh/adminCentre.ts calls admin_me and every database
* function re-checks the caller's role, so a visitor without a role sees the
* gate and ordinary users cannot reach any administrative function.
*/
function AdminRoute() {
	const root = (0, import_react.useRef)(null);
	const groupRoot = (0, import_react.useRef)(null);
	(0, import_react.useEffect)(() => {
		const element = root.current;
		if (!element) return;
		let cancelled = false;
		import("./adminCentre-CSdtb0lX.mjs").then((module) => {
			if (!cancelled) module.mountAdminCentre(element);
		});
		return () => {
			cancelled = true;
		};
	}, []);
	(0, import_react.useEffect)(() => {
		const element = groupRoot.current;
		if (!element) return;
		let cancelled = false;
		import("./groups-CoSDQ8ve.mjs").then((module) => {
			if (!cancelled) module.mountGroupRequests(element);
		});
		return () => {
			cancelled = true;
		};
	}, []);
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
		/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
			id: "groupRequestsRoot",
			ref: groupRoot
		}),
		/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
			id: "adminRoot",
			ref: root
		}),
		/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
			className: "modal-backdrop hidden",
			id: "modalBackdrop",
			children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
				className: "modal-card",
				id: "modalCard",
				role: "dialog",
				"aria-modal": "true"
			})
		}),
		/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
			className: "toast",
			id: "toast",
			role: "status"
		})
	] });
}
//#endregion
export { AdminRoute as component };
