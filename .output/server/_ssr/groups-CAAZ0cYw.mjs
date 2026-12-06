import { n as supabase, t as db } from "./supabase-D0N7m_tL.mjs";
import { _ as toast, c as fmt, r as busy, s as esc, t as $, u as mediaUrls, y as uploadToCloudinary } from "./ui-BxtIgrSU.mjs";
//#region node_modules/.nitro/vite/services/ssr/assets/groups-CAAZ0cYw.js
/**
* Groups: the Nigeria-wide place layer.
*
* A group is one place — a street, an LGA or a whole state — created by any
* signed-in user and hidden until a group admin approves it. All the rules
* that matter are enforced in Postgres (supabase/schema.sql): real state/LGA
* names only, exactly one group per place, admin-only status changes. This
* module is the typed browser side of those tables.
*
* Rows live in the untyped `db` handle because the generated Supabase types
* were produced before these tables existed; RLS still governs every call.
*/
var GROUP_COLUMNS = "id,name,type,state_name,lga_name,street_name,description,cover_url,created_by,status,members_count,community_id,created_at";
/** Shown in the UI and kept in step with public.group_admins in schema.sql. */
var ADMIN_EMAIL = ({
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
}["VITE_ADMIN_EMAIL"] ?? "").trim().toLowerCase();
var TYPE_LABELS = {
	street: "Street",
	lga: "LGA",
	state: "State",
	football: "Football"
};
function placeLabel(group) {
	if (group.type === "state") return group.state_name;
	if (group.type === "football") return group.state_name || "Nigeria";
	return group.lga_name ? `${group.lga_name}, ${group.state_name}` : group.state_name;
}
var escapeLike = (value) => value.replace(/[\\%_]/g, " ").trim();
function errorMessage(error, fallback) {
	if (!error) return fallback;
	const text = (error.message ?? "").toLowerCase();
	if (error.code === "23505" || text.includes("groups_one_per_place") || text.includes("duplicate key")) return "This group already exists. Follow it instead.";
	if (error.code === "42501" || text.includes("row-level security") || text.includes("permission denied")) return "You are not allowed to do that.";
	if (text.includes("choose a state")) return "Choose a state from the official list.";
	if (text.includes("choose an lga")) return "Choose an LGA from the official list.";
	if (text.includes("street name")) return "Enter the street name.";
	if (text.includes("approved group")) return "That group is not approved yet.";
	return error.message || fallback;
}
async function listStates() {
	const { data, error } = await db.from("states").select("id,name").order("name");
	if (error) throw new Error("Could not load the states. Check your connection.");
	return data ?? [];
}
async function listLgas(stateName) {
	if (!stateName) return [];
	const { data, error } = await db.from("lgas").select("id,name,state_name").eq("state_name", stateName).order("name");
	if (error) throw new Error("Could not load the LGAs for that state.");
	return data ?? [];
}
/** The one-per-place lookup. Rejected groups are ignored on purpose. */
async function findGroup(input) {
	let query = db.from("groups").select(GROUP_COLUMNS).eq("type", input.type).eq("state_name", input.state_name).in("status", ["pending", "approved"]);
	query = query.eq("lga_name", input.type === "state" ? "" : input.lga_name ?? "");
	const street = (input.street_name ?? "").trim().replace(/\s+/g, " ");
	if (input.type === "street") query = query.ilike("street_name", street);
	else query = query.eq("street_name", "");
	const { data, error } = await query.limit(1).maybeSingle();
	if (error) return null;
	return data ?? null;
}
/**
* Create a pending group. Returns the existing group instead of inserting a
* duplicate, so the UI can offer "Follow it instead" without guessing.
*/
async function createGroup(input) {
	const existing = await findGroup(input);
	if (existing) return {
		group: null,
		existing,
		error: null
	};
	const { data, error } = await db.from("groups").insert({
		type: input.type,
		state_name: input.state_name,
		lga_name: input.type === "state" ? "" : input.lga_name,
		street_name: input.type === "street" ? input.street_name.trim().replace(/\s+/g, " ") : "",
		description: input.description.trim().slice(0, 500),
		cover_url: input.cover_url,
		created_by: input.created_by,
		status: "pending"
	}).select(GROUP_COLUMNS).maybeSingle();
	if (error) {
		if (error.code === "23505") return {
			group: null,
			existing: await findGroup(input),
			error: null
		};
		return {
			group: null,
			existing: null,
			error: errorMessage(error, "Could not create this group.")
		};
	}
	return {
		group: data,
		existing: null,
		error: null
	};
}
async function listGroups(filters = {}) {
	let query = db.from("groups").select(GROUP_COLUMNS).eq("status", "approved");
	if (filters.type && filters.type !== "all") query = query.eq("type", filters.type);
	if (filters.state) query = query.eq("state_name", filters.state);
	const term = escapeLike(filters.search ?? "").slice(0, 60);
	if (term) query = query.ilike("name", `%${term}%`);
	const { data, error } = await query.order("members_count", { ascending: false }).order("created_at", { ascending: false }).limit(60);
	if (error) throw new Error("Could not load groups. Check your connection.");
	return data ?? [];
}
async function listFollowedGroups() {
	const { data: follows, error } = await db.from("group_follows").select("group_id");
	if (error) return [];
	const ids = (follows ?? []).map((row) => row.group_id);
	if (!ids.length) return [];
	const { data } = await db.from("groups").select(GROUP_COLUMNS).in("id", ids).order("name");
	return data ?? [];
}
async function listPendingGroups() {
	const { data, error } = await db.from("groups").select(GROUP_COLUMNS).eq("status", "pending").order("created_at", { ascending: true }).limit(100);
	if (error) return [];
	return data ?? [];
}
async function followGroup(groupId) {
	const { error } = await db.from("group_follows").insert({ group_id: groupId });
	if (error && error.code !== "23505") return { error: errorMessage(error, "Could not follow this group.") };
	return { error: null };
}
async function unfollowGroup(groupId) {
	const { error } = await db.from("group_follows").delete().eq("group_id", groupId);
	return { error: error ? errorMessage(error, "Could not unfollow this group.") : null };
}
async function setGroupStatus(groupId, status) {
	const { data, error } = await db.from("groups").update({ status }).eq("id", groupId).select("id");
	if (error) return { error: errorMessage(error, "Could not update this group.") };
	if (!data || data.length === 0) return { error: "Only group admins can approve groups." };
	return { error: null };
}
async function isGroupAdmin() {
	try {
		const { data, error } = await db.rpc("is_group_admin");
		if (error) return false;
		return data === true;
	} catch {
		return false;
	}
}
async function groupPosts(groupId, limit = 20) {
	const { data, error } = await db.from("posts").select("id,author_id,body,media_path,likes_count,created_at").eq("group_id", groupId).order("created_at", { ascending: false }).limit(limit);
	if (error) return [];
	const posts = data ?? [];
	const ids = [...new Set(posts.map((post) => post.author_id))];
	if (ids.length) {
		const { data: profiles } = await db.from("profiles").select("id,display_name,username").in("id", ids);
		const names = new Map((profiles ?? []).map((row) => [row.id, row.display_name || row.username || "Neighbour"]));
		posts.forEach((post) => {
			post.author = names.get(post.author_id) ?? "Neighbour";
		});
	}
	return posts;
}
/**
* Group earnings, drawn from the group monetization section of the ledger
* migration. Only the group's creator sees this card, and the database refuses
* public.group_dashboard for anybody else.
*/
var n = (value) => {
	const num = Number(value);
	return Number.isFinite(num) ? num : 0;
};
var coins = (value) => `${n(value).toLocaleString(void 0, { maximumFractionDigits: 2 })} coins`;
var STATUS_LABELS = {
	pending: "Holding",
	available: "Available",
	paid: "Paid",
	zero: "No earnings"
};
function earningsCardHtml(groupId) {
	return `<div class="settings-card" id="groupEarnings" data-group-earnings="${esc(groupId)}">
    <div class="settings-title">Group earnings</div>
    <div id="groupEarningsBody"><p class="tiny-note">Loading…</p></div>
  </div>`;
}
function dashboardHtml(dashboard, rows) {
	const missing = Array.isArray(dashboard.missing) ? dashboard.missing : [];
	const monetized = dashboard.monetized === true;
	const feePaid = dashboard.fee_paid === true;
	const feeApplies = dashboard.type === "football" || dashboard.type === "state";
	const qualified = dashboard.ok === true;
	const history = rows.length ? rows.map((row) => `<div class="setting-row">
            <div><strong>${esc(coins(n(row.amount)))}</strong><span>${esc(row.period_type)} · ${esc(row.period_start)} · ${n(row.visits).toLocaleString()} visits</span></div>
            <span class="check-mark">${esc(STATUS_LABELS[row.status] ?? row.status)}</span>
          </div>`).join("") : `<p class="tiny-note">No earnings recorded yet. Visits from members who followed for more than a day count.</p>`;
	return `
    <div class="setting-row"><div><strong>${esc(coins(n(dashboard.today_earnings)))}</strong><span>Today</span></div>
      <span class="check-mark">${monetized ? "Monetized" : "Not monetized"}</span></div>
    <div class="setting-row"><div><strong>${esc(coins(n(dashboard.month_earnings)))}</strong><span>This month</span></div></div>
    <div class="setting-row"><div><strong>${esc(coins(n(dashboard.pending_earnings)))}</strong><span>In the three-day hold</span></div></div>
    <div class="setting-row"><div><strong>${esc(coins(n(dashboard.lifetime_earnings)))}</strong><span>Lifetime earnings</span></div></div>
    <p class="tiny-note">${n(dashboard.total_visits).toLocaleString()} lifetime visits · ${n(dashboard.visits_this_month).toLocaleString()} this month · ${n(dashboard.verified_business_count).toLocaleString()} verified businesses.</p>
    ${qualified ? "" : `<p class="tiny-note">Still required before monetization: ${esc(missing.join(", ") || "group requirements")}.</p>`}
    ${feeApplies && !feePaid ? `<button class="button-secondary full-width" id="groupPayFee" type="button">Pay activation fee — 100 coins</button>` : ""}
    ${monetized ? "" : `<button class="button-primary full-width" id="groupActivate" type="button" style="margin-top:8px">Turn on group monetization</button>`}
    <div class="settings-title" style="margin-top:16px">Earnings history</div>
    ${history}`;
}
async function bind(groupId) {
	if (!$("groupEarningsBody")) return;
	const payFee = $("groupPayFee");
	if (payFee) payFee.onclick = async () => {
		busy(payFee, true, "Paying…");
		const { error } = await db.rpc("pay_group_activation", { _group: groupId });
		busy(payFee, false);
		if (error) return toast(error.message);
		toast("Activation fee paid.");
		await loadGroupEarnings(groupId);
	};
	const activate = $("groupActivate");
	if (activate) activate.onclick = async () => {
		busy(activate, true, "Checking…");
		const { data, error } = await db.rpc("activate_group_monetization", { _group: groupId });
		busy(activate, false);
		if (error) return toast(error.message);
		const result = data;
		if (!result?.ok) return toast(result?.reason === "fee_required" ? "Pay the 100-coin activation fee first." : result?.reason === "already_active" ? "Monetization is already on." : "This group does not meet the requirements yet.");
		toast("Group monetization is on.");
		await loadGroupEarnings(groupId);
	};
}
async function loadGroupEarnings(groupId) {
	const holder = $("groupEarningsBody");
	if (!holder) return;
	const { data, error } = await db.rpc("group_dashboard", { _group: groupId });
	if (error) {
		holder.innerHTML = `<p class="tiny-note">${esc(error.message)}</p>`;
		return;
	}
	const { data: rows } = await db.from("group_earnings").select("id,period_type,period_start,visits,amount,status").eq("group_id", groupId).order("period_start", { ascending: false }).limit(10);
	holder.innerHTML = dashboardHtml(data ?? {}, rows ?? []);
	await bind(groupId);
}
var gs = {
	tab: "discover",
	stateRows: [],
	lgas: [],
	groups: [],
	followed: [],
	pending: [],
	search: "",
	type: "all",
	stateFilter: "",
	detail: null,
	detailPosts: [],
	media: /* @__PURE__ */ new Map(),
	admin: false,
	envAdmin: false,
	userId: "",
	createError: "",
	created: null,
	existing: null,
	busy: false
};
var TYPE_FILTERS = [
	{
		id: "all",
		label: "All"
	},
	{
		id: "state",
		label: "State"
	},
	{
		id: "lga",
		label: "LGA"
	},
	{
		id: "street",
		label: "Street"
	}
];
var followers = (count) => `${count} ${count === 1 ? "follower" : "followers"}`;
function isFollowing(groupId) {
	return gs.followed.some((group) => group.id === groupId);
}
function tabsHtml() {
	const items = [
		["discover", "Discover"],
		["following", `Following (${gs.followed.length})`],
		["create", "Create"]
	];
	if (gs.admin || gs.envAdmin) items.push(["requests", gs.pending.length ? `Requests (${gs.pending.length})` : "Requests"]);
	return items.map(([id, label]) => `<button type="button" class="workspace-tab ${gs.tab === id ? "selected" : ""}" data-group-tab="${id}">${esc(label)}</button>`).join("");
}
function emptyHtml(title, text, action) {
	return `<div class="biz-empty"><strong>${esc(title)}</strong><p>${esc(text)}</p>${action ? `<button type="button" class="button-primary" data-group-tab="${action.tab}">${esc(action.label)}</button>` : ""}</div>`;
}
function groupRow(group) {
	const following = isFollowing(group.id);
	return `<div class="community-row">
    <span>
      <strong>${esc(group.name)}</strong>
      <small>${esc(TYPE_LABELS[group.type])} · ${esc(placeLabel(group))} · ${esc(followers(group.members_count))}</small>
    </span>
    <button type="button" class="connect-button" data-group-open="${esc(group.id)}">Open</button>
    <button type="button" class="connect-button" data-group-follow="${esc(group.id)}">${following ? "Following" : "Follow"}</button>
  </div>`;
}
function discoverHtml() {
	const stateOptions = gs.stateRows.map((state) => `<option value="${esc(state.name)}"${state.name === gs.stateFilter ? " selected" : ""}>${esc(state.name)}</option>`).join("");
	const rows = gs.groups.map(groupRow).join("");
	return `<div class="biz-search">
      <input id="groupSearch" type="search" placeholder="Search groups" autocomplete="off" value="${esc(gs.search)}" aria-label="Search groups" />
    </div>
    <div class="discovery-tabs" id="groupTypeTabs">
      ${TYPE_FILTERS.map((item) => `<button type="button" class="discovery-tab ${gs.type === item.id ? "selected" : ""}" data-group-type="${item.id}">${item.label}</button>`).join("")}
    </div>
    <div class="modal-field">
      <label class="field-label" for="groupStateFilter">STATE</label>
      <select id="groupStateFilter"><option value="">All states</option>${stateOptions}</select>
    </div>
    <div class="biz-toolbar"><button type="button" class="button-primary" data-group-tab="create">Create a group</button></div>
    ${rows || emptyHtml(gs.stateRows.length ? "No approved groups here yet" : "Loading groups…", "Any signed-in neighbour can create a group for a street, an LGA or a whole state. An admin approves it before it appears here.", {
		label: "Create the first group",
		tab: "create"
	})}`;
}
function followingHtml() {
	return `<p class="biz-note">Your feed shows posts from these places only. You can follow anywhere in Nigeria — where you live does not limit you.</p>
    ${gs.followed.map(groupRow).join("") || emptyHtml("You are not following anything yet", "Follow a state, an LGA or a street and its posts appear on your home feed.", {
		label: "Find a group",
		tab: "discover"
	})}`;
}
function createHtml() {
	const stateOptions = gs.stateRows.map((state) => `<option value="${esc(state.name)}">${esc(state.name)}</option>`).join("");
	const lgaOptions = gs.lgas.map((lga) => `<option value="${esc(lga.name)}">${esc(lga.name)}</option>`).join("");
	return `${gs.created ? `<div class="settings-card">
        <div class="settings-title">Waiting for admin approval</div>
        <p class="tiny-note">${esc(gs.created.name)} was saved as pending. It stays hidden from everyone else until an admin approves it.</p>
        <button type="button" class="button-secondary full-width" data-group-tab="discover">Back to groups</button>
      </div>` : gs.existing ? `<div class="settings-card">
          <div class="settings-title">This group already exists</div>
          <p class="tiny-note">${esc(gs.existing.name)} — ${esc(placeLabel(gs.existing))}. ${gs.existing.status === "approved" ? "Follow it instead of creating a duplicate." : "It is waiting for admin approval, so it cannot be followed yet."}</p>
          ${gs.existing.status === "approved" ? `<button type="button" class="button-primary full-width" data-group-follow="${esc(gs.existing.id)}">Follow it instead</button>` : ""}
        </div>` : ""}
    ${gs.createError ? `<div class="settings-card"><p class="tiny-note">${esc(gs.createError)}</p></div>` : ""}
    <form id="createGroupForm">
      <div class="modal-field">
        <label class="field-label" for="cgType">WHAT KIND OF PLACE?</label>
        <select id="cgType">
          <option value="street">Street</option>
          <option value="lga">LGA</option>
          <option value="state">State</option>
        </select>
      </div>
      <button type="button" class="button-secondary full-width" id="cgLocate">Use my current location</button>
      <p class="tiny-note" id="cgLocateNote">Location is only a helper. You always confirm the state and LGA.</p>
      <div class="modal-field">
        <label class="field-label" for="cgState">STATE</label>
        <select id="cgState" required><option value="">Choose a state</option>${stateOptions}</select>
      </div>
      <div class="modal-field" id="cgLgaField">
        <label class="field-label" for="cgLga">LGA</label>
        <select id="cgLga" required disabled><option value="">Choose a state first</option>${lgaOptions}</select>
      </div>
      <div class="modal-field" id="cgStreetField">
        <label class="field-label" for="cgStreet">STREET NAME</label>
        <input id="cgStreet" maxlength="80" placeholder="e.g. Allen Avenue" autocomplete="off" />
      </div>
      <div class="modal-field">
        <label class="field-label" for="cgDescription">DESCRIPTION (OPTIONAL)</label>
        <textarea id="cgDescription" maxlength="500" placeholder="What is this group for?"></textarea>
      </div>
      <div class="modal-field">
        <label class="field-label" for="cgCover">COVER PHOTO (OPTIONAL)</label>
        <input id="cgCover" type="file" accept="image/jpeg,image/png,image/webp" />
      </div>
      <p class="biz-note">Only one group can exist for a place. If it already exists we will show it so you can follow it instead.</p>
      <button type="submit" class="button-primary full-width" id="cgSubmit">Create group</button>
    </form>`;
}
function detailHtml() {
	const group = gs.detail;
	if (!group) return discoverHtml();
	const following = isFollowing(group.id);
	const posts = gs.detailPosts.map((post) => {
		const url = post.media_path ? gs.media.get(post.media_path) : void 0;
		return `<div class="biz-row"><div class="biz-row-main">
        <strong>${esc(post.author ?? "Neighbour")}</strong>
        <small>${esc(post.body)}</small>
        ${url ? `<img class="post-media" src="${esc(url)}" alt="Photo shared by ${esc(post.author ?? "a neighbour")}" loading="lazy" />` : ""}
        <small>${esc(fmt(post.created_at))} · ${post.likes_count} ${post.likes_count === 1 ? "like" : "likes"}</small>
      </div></div>`;
	}).join("");
	return `<button type="button" class="text-action" data-group-back="1" style="margin-bottom:10px">‹ All groups</button>
    ${group.cover_url ? `<img class="post-media" src="${esc(group.cover_url)}" alt="${esc(group.name)} cover photo" />` : ""}
    <h2>${esc(group.name)}</h2>
    <p class="tiny-note">${esc(TYPE_LABELS[group.type])} · ${esc(placeLabel(group))} · ${esc(followers(group.members_count))}</p>
    ${group.description ? `<p class="map-detail-text">${esc(group.description)}</p>` : ""}
    <div class="biz-toolbar">
      <button type="button" class="${following ? "button-secondary" : "button-primary"}" data-group-follow="${esc(group.id)}">${following ? "Unfollow" : "Follow"}</button>
      ${following ? `<button type="button" class="button-secondary" data-group-post="${esc(group.id)}">Post here</button>` : ""}
    </div>
    <div class="settings-card">
      <div class="settings-title">Latest posts</div>
      ${posts || "<p class=\"tiny-note\">No posts in this group yet.</p>"}
    </div>
    ${gs.userId === group.created_by ? earningsCardHtml(group.id) : ""}`;
}
function requestsHtml() {
	if (!gs.admin) return `<div class="settings-card">
      <div class="settings-title">Admin email not registered</div>
      <p class="tiny-note">${esc(ADMIN_EMAIL)} is set as VITE_ADMIN_EMAIL, but it is not in the database yet. In the Supabase SQL Editor run:</p>
      <p class="biz-note">insert into public.group_admins (email) values ('${esc(ADMIN_EMAIL)}') on conflict do nothing;</p>
    </div>`;
	return `<p class="biz-note">New groups stay hidden until you approve them. Rejected groups stay hidden, but the place can be submitted again later.</p>
    ${gs.pending.map((group) => `<div class="community-row">
        <span>
          <strong>${esc(group.name)}</strong>
          <small>${esc(TYPE_LABELS[group.type])} · ${esc(placeLabel(group))} · requested ${esc(fmt(group.created_at))}</small>
          ${group.description ? `<small class="tiny-note">${esc(group.description)}</small>` : ""}
        </span>
        <button type="button" class="connect-button" data-group-approve="${esc(group.id)}">Approve</button>
        <button type="button" class="connect-button" data-group-reject="${esc(group.id)}">Reject</button>
      </div>`).join("") || "<div class=\"biz-empty\"><strong>No group requests</strong><p>Every group has been reviewed.</p></div>"}`;
}
function bodyHtml() {
	if (gs.detail) return detailHtml();
	if (gs.tab === "following") return followingHtml();
	if (gs.tab === "create") return createHtml();
	if (gs.tab === "requests") return requestsHtml();
	return discoverHtml();
}
function render() {
	if (!document.getElementById("groupsScreen")) return;
	const hadSearchFocus = document.activeElement?.id === "groupSearch";
	$("groupsTabs").innerHTML = tabsHtml();
	$("groupsBody").innerHTML = bodyHtml();
	if (gs.detail && gs.userId && gs.userId === gs.detail.created_by) loadGroupEarnings(gs.detail.id);
	if (hadSearchFocus) {
		const input = document.getElementById("groupSearch");
		if (input) {
			input.focus();
			input.setSelectionRange(input.value.length, input.value.length);
		}
	}
}
async function refreshLists() {
	const [groups, followed] = await Promise.all([listGroups({
		search: gs.search,
		type: gs.type,
		state: gs.stateFilter
	}), listFollowedGroups()]);
	gs.groups = groups;
	gs.followed = followed;
	if (gs.detail) {
		const fresh = [...groups, ...followed].find((group) => group.id === gs.detail?.id);
		if (fresh) gs.detail = fresh;
	}
}
async function loadAll() {
	try {
		if (!gs.stateRows.length) gs.stateRows = await listStates();
		gs.admin = await isGroupAdmin();
		await refreshLists();
		gs.pending = gs.admin ? await listPendingGroups() : [];
	} catch (error) {
		toast(error instanceof Error ? error.message : "Could not load groups.");
	}
	render();
}
async function openGroups(tab = "discover") {
	const { data } = await supabase.auth.getUser();
	if (!data.user) {
		toast("Sign in to create or follow a group.");
		return;
	}
	gs.userId = data.user.id;
	gs.envAdmin = Boolean(ADMIN_EMAIL) && (data.user.email ?? "").toLowerCase() === ADMIN_EMAIL;
	gs.tab = tab;
	gs.detail = null;
	gs.created = null;
	gs.existing = null;
	gs.createError = "";
	document.getElementById("groupsScreen")?.classList.remove("hidden");
	render();
	await loadAll();
	window.scrollTo(0, 0);
}
function closeGroups() {
	document.getElementById("groupsScreen")?.classList.add("hidden");
	gs.detail = null;
}
async function openDetail(groupId) {
	const group = [
		...gs.groups,
		...gs.followed,
		...gs.pending
	].find((row) => row.id === groupId);
	if (!group) return;
	gs.detail = group;
	gs.detailPosts = await groupPosts(groupId);
	const paths = gs.detailPosts.map((post) => post.media_path).filter((path) => Boolean(path));
	if (paths.length) (await mediaUrls("post-media", paths, 3600)).forEach((url, path) => gs.media.set(path, url));
	render();
}
async function toggleFollow(groupId) {
	const wasFollowing = isFollowing(groupId);
	const result = wasFollowing ? await unfollowGroup(groupId) : await followGroup(groupId);
	if (result.error) return toast(result.error);
	await refreshLists();
	render();
	window.dispatchEvent(new CustomEvent("my-street:groups-changed"));
	toast(wasFollowing ? "Unfollowed." : "Following. This group's posts now appear in your feed.");
}
async function decide(groupId, status) {
	const result = await setGroupStatus(groupId, status);
	if (result.error) return toast(result.error);
	gs.pending = await listPendingGroups();
	await refreshLists();
	render();
	window.dispatchEvent(new CustomEvent("my-street:groups-changed"));
	toast(status === "approved" ? "Group approved. It is now public." : "Group rejected. It stays hidden.");
}
async function selectState(stateName) {
	const select = document.getElementById("cgLga");
	if (!select) return;
	if (!stateName) {
		gs.lgas = [];
		select.innerHTML = "<option value=\"\">Choose a state first</option>";
		select.disabled = true;
		return;
	}
	try {
		gs.lgas = await listLgas(stateName);
	} catch (error) {
		toast(error instanceof Error ? error.message : "Could not load LGAs.");
		return;
	}
	select.innerHTML = `<option value="">Choose an LGA</option>${gs.lgas.map((lga) => `<option value="${esc(lga.name)}">${esc(lga.name)}</option>`).join("")}`;
	select.disabled = false;
}
function toggleTypeFields() {
	const type = document.getElementById("cgType")?.value ?? "street";
	const lgaField = document.getElementById("cgLgaField");
	const streetField = document.getElementById("cgStreetField");
	lgaField?.classList.toggle("hidden", type === "state");
	streetField?.classList.toggle("hidden", type !== "street");
	if (type === "state") {
		const lga = document.getElementById("cgLga");
		if (lga) lga.value = "";
	}
}
async function submitCreate(form) {
	const submit = document.getElementById("cgSubmit");
	const type = document.getElementById("cgType").value || "street";
	const stateName = document.getElementById("cgState").value;
	const lgaName = type === "state" ? "" : document.getElementById("cgLga").value;
	const streetName = type === "street" ? document.getElementById("cgStreet").value.trim() : "";
	const description = document.getElementById("cgDescription").value.trim();
	const coverInput = document.getElementById("cgCover");
	gs.createError = "";
	gs.created = null;
	gs.existing = null;
	if (!stateName) {
		gs.createError = "Choose a state from the official list.";
		return render();
	}
	if (type !== "state" && !lgaName) {
		gs.createError = "Choose an LGA from the official list.";
		return render();
	}
	if (type === "street" && streetName.length < 2) {
		gs.createError = "Enter the street name.";
		return render();
	}
	if (submit) {
		submit.disabled = true;
		submit.textContent = "Saving…";
	}
	try {
		let coverUrl = null;
		const file = coverInput.files?.[0] ?? null;
		if (file) try {
			coverUrl = await uploadToCloudinary(file, gs.userId, "covers");
		} catch (error) {
			gs.createError = error instanceof Error ? error.message : "The cover photo could not be uploaded.";
			return;
		}
		const result = await createGroup({
			type,
			state_name: stateName,
			lga_name: lgaName,
			street_name: streetName,
			description,
			cover_url: coverUrl,
			created_by: gs.userId
		});
		if (result.error) {
			gs.createError = result.error;
			return;
		}
		if (result.existing) {
			gs.existing = result.existing;
			return;
		}
		if (result.group) {
			gs.created = result.group;
			form.reset();
			window.dispatchEvent(new CustomEvent("my-street:groups-changed"));
		}
	} finally {
		if (submit) {
			submit.disabled = false;
			submit.textContent = "Create group";
		}
		render();
	}
}
function onBodyClick(event) {
	const target = event.target.closest("[data-group-open],[data-group-follow],[data-group-approve],[data-group-reject],[data-group-back],[data-group-post],[data-group-tab],[data-group-type]");
	if (!target) return;
	const open = target.dataset["groupOpen"];
	if (open) return void openDetail(open);
	const follow = target.dataset["groupFollow"];
	if (follow) return void toggleFollow(follow);
	const approve = target.dataset["groupApprove"];
	if (approve) return void decide(approve, "approved");
	const reject = target.dataset["groupReject"];
	if (reject) return void decide(reject, "rejected");
	if (target.dataset["groupBack"]) {
		gs.detail = null;
		gs.detailPosts = [];
		return render();
	}
	const post = target.dataset["groupPost"];
	if (post) {
		window.dispatchEvent(new CustomEvent("my-street:new-post", { detail: { groupId: post } }));
		return;
	}
	const tab = target.dataset["groupTab"];
	if (tab) {
		gs.tab = tab;
		gs.detail = null;
		gs.created = null;
		gs.existing = null;
		gs.createError = "";
		render();
		if (tab === "discover" || tab === "following") refreshLists().then(render);
		if (tab === "requests") listPendingGroups().then((rows) => {
			gs.pending = rows;
			render();
		});
		return;
	}
	const type = target.dataset["groupType"];
	if (type) {
		gs.type = type;
		refreshLists().then(render);
	}
}
function onBodyChange(event) {
	const element = event.target;
	if (element.id === "cgType") return toggleTypeFields();
	if (element.id === "cgState") return void selectState(element.value);
	if (element.id === "groupStateFilter") {
		gs.stateFilter = element.value;
		refreshLists().then(render);
	}
}
function onBodyInput(event) {
	const element = event.target;
	if (element.id !== "groupSearch") return;
	gs.search = element.value;
	window.clearTimeout(searchTimer);
	searchTimer = window.setTimeout(() => void refreshLists().then(render), 280);
}
var searchTimer = 0;
var mounted = false;
function mount() {
	if (mounted) return;
	mounted = true;
	$("groupsTabs").addEventListener("click", onBodyClick);
	$("groupsBody").addEventListener("click", onBodyClick);
	$("groupsBody").addEventListener("change", onBodyChange);
	$("groupsBody").addEventListener("input", onBodyInput);
	$("groupsBody").addEventListener("submit", (event) => {
		const form = event.target.closest("#createGroupForm");
		if (!form) return;
		event.preventDefault();
		submitCreate(form);
	});
	$("groupsClose").onclick = closeGroups;
}
/**
* Pending groups for the /admin page. Renders nothing for non-admins; the
* database is what actually refuses the update.
*/
async function mountGroupRequests(root) {
	if (!await isGroupAdmin()) {
		root.innerHTML = "";
		return;
	}
	const renderPending = (rows) => {
		root.innerHTML = `<div style="max-width:960px;margin:16px auto 0;padding:0 16px">
      <div class="settings-card">
      <div class="settings-title">Group requests (${rows.length})</div>
      ${rows.length ? rows.map((group) => `<div class="community-row">
                  <span><strong>${esc(group.name)}</strong><small>${esc(TYPE_LABELS[group.type])} · ${esc(placeLabel(group))}</small></span>
                  <button type="button" class="connect-button" data-approve-group="${esc(group.id)}">Approve</button>
                  <button type="button" class="connect-button" data-reject-group="${esc(group.id)}">Reject</button>
                </div>`).join("") : "<p class=\"tiny-note\">No groups are waiting for approval.</p>"}
      </div>
    </div>`;
		root.querySelectorAll("[data-approve-group],[data-reject-group]").forEach((button) => {
			button.onclick = async () => {
				const id = button.dataset["approveGroup"] ?? button.dataset["rejectGroup"];
				if (!id) return;
				const status = button.dataset["approveGroup"] ? "approved" : "rejected";
				const result = await setGroupStatus(id, status);
				if (result.error) return toast(result.error);
				toast(status === "approved" ? "Group approved." : "Group rejected.");
				renderPending(await listPendingGroups());
			};
		});
	};
	renderPending(await listPendingGroups());
}
/** Called once from the app shell so the workspace buttons work everywhere. */
function initGroups() {
	mount();
}
//#endregion
export { closeGroups, placeLabel as i, initGroups, mountGroupRequests, listFollowedGroups as n, openGroups, listGroups as r, followGroup as t };
