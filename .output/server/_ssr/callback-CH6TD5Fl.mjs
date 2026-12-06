import { o as __toESM } from "../_runtime.mjs";
import { n as supabase } from "./supabase-D0N7m_tL.mjs";
import { n as require_jsx_runtime, r as require_react } from "../_libs/react+tanstack__react-query.mjs";
import { t as ensureProfileForOAuthUser } from "./auth-C43IQyin.mjs";
//#region node_modules/.nitro/vite/services/ssr/assets/callback-CH6TD5Fl.js
var import_react = /* @__PURE__ */ __toESM(require_react());
var import_jsx_runtime = require_jsx_runtime();
function AuthCallback() {
	const [status, setStatus] = (0, import_react.useState)("Completing sign-in…");
	(0, import_react.useEffect)(() => {
		let cancelled = false;
		const finish = async () => {
			try {
				const { data } = await supabase.auth.getSession();
				if (data.session?.user) {
					await ensureProfileForOAuthUser();
					if (!cancelled) window.location.replace("/");
					return;
				}
				const { data: sub } = supabase.auth.onAuthStateChange(async (_event, session) => {
					if (session?.user) {
						await ensureProfileForOAuthUser();
						sub.subscription.unsubscribe();
						if (!cancelled) window.location.replace("/");
					}
				});
				setTimeout(() => {
					if (!cancelled) setStatus("Sign-in did not complete. You can close this tab.");
				}, 8e3);
			} catch {
				if (!cancelled) setStatus("Sign-in failed. Please try again.");
			}
		};
		finish();
		return () => {
			cancelled = true;
		};
	}, []);
	return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
		className: "flex min-h-screen items-center justify-center bg-background px-4",
		children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
			className: "text-sm text-muted-foreground",
			children: status
		})
	});
}
//#endregion
export { AuthCallback as component };
