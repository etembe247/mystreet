import { o as __toESM } from "../_runtime.mjs";
import { n as supabase, t as db } from "./supabase-D0N7m_tL.mjs";
import { _ as toast, a as confirmAction, c as fmt, d as money, f as openModal, g as timeAgo, h as shareLink, i as closeModal, l as initials, m as removeMedia, n as avatarClass, o as download, p as prepareProfilePhoto, r as busy, s as esc, t as $, u as mediaUrls, v as uploadMedia, y as uploadToCloudinary } from "./ui-BxtIgrSU.mjs";
import { n as PLACE_CATEGORIES, p as placeLabel } from "./map-BbBD7_Bt.mjs";
import { c as listMyWithdrawals, f as requestWithdrawal, g as withdrawalEligibility, h as submitDeposit, i as WITHDRAWAL_FEE_RATE, n as NIGERIAN_BANKS, r as OFFICIAL_ACCOUNT, s as listMyDeposits, t as MIN_WITHDRAWAL, u as newDepositToken } from "./payments-Cng5R0yh.mjs";
import { a as signUpWithEmail, i as signInWithGoogle, n as logActivity, r as signInWithEmail, t as ensureProfileForOAuthUser } from "./auth-C43IQyin.mjs";
import { closeGroups, i as placeLabel$1, initGroups, n as listFollowedGroups, openGroups, r as listGroups, t as followGroup } from "./groups-CAAZ0cYw.mjs";
//#region node_modules/.nitro/vite/services/ssr/assets/street-boNuD5Zy.js
var CATEGORIES = [
	{
		id: "community",
		label: "Community"
	},
	{
		id: "news",
		label: "News"
	},
	{
		id: "buy_sell",
		label: "Buy & sell"
	},
	{
		id: "services",
		label: "Services"
	},
	{
		id: "help",
		label: "Help"
	},
	{
		id: "events",
		label: "Events"
	},
	{
		id: "business",
		label: "Business"
	},
	{
		id: "electricity",
		label: "Electricity"
	},
	{
		id: "water",
		label: "Water"
	},
	{
		id: "traffic",
		label: "Traffic"
	},
	{
		id: "flood",
		label: "Flood"
	},
	{
		id: "road",
		label: "Road issue"
	}
];
/** Structured post intents. The category still drives the feed filters. */
var POST_TYPES = [
	{
		id: "announce",
		label: "Announcement"
	},
	{
		id: "discuss",
		label: "Discussion"
	},
	{
		id: "buy",
		label: "I want to buy"
	},
	{
		id: "sell",
		label: "I want to sell"
	},
	{
		id: "service",
		label: "I do (service)"
	},
	{
		id: "have",
		label: "I have"
	},
	{
		id: "need_help",
		label: "I need help"
	},
	{
		id: "can_help",
		label: "I can help"
	}
];
/** Availability of a structured post: sale, request or report. */
var POST_STATUSES = [
	{
		id: "open",
		label: "Open"
	},
	{
		id: "available",
		label: "Available"
	},
	{
		id: "sold",
		label: "Sold"
	},
	{
		id: "fulfilled",
		label: "Fulfilled"
	},
	{
		id: "resolved",
		label: "Resolved"
	},
	{
		id: "closed",
		label: "Closed"
	}
];
var categoryLabel = (id) => CATEGORIES.find((c) => c.id === id)?.label ?? (id ? id.charAt(0).toUpperCase() + id.slice(1) : "Community");
var postTypeLabel = (id) => POST_TYPES.find((t) => t.id === id)?.label ?? "";
var statusLabel = (id) => POST_STATUSES.find((s) => s.id === id)?.label ?? "Open";
function filterPosts(posts, filter, search) {
	const q = search.trim().toLowerCase();
	return posts.filter((p) => (filter === "all" || p.category === filter) && (!q || `${p.body} ${categoryLabel(p.category)}`.toLowerCase().includes(q)));
}
var state$2 = {
	profile: null,
	requests: [],
	business: null,
	residency: null
};
var LEVELS = [
	{
		kind: "phone",
		icon: "mint",
		title: "Level 1 · Phone",
		body: "Confirms you can receive messages on this number. It does not prove your name or address.",
		svg: "<path d=\"M7 3h3l2 5-2 1.5a11 11 0 0 0 4.5 4.5L16 12l5 2v3a2 2 0 0 1-2 2A15 15 0 0 1 4 6a2 2 0 0 1 2-2Z\"/>"
	},
	{
		kind: "address",
		icon: "blue",
		title: "Level 2 · Address",
		body: "Reviewed privately by moderators. Your exact address is never shown to other people.",
		svg: "<path d=\"M3 11 12 4l9 7\"/><path d=\"M5 10v10h14V10\"/>"
	},
	{
		kind: "identity",
		icon: "amber",
		title: "Level 3 · Identity",
		body: "For a personal identity check. Identity verification does not make a business verified.",
		svg: "<rect x=\"3\" y=\"5\" width=\"18\" height=\"14\" rx=\"2\"/><circle cx=\"9\" cy=\"11\" r=\"2\"/><path d=\"M6 16a3 3 0 0 1 6 0M15 10h4m-4 3h4\"/>"
	}
];
function badge(verified, pending) {
	if (verified) return "<span class=\"biz-badge ok\">Verified</span>";
	if (pending) return "<span class=\"biz-badge warn\">In review</span>";
	return "<span class=\"biz-badge\">Not verified</span>";
}
var pendingOf = (kind) => state$2.requests.some((request) => request.kind === kind && request.status === "pending");
var latestOf = (kind) => state$2.requests.find((request) => request.kind === kind);
async function loadVerification() {
	const { data: session } = await supabase.auth.getUser();
	if (!session.user) return null;
	const [profile, requests, business] = await Promise.all([
		db.from("profiles").select("id,username,display_name,phone,phone_verified,address_verified,identity_verified").eq("id", session.user.id).maybeSingle(),
		db.from("verification_requests").select("id,kind,status,reference,document_path,review_note,created_at").eq("user_id", session.user.id).order("created_at", { ascending: false }),
		db.from("businesses").select("id,name,verification_status").eq("owner_id", session.user.id).maybeSingle()
	]);
	state$2.profile = profile.data ?? null;
	state$2.requests = requests.data ?? [];
	state$2.business = business.data ?? null;
	state$2.residency = null;
	if (state$2.profile?.community_id) {
		const { data } = await db.from("residency_checks").select("id,community_id,method,status,reference,days_confirmed,started_at,confirm_after,confirmed_at").eq("user_id", session.user.id).eq("community_id", state$2.profile.community_id).in("status", ["collecting", "ready"]).order("created_at", { ascending: false }).limit(1).maybeSingle();
		state$2.residency = data ?? null;
	}
	renderVerification$1();
	return state$2.profile;
}
function renderVerification$1() {
	const list = $("verificationList");
	if (!list) return;
	const profile = state$2.profile;
	if (!profile) {
		list.innerHTML = "<p class=\"tiny-note\">Sign in to see verification.</p>";
		return;
	}
	const rows = LEVELS.map((level) => {
		const verified = level.kind === "phone" ? profile.phone_verified : level.kind === "address" ? profile.address_verified : profile.identity_verified;
		const pending = pendingOf(level.kind);
		const latest = latestOf(level.kind);
		const claim = level.kind === "address" ? state$2.residency : null;
		const progress = claim ? ` Location check: day ${Math.min(claim.days_confirmed, 3)} of 3${claim.status === "ready" ? " — ready to confirm." : " — check in once a day."}` : "";
		const label = verified ? "Done" : claim ? claim.status === "ready" ? "Confirm" : "Check in" : pending ? "In review" : "Start";
		return `<div class="verify-level">
      <div class="setting-icon ${level.icon}"><svg viewBox="0 0 24 24">${level.svg}</svg></div>
      <div><strong>${level.title}</strong><span>${level.body}${progress}${latest && latest.status === "rejected" ? ` Last review: ${esc(latest.review_note || "not accepted")}.` : ""}</span></div>
      ${badge(verified, pending || Boolean(claim && claim.status === "ready"))}
      <button type="button" class="connect-button" data-verify="${level.kind}" ${verified ? "disabled" : ""}>${label}</button>
    </div>`;
	}).join("");
	const business = state$2.business;
	list.innerHTML = rows + `<div class="verify-level">
    <div class="setting-icon mint"><svg viewBox="0 0 24 24"><path d="M4 9h16l-1.5-4h-13L4 9Z"/><path d="M5 9v10h14V9"/><path d="M9 19v-5h6v5"/></svg></div>
    <div><strong>Business verification</strong><span>${business ? "Separate from your personal identity. A verified business is not a guarantee that products are genuine." : "Create My Business first, then apply for verification to appear on the map."}</span></div>
    ${business ? badge(business.verification_status === "verified", business.verification_status === "pending") : "<span class=\"biz-badge\">No business</span>"}
    <button type="button" class="connect-button" data-verify="business" ${!business || business.verification_status === "verified" ? "disabled" : ""}>${business && business.verification_status === "pending" ? "In review" : business && business.verification_status === "verified" ? "Done" : "Start"}</button>
  </div>`;
	list.querySelectorAll("[data-verify]").forEach((button) => {
		button.onclick = () => {
			const kind = button.dataset["verify"];
			if (kind === "phone") openPhoneVerification();
			else if (kind === "business") startBusinessVerification();
			else if (kind === "address") openAddressVerification();
			else openDocumentVerification("identity");
		};
	});
	if (profile.phone_verified) $("profilePhoneBadge")?.classList.remove("hidden");
}
function openPhoneVerification() {
	const profile = state$2.profile;
	openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">LEVEL 1</p><h2>Verify your phone</h2>
     <p>We send a one-time code by SMS. Your number stays private unless you choose to show it on your profile.</p>
     <form id="phoneForm"><div class="modal-field"><label for="phoneInput">PHONE NUMBER</label><input id="phoneInput" type="tel" maxlength="20" inputmode="tel" required placeholder="+234 800 000 0000" value="${esc(profile?.phone ?? "")}" /></div>
     <p class="modal-note">Use the international format, starting with + and your country code.</p>
     <div class="modal-actions"><button class="button-secondary" type="button" id="phoneManual">Request manual review</button><button class="button-primary" type="submit">Send code</button></div></form>`, () => {
		const manual = () => {
			$("modalBackdrop").classList.add("hidden");
			submitPhoneReview($("phoneInput").value.trim());
		};
		$("phoneManual").onclick = manual;
		$("phoneForm").onsubmit = async (event) => {
			event.preventDefault();
			const phone = $("phoneInput").value.trim();
			if (!/^\+\d{8,15}$/.test(phone)) return toast("Enter the number with its country code, e.g. +2348000000000.");
			const { error } = await supabase.auth.updateUser({ phone });
			if (error) {
				$("modalBackdrop").classList.add("hidden");
				toast(error.message.includes("provider") || error.message.includes("not enabled") ? "SMS is not enabled on this deployment. Request a manual review instead." : error.message);
				if (error.message.includes("provider") || error.message.includes("not enabled")) submitPhoneReview(phone);
				return;
			}
			openCodeEntry(phone);
		};
	});
}
function openCodeEntry(phone) {
	openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">LEVEL 1</p><h2>Enter the code</h2>
     <p>We sent a code to ${esc(phone)}. It usually arrives within a minute.</p>
     <form id="codeForm"><div class="modal-field"><label for="otpInput">CODE</label><input id="otpInput" inputmode="numeric" maxlength="8" required autocomplete="one-time-code" /></div>
     <div class="modal-actions"><button class="button-secondary" type="button" id="codeManual">Use manual review</button><button class="button-primary" type="submit">Confirm</button></div></form>`, () => {
		$("codeManual").onclick = () => {
			$("modalBackdrop").classList.add("hidden");
			submitPhoneReview(phone);
		};
		$("codeForm").onsubmit = async (event) => {
			event.preventDefault();
			const token = $("otpInput").value.trim();
			const { error } = await supabase.auth.verifyOtp({
				phone,
				token,
				type: "phone_change"
			});
			if (error) return toast("That code did not work. Check it and try again.");
			const { data, error: syncError } = await db.rpc("sync_phone_verification");
			if (syncError) return toast(syncError.message);
			if (!data) return toast("Supabase has not confirmed this number yet. Try again in a moment.");
			$("modalBackdrop").classList.add("hidden");
			toast("Phone verified.");
			await loadVerification();
		};
	});
}
function readPosition() {
	return new Promise((resolve, reject) => {
		if (!navigator.geolocation) return reject(/* @__PURE__ */ new Error("This browser cannot read a location. Upload proof of address instead."));
		navigator.geolocation.getCurrentPosition(resolve, (error) => {
			if (error.code === error.PERMISSION_DENIED) reject(/* @__PURE__ */ new Error("Location permission was denied. Allow it for this site, or use another method."));
			else if (error.code === error.TIMEOUT) reject(/* @__PURE__ */ new Error("Reading your location timed out. Try again somewhere with a clearer signal."));
			else reject(/* @__PURE__ */ new Error("Your location is unavailable. Upload proof of address or ask a moderator instead."));
		}, {
			enableHighAccuracy: true,
			timeout: 15e3,
			maximumAge: 6e4
		});
	});
}
async function openAddressVerification() {
	await loadVerification();
	const profile = state$2.profile;
	if (!profile) return toast("Sign in to verify your address.");
	if (profile.address_verified) {
		openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">LEVEL 2</p><h2>Address verified</h2>
       <p>Your residency is confirmed. Your exact address and coordinates are not shown to neighbours.</p>`);
		return;
	}
	if (!profile.community_id) return toast("Join your street first — residency is checked against your community.");
	if (state$2.residency) return showResidencyProgress(state$2.residency);
	openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">LEVEL 2</p><h2>Confirm where you live</h2>
     <p>Choose one method. Your exact address and coordinates stay private and are never shown on your profile.</p>
     <div class="biz-toolbar" style="flex-direction:column">
       <button type="button" class="button-primary" id="residencyLocation">Use my location for 3 days</button>
       <button type="button" class="button-secondary" id="residencyDocument">Upload proof of address</button>
       <button type="button" class="button-secondary" id="residencyNeighbour">Ask a neighbour or moderator</button>
     </div>
     <p class="modal-note">The location check records one check-in a day for three days while you are near your street. It works in every country and uses metres from the street centre. If you prefer, a document or a person can confirm you instead.</p>`, () => {
		$("residencyLocation").onclick = () => void startLocationCheck(profile.community_id);
		$("residencyDocument").onclick = () => {
			closeModal();
			openDocumentVerification("address");
		};
		$("residencyNeighbour").onclick = () => showResidencyReviewForm(profile.community_id);
	});
}
async function startLocationCheck(communityId) {
	toast("Reading your location…");
	try {
		const position = await readPosition();
		const { error } = await db.rpc("start_residency_check", {
			_community: communityId,
			_lat: position.coords.latitude,
			_lng: position.coords.longitude,
			_accuracy: position.coords.accuracy ?? null
		});
		if (error) return toast(error.message);
		closeModal();
		toast("Day 1 recorded. Check in once a day for three days.");
		await refreshVerificationCard();
		if (state$2.residency) showResidencyProgress(state$2.residency);
	} catch (error) {
		toast(error instanceof Error ? error.message : "Could not read your location.");
	}
}
function showResidencyProgress(claim) {
	const days = Math.min(claim.days_confirmed, 3);
	const ready = claim.status === "ready";
	openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">LEVEL 2 · ${esc(claim.reference)}</p><h2>Residency check</h2>
     <div class="biz-stats">
       <div class="biz-stat"><span>DAYS</span><strong>${days} / 3</strong><small>One check-in per day</small></div>
       <div class="biz-stat"><span>${ready ? "STATUS" : "CONFIRM FROM"}</span><strong>${ready ? "Ready" : esc(new Date(claim.confirm_after).toLocaleDateString())}</strong><small>${ready ? "Confirm now" : "Keep checking in"}</small></div>
     </div>
     <p class="tiny-note">Your location is used only to confirm you are near your street. It is stored privately, never shown on your profile, and each day counts once. Check-ins outside the street radius are refused.</p>
     <div class="biz-toolbar" style="flex-direction:column">
       <button type="button" class="button-primary" id="residencyPing">Check in today</button>
       <button type="button" class="button-primary" id="residencyConfirm" ${ready ? "" : "disabled"}>${ready ? "Confirm residency" : "Confirm after three days"}</button>
       <button type="button" class="button-secondary" id="residencyCancel">Cancel this check</button>
     </div>`, () => {
		$("residencyPing").onclick = () => void checkInResidency(claim);
		if (ready) $("residencyConfirm").onclick = () => void confirmResidency(claim);
		$("residencyCancel").onclick = async () => {
			if (!await confirmAction("Cancel residency check", "The days recorded so far are discarded. You can start again at any time.", "Cancel check")) return;
			const { error } = await db.rpc("cancel_residency_check", { _check: claim.id });
			if (error) return toast(error.message);
			closeModal();
			toast("Residency check cancelled.");
			await refreshVerificationCard();
		};
	});
}
async function checkInResidency(claim) {
	toast("Reading your location…");
	try {
		const position = await readPosition();
		const { data, error } = await db.rpc("record_residency_ping", {
			_check: claim.id,
			_lat: position.coords.latitude,
			_lng: position.coords.longitude,
			_accuracy: position.coords.accuracy ?? null
		});
		if (error) return toast(error.message);
		const days = Math.min(Number(data) || claim.days_confirmed, 3);
		toast(`Check-in recorded: day ${days} of 3.`);
		await refreshVerificationCard();
		if (state$2.residency) showResidencyProgress(state$2.residency);
	} catch (error) {
		toast(error instanceof Error ? error.message : "Could not read your location.");
	}
}
async function confirmResidency(claim) {
	const { error } = await db.rpc("confirm_residency", { _check: claim.id });
	if (error) return toast(error.message);
	closeModal();
	toast("Address verified.");
	await refreshVerificationCard();
}
function showResidencyReviewForm(communityId) {
	openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">LEVEL 2</p><h2>Ask for a review</h2>
     <p>If the location check is not possible, a neighbour who knows you or a moderator who visits can confirm your residency instead.</p>
     <form id="residencyReviewForm">
       <div class="modal-field"><label for="residencyMethod">WHO CAN CONFIRM YOU?</label><select id="residencyMethod"><option value="neighbour">A neighbour</option><option value="moderator">A moderator visit</option></select></div>
       <div class="modal-field"><label for="residencyNote">NOTE (OPTIONAL)</label><textarea id="residencyNote" maxlength="200" placeholder="e.g. I have lived on this street for six years and attend the residents' meetings"></textarea></div>
       <p class="modal-note">Do not write anyone's home address or phone number here. A moderator reviews the request privately.</p>
       <div class="modal-actions"><button class="button-primary" type="submit">Send for review</button></div>
     </form>`, () => {
		$("residencyReviewForm").onsubmit = async (event) => {
			event.preventDefault();
			const { error } = await db.rpc("request_residency_review", {
				_community: communityId,
				_method: $("residencyMethod").value,
				_note: $("residencyNote").value.trim()
			});
			if (error) return toast(error.message);
			closeModal();
			toast("Sent for review. A moderator will check it.");
			await refreshVerificationCard();
		};
	});
}
async function submitPhoneReview(phone) {
	if (!phone) return toast("Enter the number you want reviewed.");
	const { error } = await db.from("verification_requests").insert({
		kind: "phone",
		reference: phone,
		status: "pending"
	});
	if (error) return toast(error.message);
	toast("Sent for manual review. A moderator will check the number.");
	await loadVerification();
}
var DOC_TYPES = {
	address: {
		label: "Proof of address",
		options: [
			"Utility bill",
			"Tenancy agreement",
			"Bank statement",
			"Community attestation"
		]
	},
	identity: {
		label: "Identity document",
		options: [
			"National ID (NIN)",
			"Passport",
			"Driver licence",
			"Voter card"
		]
	},
	business: {
		label: "Business document",
		options: [
			"CAC registration",
			"Business permit",
			"Tax document",
			"Local association letter"
		]
	}
};
function openDocumentVerification(kind) {
	const config = DOC_TYPES[kind];
	openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">${kind === "business" ? "BUSINESS VERIFICATION" : kind === "address" ? "LEVEL 2" : "LEVEL 3"}</p><h2>${config.label}</h2>
     <p>Upload a document and describe it. Only you and authorised moderators can open it; it is never shown on your profile or in the community feed.</p>
     <form id="docForm">
       <div class="modal-field"><label for="docType">DOCUMENT TYPE</label><select id="docType">${config.options.map((option) => `<option>${option}</option>`).join("")}</select></div>
       <div class="modal-field"><label for="docReference">REFERENCE OR ISSUER (OPTIONAL)</label><input id="docReference" maxlength="200" placeholder="e.g. issued by Calabar South LGA" /></div>
       <div class="modal-field"><label for="docFile">DOCUMENT (IMAGE OR PDF, MAX 8 MB)</label><input id="docFile" type="file" accept="image/*,application/pdf" /></div>
       <div class="radio-row"><label class="radio-choice"><input type="checkbox" id="docConsent" /> I confirm this document is mine and may be reviewed.</label></div>
       <p class="modal-note">Never upload someone else's document. Address proof is used for review only — your exact address is not published.</p>
       <div class="modal-actions"><button class="button-primary" type="submit">Submit for review</button></div>
     </form>`, () => {
		$("docForm").onsubmit = async (event) => {
			event.preventDefault();
			if (!$("docConsent").checked) return toast("Tick the confirmation first.");
			const file = $("docFile").files?.[0] ?? null;
			if (!file) return toast("Choose a document to upload.");
			if (file.size > 8388608) return toast("Documents must be 8 MB or smaller.");
			const { data: session } = await supabase.auth.getUser();
			if (!session.user) return toast("Sign in again to continue.");
			const extension = file.name.split(".").pop()?.toLowerCase() ?? "jpg";
			const path = `${session.user.id}/${kind}-${crypto.randomUUID()}.${extension}`;
			const upload = await uploadMedia("verification", path, file, { contentType: file.type });
			if (upload.error || !upload.url) return toast(`Upload failed: ${upload.error?.message ?? "try again"}`);
			const reference = `${$("docType").value}${$("docReference").value.trim() ? ` · ${$("docReference").value.trim()}` : ""}`;
			const { error } = await db.from("verification_requests").insert({
				kind,
				reference,
				document_path: upload.url,
				business_id: kind === "business" ? state$2.business?.id ?? null : null,
				status: "pending"
			});
			if (error) {
				await removeMedia("verification", [upload.url]);
				return toast(error.message);
			}
			$("modalBackdrop").classList.add("hidden");
			toast("Submitted. A moderator will review it.");
			await loadVerification();
		};
	});
}
async function startBusinessVerification() {
	if (!state$2.business) {
		await loadVerification();
		if (!state$2.business) return toast("Create My Business first, then apply for verification.");
	}
	const latest = state$2.requests.find((request) => request.kind === "business" && request.status === "pending");
	if (latest) {
		openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">BUSINESS VERIFICATION</p><h2>In review</h2>
       <p>Your business documents were submitted ${timeAgo(latest.created_at)} and a moderator will review them.</p>
       <p class="tiny-note">Submitting ${esc(latest.reference || "documents")}. Documents stay private.</p>`);
		return;
	}
	openDocumentVerification("business");
}
/** Called after the profile section renders so the badge reflects the flags. */
async function refreshVerificationCard() {
	await loadVerification();
	const profile = state$2.profile;
	const card = $("verificationSummary");
	if (card) if (!profile) card.textContent = "Sign in to verify your account.";
	else card.textContent = `${[
		profile.phone_verified,
		profile.address_verified,
		profile.identity_verified
	].filter(Boolean).length} of 3 personal checks complete${state$2.business ? ` · business: ${state$2.business.verification_status}` : ""}`;
}
var TABS$2 = [
	{
		id: "overview",
		label: "Overview"
	},
	{
		id: "products",
		label: "Products"
	},
	{
		id: "stock",
		label: "Stock"
	},
	{
		id: "sell",
		label: "Sell"
	},
	{
		id: "invoices",
		label: "Invoices"
	},
	{
		id: "receipts",
		label: "Receipts"
	},
	{
		id: "contacts",
		label: "Contacts"
	},
	{
		id: "catalogue",
		label: "Catalogue"
	},
	{
		id: "reports",
		label: "Reports"
	},
	{
		id: "settings",
		label: "Settings"
	}
];
var state$1 = {
	business: null,
	tab: "overview",
	products: [],
	sales: [],
	saleItems: [],
	invoices: [],
	invoiceItems: [],
	movements: [],
	contacts: [],
	contactKind: "all",
	cart: [],
	search: "",
	period: "30",
	draft: null,
	scanning: false,
	scannerStop: null
};
var currency = () => state$1.business?.currency ?? "NGN";
var price = (value) => money(Number(value), currency());
var badgeFor = (status) => {
	const entry = {
		verified: {
			label: "Verified",
			tone: "ok"
		},
		pending: {
			label: "In review",
			tone: "warn"
		},
		rejected: {
			label: "Not verified",
			tone: "bad"
		},
		unverified: {
			label: "Not verified",
			tone: ""
		}
	}[status] ?? {
		label: status,
		tone: ""
	};
	return `<span class="biz-badge ${entry.tone}">${esc(entry.label)}</span>`;
};
var statusBadge = (status) => `<span class="biz-badge ${status === "paid" ? "ok" : status === "void" ? "bad" : status === "sent" ? "warn" : ""}">${esc(status)}</span>`;
async function loadBusiness() {
	const { data: session } = await supabase.auth.getUser();
	if (!session.user) return null;
	const { data, error } = await db.from("businesses").select("*").eq("owner_id", session.user.id).maybeSingle();
	if (error) {
		toast("Business records are unavailable. Apply the database migration first.");
		return null;
	}
	state$1.business = data ?? null;
	return state$1.business;
}
async function loadAll$1() {
	const business = state$1.business;
	if (!business) return;
	const [products, sales, invoices] = await Promise.all([
		db.from("business_products").select("*").eq("business_id", business.id).order("name"),
		db.from("sales").select("*").eq("business_id", business.id).order("created_at", { ascending: false }).limit(200),
		db.from("invoices").select("*").eq("business_id", business.id).order("created_at", { ascending: false }).limit(100)
	]);
	state$1.products = products.data ?? [];
	state$1.sales = sales.data ?? [];
	state$1.invoices = invoices.data ?? [];
	const saleIds = state$1.sales.map((sale) => sale.id);
	state$1.saleItems = saleIds.length ? (await db.from("sale_items").select("*").in("sale_id", saleIds)).data ?? [] : [];
	const invoiceIds = state$1.invoices.map((invoice) => invoice.id);
	state$1.invoiceItems = invoiceIds.length ? (await db.from("invoice_items").select("*").in("invoice_id", invoiceIds)).data ?? [] : [];
	state$1.movements = (await db.from("inventory_movements").select("id,delta,reason,note,created_at").eq("business_id", business.id).order("created_at", { ascending: false }).limit(60)).data ?? [];
	state$1.contacts = (await db.from("business_contacts").select("*").eq("business_id", business.id).order("name")).data ?? [];
}
function closeBusiness() {
	state$1.scannerStop?.();
	state$1.scannerStop = null;
	state$1.scanning = false;
	$("businessScreen")?.classList.add("hidden");
}
async function openBusiness() {
	const business = state$1.business ?? await loadBusiness();
	$("businessScreen")?.classList.remove("hidden");
	if (!business) return renderNoBusiness();
	await loadAll$1();
	state$1.tab = state$1.tab === "invoice-edit" ? "invoices" : state$1.tab;
	render$2();
}
function renderNoBusiness() {
	const body = $("businessBody");
	$("businessTitle").textContent = "My Business";
	$("businessSubtitle").textContent = "Your private shop workspace";
	$("businessTabs").innerHTML = "";
	body.innerHTML = `
    <div class="id-card">
      <div class="id-card-icon"><svg viewBox="0 0 24 24"><path d="M4 9h16l-1.5-4h-13L4 9Z"/><path d="M5 9v10h14V9"/><path d="M9 19v-5h6v5"/></svg></div>
      <h3>Open your business toolkit</h3>
      <p>Products, stock, the scanner, point of sale, invoices, receipts, catalogues and reports. Only you can see these records.</p>
      <button class="button-primary full-width" id="createBusinessButton" type="button">Create my business</button>
    </div>
    <p class="biz-note">A verified business can also publish a map listing and a public catalogue. Verification never makes your stock, invoices or receipts public.</p>`;
	$("createBusinessButton").onclick = () => showBusinessForm();
}
function render$2() {
	const business = state$1.business;
	if (!business) return renderNoBusiness();
	$("businessTitle").textContent = business.name;
	$("businessSubtitle").textContent = `${placeLabel(business.category)} · ${business.is_listed ? "On the map" : "Not on the map"}`;
	$("businessTabs").innerHTML = TABS$2.map((tab) => `<button type="button" class="workspace-tab ${state$1.tab === tab.id || tab.id === "invoices" && state$1.tab === "invoice-edit" ? "selected" : ""}" data-biz-tab="${tab.id}">${tab.label}</button>`).join("");
	$("businessTabs").querySelectorAll("[data-biz-tab]").forEach((button) => {
		button.onclick = () => {
			state$1.tab = button.dataset["bizTab"];
			state$1.scannerStop?.();
			state$1.scannerStop = null;
			state$1.scanning = false;
			render$2();
		};
	});
	const body = $("businessBody");
	body.innerHTML = {
		overview: renderOverview,
		products: renderProducts,
		stock: renderStock,
		sell: renderSell,
		invoices: renderInvoices,
		receipts: renderReceipts,
		contacts: renderContacts,
		catalogue: renderCatalogue,
		reports: renderReports$1,
		settings: renderSettings,
		"invoice-edit": renderInvoiceEditor
	}[state$1.tab]();
	wire$1();
	body.scrollTop = 0;
}
function renderOverview() {
	const business = state$1.business;
	const today = (/* @__PURE__ */ new Date()).toDateString();
	const todaySales = state$1.sales.filter((sale) => new Date(sale.created_at).toDateString() === today);
	const revenue = todaySales.reduce((sum, sale) => sum + Number(sale.total), 0);
	const lowStock = state$1.products.filter((product) => product.stock <= product.low_stock_threshold);
	const stockValue = state$1.products.reduce((sum, product) => sum + product.stock * Number(product.cost_price ?? product.price), 0);
	return `
    <div class="biz-stats">
      <div class="biz-stat"><span>TODAY</span><strong>${price(revenue)}</strong><small>${todaySales.length} ${todaySales.length === 1 ? "sale" : "sales"}</small></div>
      <div class="biz-stat"><span>STOCK VALUE</span><strong>${price(stockValue)}</strong><small>${state$1.products.length} products</small></div>
      <div class="biz-stat"><span>LOW STOCK</span><strong>${lowStock.length}</strong><small>${lowStock.length ? "Needs attention" : "All good"}</small></div>
      <div class="biz-stat"><span>VERIFICATION</span><strong style="font-size:12px">${badgeFor(business.verification_status)}</strong><small>${business.verification_status === "verified" ? "Listing allowed" : "Map listing needs verification"}</small></div>
    </div>
    <div class="settings-card">
      <div class="settings-title">Quick actions</div>
      <div class="biz-toolbar">
        <button type="button" class="button-primary" data-biz-go="sell">New sale</button>
        <button type="button" class="button-secondary" data-biz-go="products">Add product</button>
        <button type="button" class="button-secondary" data-biz-go="invoices">New invoice</button>
      </div>
      <div class="biz-toolbar">
        <button type="button" class="button-secondary" id="overviewScan">Scan a barcode</button>
        <button type="button" class="button-secondary" data-biz-go="catalogue">Catalogue</button>
      </div>
    </div>
    <div class="settings-card">
      <div class="settings-title">Low stock</div>
      ${lowStock.length ? lowStock.slice(0, 6).map((product) => `
        <div class="biz-row">
          <div class="biz-row-main"><strong>${esc(product.name)}</strong><small>${product.stock} left · alert at ${product.low_stock_threshold}</small></div>
          <button type="button" class="connect-button" data-stock-add="${product.id}">Add stock</button>
        </div>`).join("") : `<p class="tiny-note">Nothing is low right now.</p>`}
    </div>
    <div class="settings-card">
      <div class="settings-title">Recent stock activity</div>
      ${state$1.movements.slice(0, 6).map((movement) => `<div class="biz-row"><div class="biz-row-main"><strong>${movement.delta > 0 ? "+" : ""}${movement.delta} units · ${esc(movement.reason)}</strong><small>${esc(movement.note || "No note")} · ${timeAgo(movement.created_at)}</small></div></div>`).join("") || `<p class="tiny-note">Stock movements appear here.</p>`}
    </div>`;
}
function renderProducts() {
	const query = state$1.search.trim().toLowerCase();
	const rows = state$1.products.filter((product) => !query || `${product.name} ${product.sku} ${product.barcode} ${product.category}`.toLowerCase().includes(query));
	return `
    <div class="biz-toolbar">
      <button type="button" class="button-primary" id="newProduct">Add product</button>
      <button type="button" class="button-secondary" id="productScan">Scan barcode</button>
    </div>
    <div class="biz-search"><input id="productSearch" placeholder="Search products, SKU or barcode" value="${esc(state$1.search)}" /></div>
    ${rows.length ? rows.map(productRow).join("") : `<div class="biz-empty"><strong>No products yet</strong><p>Add your first product with a price, barcode and low-stock alert.</p><button class="button-primary" id="emptyAddProduct" type="button">Add product</button></div>`}
    <p class="biz-note">Stock, cost prices and barcodes stay private to your business. Only products you publish appear in a public catalogue.</p>`;
}
function productRow(product) {
	const low = product.stock <= product.low_stock_threshold;
	return `<div class="biz-row">
    ${product.image_path ? `<span class="avatar">${esc(product.name.slice(0, 2).toUpperCase())}</span>` : `<span class="avatar ${product.published ? "" : "amber"}">${esc(product.name.slice(0, 2).toUpperCase())}</span>`}
    <div class="biz-row-main"><strong>${esc(product.name)}</strong><small>${price(product.price)} · ${product.stock} in stock${low ? " · low stock" : ""}${product.barcode ? ` · ${esc(product.barcode)}` : ""}</small></div>
    <div class="biz-row-value">${product.published ? "<span class=\"biz-badge ok\">Listed</span>" : "<span class=\"biz-badge\">Private</span>"}
      <small>${product.sku ? esc(product.sku) : "No SKU"}</small></div>
    <button type="button" class="connect-button" data-product-edit="${product.id}">Edit</button>
  </div>`;
}
function showProductForm(product, presetBarcode = "") {
	const business = state$1.business;
	if (!business) return;
	const editing = Boolean(product);
	openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">${editing ? "EDIT PRODUCT" : "NEW PRODUCT"}</p><h2>${editing ? esc(product.name) : "Add a product"}</h2>
     <form id="productForm">
       <div class="modal-field"><label for="pName">NAME</label><input id="pName" maxlength="120" required value="${esc(product?.name ?? "")}" /></div>
       <div class="biz-field-grid">
         <div class="modal-field"><label for="pPrice">PRICE (${esc(currency())})</label><input id="pPrice" type="number" min="0" step="0.01" required value="${product?.price ?? ""}" /></div>
         <div class="modal-field"><label for="pCost">COST PRICE</label><input id="pCost" type="number" min="0" step="0.01" value="${product?.cost_price ?? ""}" /></div>
         <div class="modal-field"><label for="pStock">STOCK</label><input id="pStock" type="number" min="0" step="1" value="${product?.stock ?? 0}" ${editing ? "disabled" : ""} /></div>
         <div class="modal-field"><label for="pLow">LOW-STOCK ALERT AT</label><input id="pLow" type="number" min="0" step="1" value="${product?.low_stock_threshold ?? 3}" /></div>
         <div class="modal-field"><label for="pSku">SKU</label><input id="pSku" maxlength="40" value="${esc(product?.sku ?? "")}" /></div>
         <div class="modal-field"><label for="pBarcode">BARCODE</label><input id="pBarcode" maxlength="40" inputmode="numeric" value="${esc(product?.barcode ?? presetBarcode)}" /></div>
       </div>
       <div class="modal-field"><label for="pCategory">CATEGORY</label><input id="pCategory" maxlength="60" value="${esc(product?.category ?? "")}" placeholder="e.g. Drinks" /></div>
       <div class="modal-field"><label for="pDescription">DESCRIPTION</label><textarea id="pDescription" maxlength="2000">${esc(product?.description ?? "")}</textarea></div>
       <div class="modal-field"><label for="pVariants">VARIANTS</label><input id="pVariants" maxlength="200" value="${esc(product?.variants ?? "")}" placeholder="e.g. Small, Medium, Large" /></div>
       <div class="modal-field"><label for="pDiscount">DISCOUNT (${esc(currency())})</label><input id="pDiscount" type="number" min="0" step="0.01" value="${product?.discount ?? 0}" /></div>
       <div class="modal-field"><label for="pImage">PRODUCT IMAGE</label><input id="pImage" type="file" accept="image/*" /></div>
       <div class="radio-row"><label class="radio-choice"><input type="checkbox" id="pPublished" ${product?.published ? "checked" : ""} /> Show in public catalogue</label></div>
       <p class="modal-note">A public catalogue shows the name, price, description and image you choose — never stock or cost price.</p>
       <div class="modal-actions">${editing ? "<button class=\"button-secondary\" type=\"button\" id=\"priceHistory\">Price history</button><button class=\"button-secondary danger-action\" type=\"button\" id=\"deleteProduct\">Delete</button>" : ""}<button class="button-primary" type="submit">${editing ? "Save" : "Add product"}</button></div>
     </form>`, () => {
		if (editing) {
			$("priceHistory").onclick = () => void showPriceHistory(product.id);
			$("deleteProduct").onclick = async () => {
				if (!await confirmAction("Delete product", "This removes the product and its stock history link from your catalogue.", "Delete")) return;
				const { error } = await db.from("business_products").delete().eq("id", product.id);
				if (error) return toast(error.message);
				$("modalBackdrop").classList.add("hidden");
				await loadAll$1();
				render$2();
				toast("Product deleted.");
			};
		}
		$("productForm").onsubmit = async (event) => {
			event.preventDefault();
			const imageFile = $("pImage").files?.[0] ?? null;
			let imagePath = product?.image_path ?? null;
			if (imageFile) {
				const path = `${business.id}/${crypto.randomUUID()}.${imageFile.name.split(".").pop() ?? "jpg"}`;
				const upload = await uploadMedia("business-media", path, imageFile, { contentType: imageFile.type });
				if (upload.error || !upload.url) return toast("The image could not be uploaded. Try again or skip it.");
				imagePath = upload.url;
			}
			const payload = {
				business_id: business.id,
				name: $("pName").value.trim(),
				price: Number($("pPrice").value || 0),
				cost_price: $("pCost").value ? Number($("pCost").value) : null,
				low_stock_threshold: Number($("pLow").value || 0),
				sku: $("pSku").value.trim(),
				barcode: $("pBarcode").value.trim(),
				category: $("pCategory").value.trim(),
				description: $("pDescription").value.trim(),
				variants: $("pVariants").value.trim(),
				discount: Number($("pDiscount").value || 0),
				image_path: imagePath,
				published: $("pPublished").checked
			};
			if (editing) {
				const { error } = await db.from("business_products").update(payload).eq("id", product.id);
				if (error) return toast(error.message);
				$("modalBackdrop").classList.add("hidden");
				await loadAll$1();
				render$2();
				toast("Product saved.");
				return;
			}
			const initial = Number($("pStock").value || 0);
			const { data, error } = await db.from("business_products").insert({
				...payload,
				stock: 0
			}).select("id").single();
			if (error) return toast(error.message);
			if (initial > 0) {
				const { error: stockError } = await db.rpc("adjust_stock", {
					_product: data.id,
					_delta: initial,
					_reason: "initial",
					_note: "Opening stock"
				});
				if (stockError) toast(stockError.message);
			}
			$("modalBackdrop").classList.add("hidden");
			await loadAll$1();
			render$2();
			toast("Product added.");
		};
	});
}
function renderStock() {
	const query = state$1.search.trim().toLowerCase();
	const rows = state$1.products.filter((product) => !query || `${product.name} ${product.sku} ${product.barcode}`.toLowerCase().includes(query));
	return `
    <div class="biz-stats">
      <div class="biz-stat"><span>PRODUCTS</span><strong>${state$1.products.length}</strong><small>Tracked in the counter</small></div>
      <div class="biz-stat"><span>UNITS</span><strong>${state$1.products.reduce((sum, product) => sum + product.stock, 0)}</strong><small>Across all products</small></div>
    </div>
    <div class="biz-toolbar">
      <button type="button" class="button-primary" id="stockReceive">Record stock received</button>
      <button type="button" class="button-secondary" id="stockAdjust">Adjust stock</button>
    </div>
    <div class="biz-search"><input id="stockSearch" placeholder="Search the counter" value="${esc(state$1.search)}" /></div>
    ${rows.length ? rows.map((product) => `<div class="biz-row">
      <div class="biz-row-main"><strong>${esc(product.name)}</strong><small>Alert at ${product.low_stock_threshold} · ${product.stock <= product.low_stock_threshold ? "<span class=\"biz-badge warn\">Low</span>" : "Healthy"}</small></div>
      <div class="qty-control"><button type="button" data-stock-minus="${product.id}">−</button><span>${product.stock}</span><button type="button" data-stock-plus="${product.id}">+</button></div>
      <button type="button" class="connect-button" data-stock-history="${product.id}">History</button>
    </div>`).join("") : `<div class="biz-empty"><strong>The counter is empty</strong><p>Add a product first, then record what you receive and sell.</p><button class="button-primary" id="stockAddProduct" type="button">Add product</button></div>`}
    <p class="biz-note">Every change is stored as a movement, so the counter always matches your recorded stock.</p>`;
}
function showStockForm(productId, reason = "received") {
	const products = state$1.products;
	if (!products.length) return toast("Add a product first.");
	openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">STOCK COUNTER</p><h2>${reason === "received" ? "Record stock received" : "Adjust stock"}</h2>
     <form id="stockForm">
       <div class="modal-field"><label for="stockProduct">PRODUCT</label><select id="stockProduct">${products.map((product) => `<option value="${product.id}" ${product.id === productId ? "selected" : ""}>${esc(product.name)} (${product.stock})</option>`).join("")}</select></div>
       <div class="modal-field"><label for="stockDelta">QUANTITY</label><input id="stockDelta" type="number" step="1" required placeholder="Use a minus sign to remove" /></div>
       <div class="modal-field"><label for="stockReason">REASON</label><select id="stockReason">
         <option value="received" ${reason === "received" ? "selected" : ""}>Stock received</option>
         <option value="sold" ${reason === "adjustment" ? "selected" : ""}>Stock sold</option>
         <option value="adjustment">Adjustment / count</option>
         <option value="return">Returned</option>
       </select></div>
       <div class="modal-field"><label for="stockNote">NOTE</label><input id="stockNote" maxlength="200" placeholder="Optional" /></div>
       <div class="modal-actions"><button class="button-primary" type="submit">Save movement</button></div>
     </form>`, () => {
		$("stockForm").onsubmit = async (event) => {
			event.preventDefault();
			const delta = Number($("stockDelta").value);
			if (!delta) return toast("Enter a quantity.");
			const { error } = await db.rpc("adjust_stock", {
				_product: $("stockProduct").value,
				_delta: delta,
				_reason: $("stockReason").value,
				_note: $("stockNote").value.trim()
			});
			if (error) return toast(error.message);
			$("modalBackdrop").classList.add("hidden");
			await loadAll$1();
			render$2();
			toast("Stock updated.");
		};
	});
}
async function showStockHistory(productId) {
	const product = state$1.products.find((row) => row.id === productId);
	const { data } = await db.from("inventory_movements").select("id,delta,reason,note,created_at").eq("product_id", productId).order("created_at", { ascending: false }).limit(40);
	const rows = data ?? [];
	openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">STOCK HISTORY</p><h2>${esc(product?.name ?? "Product")}</h2>
     ${rows.length ? rows.map((row) => `<div class="biz-row"><div class="biz-row-main"><strong>${row.delta > 0 ? "+" : ""}${row.delta} · ${esc(row.reason)}</strong><small>${esc(row.note || "No note")} · ${timeAgo(row.created_at)}</small></div></div>`).join("") : "<p class=\"tiny-note\">No movements recorded yet.</p>"}`);
}
function cartTotals(discount = 0) {
	const subtotal = state$1.cart.reduce((sum, line) => sum + line.quantity * line.unit_price, 0);
	return {
		subtotal,
		total: Math.max(0, subtotal - discount)
	};
}
function renderSell() {
	const query = state$1.search.trim().toLowerCase();
	const rows = state$1.products.filter((product) => !query || `${product.name} ${product.barcode} ${product.sku}`.toLowerCase().includes(query));
	const { subtotal } = cartTotals();
	return `
    <div class="biz-toolbar">
      <button type="button" class="button-primary" id="posScan">Scan to sell</button>
      <button type="button" class="button-secondary" id="posCustom">Custom item</button>
    </div>
    <div class="biz-search"><input id="posSearch" placeholder="Search products or scan a barcode" value="${esc(state$1.search)}" /></div>
    <div class="settings-card">
      <div class="settings-title">Cart · ${state$1.cart.length} ${state$1.cart.length === 1 ? "line" : "lines"}</div>
      ${state$1.cart.length ? state$1.cart.map((line) => `<div class="cart-row">
        <div class="cart-row-main"><strong>${esc(line.name)}</strong><small>${price(line.unit_price)} each</small></div>
        <div class="qty-control"><button type="button" data-cart-minus="${line.key}">−</button><span>${line.quantity}</span><button type="button" data-cart-plus="${line.key}">+</button></div>
        <div class="biz-row-value">${price(line.quantity * line.unit_price)}</div>
        <button type="button" class="connect-button" data-cart-remove="${line.key}">×</button>
      </div>`).join("") : `<p class="tiny-note">Tap a product to add it to the cart.</p>`}
      <div class="biz-total"><span>SUBTOTAL</span>${price(subtotal)}</div>
      ${state$1.cart.length ? `<button type="button" class="button-primary full-width" id="posCheckout">Take payment</button>` : ""}
    </div>
    <div class="settings-card">
      <div class="settings-title">Products</div>
      ${rows.length ? rows.slice(0, 40).map((product) => `<div class="biz-row">
        <div class="biz-row-main"><strong>${esc(product.name)}</strong><small>${price(product.price)} · ${product.stock} in stock</small></div>
        <button type="button" class="connect-button" data-pos-add="${product.id}" ${product.stock <= 0 ? "disabled" : ""}>${product.stock <= 0 ? "Out" : "Add"}</button>
      </div>`).join("") : `<p class="tiny-note">No products match. Add products first, or use a custom item.</p>`}
    </div>
    <p class="biz-note">Completing a sale records the transaction, creates a receipt and deducts stock in one step.</p>`;
}
function addToCart(product) {
	const existing = state$1.cart.find((line) => line.product_id === product.id);
	if (existing) {
		if (existing.quantity + 1 > product.stock) return toast(`Only ${product.stock} left in stock.`);
		existing.quantity += 1;
	} else state$1.cart.push({
		key: crypto.randomUUID(),
		product_id: product.id,
		name: product.name,
		quantity: 1,
		unit_price: Number(product.price)
	});
	render$2();
}
function checkout() {
	const { subtotal } = cartTotals();
	openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">POINT OF SALE</p><h2>Take payment</h2>
     <form id="checkoutForm">
       <div class="modal-field"><label for="coDiscount">DISCOUNT (${esc(currency())})</label><input id="coDiscount" type="number" min="0" step="0.01" value="0" /></div>
       <div class="modal-field"><label for="coMethod">PAYMENT METHOD</label><select id="coMethod"><option value="cash">Cash</option><option value="transfer">Transfer</option><option value="card">Card</option><option value="pos">POS</option><option value="other">Other</option></select></div>
       <div class="modal-field"><label for="coPaid">AMOUNT PAID (${esc(currency())})</label><input id="coPaid" type="number" min="0" step="0.01" value="${subtotal}" /></div>
       <div class="modal-field"><label for="coCustomer">CUSTOMER NAME (OPTIONAL)</label><input id="coCustomer" maxlength="120" /></div>
       <div class="modal-field"><label for="coPhone">CUSTOMER PHONE (OPTIONAL)</label><input id="coPhone" maxlength="30" inputmode="tel" /></div>
       <div class="biz-total"><span>TOTAL</span><strong>${price(subtotal)}</strong></div>
       <div class="modal-actions"><button class="button-primary" type="submit">Complete sale</button></div>
     </form>`, () => {
		const discountInput = $("coDiscount");
		const refresh = () => {
			const total = cartTotals(Number(discountInput.value || 0)).total;
			const node = document.querySelector("#checkoutForm .biz-total strong");
			if (node) node.textContent = price(total);
		};
		discountInput.oninput = refresh;
		$("checkoutForm").onsubmit = async (event) => {
			event.preventDefault();
			const discount = Number($("coDiscount").value || 0);
			const paid = Number($("coPaid").value || 0);
			if (paid < cartTotals(discount).total) return toast("Amount paid is less than the total.");
			const { data, error } = await db.rpc("complete_sale", {
				_business: state$1.business.id,
				_items: state$1.cart.map((line) => ({
					product_id: line.product_id,
					name: line.name,
					quantity: line.quantity,
					unit_price: line.unit_price
				})),
				_discount: discount,
				_tax: 0,
				_paid: paid,
				_payment_method: $("coMethod").value,
				_customer_name: $("coCustomer").value.trim(),
				_customer_phone: $("coPhone").value.trim()
			});
			if (error) return toast(error.message);
			$("modalBackdrop").classList.add("hidden");
			state$1.cart = [];
			await loadAll$1();
			render$2();
			const result = data;
			const sale = state$1.sales.find((row) => row.id === result.sale_id);
			toast(`Sale recorded · ${result.receipt_number}`);
			if (sale) showReceipt({
				sale,
				items: state$1.saleItems.filter((item) => item.sale_id === sale.id)
			});
		};
	});
}
function renderReceipts() {
	return `
    <div class="biz-stats">
      <div class="biz-stat"><span>RECEIPTS</span><strong>${state$1.sales.length}</strong><small>Newest first</small></div>
      <div class="biz-stat"><span>TAKEN</span><strong>${price(state$1.sales.reduce((sum, sale) => sum + Number(sale.total), 0))}</strong><small>All recorded sales</small></div>
    </div>
    ${state$1.sales.length ? state$1.sales.map((sale) => `<div class="biz-row">
      <div class="biz-row-main"><strong>${esc(sale.receipt_number)}</strong><small>${new Date(sale.created_at).toLocaleString()} · ${esc(sale.payment_method)}${sale.customer_name ? ` · ${esc(sale.customer_name)}` : ""}</small></div>
      <div class="biz-row-value">${price(sale.total)}<small>${Number(sale.change_due) > 0 ? `Change ${price(sale.change_due)}` : "No change"}</small></div>
      <button type="button" class="connect-button" data-receipt="${sale.id}">Open</button>
    </div>`).join("") : `<div class="biz-empty"><strong>No receipts yet</strong><p>Complete a sale in the Sell tab and its receipt appears here.</p></div>`}
    <p class="biz-note">Receipts are private. Sharing creates a link only the recipient with that link can open, and you can revoke it.</p>`;
}
function receiptHtml(sale, items) {
	const business = state$1.business;
	return `<div class="invoice-paper" id="receiptPaper">
    <h3>${esc(business.name)}</h3>
    <div class="invoice-meta">${esc(business.address_label || "Community business")}${business.phone ? ` · ${esc(business.phone)}` : ""}</div>
    <div class="invoice-meta">Receipt ${esc(sale.receipt_number)} · ${new Date(sale.created_at).toLocaleString()}</div>
    ${sale.customer_name ? `<div class="invoice-meta">Customer: ${esc(sale.customer_name)}</div>` : ""}
    <table><thead><tr><th>Item</th><th>Qty</th><th>Amount</th></tr></thead><tbody>
      ${items.map((item) => `<tr><td>${esc(item.name)}</td><td>${item.quantity}</td><td>${price(item.line_total)}</td></tr>`).join("")}
    </tbody></table>
    <div class="invoice-meta">Subtotal ${price(sale.subtotal)}${Number(sale.discount) ? ` · Discount ${price(sale.discount)}` : ""}</div>
    <div class="invoice-total"><span>Total</span><span>${price(sale.total)}</span></div>
    <div class="invoice-meta">Paid ${price(sale.paid)} · ${esc(sale.payment_method)}${Number(sale.change_due) ? ` · Change ${price(sale.change_due)}` : ""}</div>
    <div class="invoice-meta">Thank you for shopping with ${esc(business.name)}.</div>
  </div>`;
}
function showReceipt(payload) {
	openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">RECEIPT</p><h2>${esc(payload.sale.receipt_number)}</h2>
     ${receiptHtml(payload.sale, payload.items)}
     <div class="modal-actions">
       <button class="button-secondary" id="receiptPdf">PDF</button>
       <button class="button-secondary" id="receiptPrint">Print</button>
       <button class="button-primary" id="receiptShare">Share</button>
     </div>`, () => {
		$("receiptPdf").onclick = () => void receiptPdf(payload);
		$("receiptPrint").onclick = () => void receiptPdf(payload, true);
		$("receiptShare").onclick = async () => {
			const { data, error } = await db.from("share_links").insert({
				business_id: state$1.business.id,
				kind: "receipt",
				ref_id: payload.sale.id
			}).select("token").single();
			if (error) return toast(error.message);
			const url = `${window.location.origin}/?share=${data.token}`;
			await shareLink(url, `Receipt ${payload.sale.receipt_number}`);
		};
	});
}
async function receiptPdf(payload, print = false) {
	const jsPDF = await loadPdf();
	if (!jsPDF) return;
	const business = state$1.business;
	const doc = new jsPDF({
		unit: "pt",
		format: [320, 600]
	});
	let y = 40;
	doc.setFont("helvetica", "bold");
	doc.setFontSize(14);
	doc.text(business.name, 20, y);
	y += 16;
	doc.setFont("helvetica", "normal");
	doc.setFontSize(8);
	doc.text(business.address_label || "Community business", 20, y);
	y += 11;
	if (business.phone) {
		doc.text(business.phone, 20, y);
		y += 11;
	}
	doc.text(`Receipt ${payload.sale.receipt_number}`, 20, y);
	y += 11;
	doc.text(new Date(payload.sale.created_at).toLocaleString(), 20, y);
	y += 16;
	doc.setFont("helvetica", "bold");
	doc.text("Item", 20, y);
	doc.text("Qty", 210, y, { align: "right" });
	doc.text("Amount", 300, y, { align: "right" });
	y += 8;
	doc.setLineWidth(.5);
	doc.line(20, y, 300, y);
	y += 12;
	doc.setFont("helvetica", "normal");
	for (const item of payload.items) {
		doc.text(String(item.name).slice(0, 34), 20, y);
		doc.text(String(item.quantity), 210, y, { align: "right" });
		doc.text(price(item.line_total), 300, y, { align: "right" });
		y += 12;
	}
	y += 4;
	doc.line(20, y, 300, y);
	y += 14;
	doc.text(`Subtotal ${price(payload.sale.subtotal)}`, 20, y);
	y += 12;
	if (Number(payload.sale.discount)) {
		doc.text(`Discount ${price(payload.sale.discount)}`, 20, y);
		y += 12;
	}
	doc.setFont("helvetica", "bold");
	doc.text(`Total ${price(payload.sale.total)}`, 20, y);
	y += 14;
	doc.setFont("helvetica", "normal");
	doc.text(`Paid ${price(payload.sale.paid)} (${payload.sale.payment_method})`, 20, y);
	y += 12;
	if (Number(payload.sale.change_due)) {
		doc.text(`Change ${price(payload.sale.change_due)}`, 20, y);
		y += 12;
	}
	doc.text("Thank you.", 20, y);
	const blob = doc.output("blob");
	if (print) return printBlob(blob);
	download(blob, `receipt-${payload.sale.receipt_number}.pdf`);
}
function renderInvoices() {
	return `
    <div class="biz-toolbar">
      <button type="button" class="button-primary" id="newInvoice">New invoice</button>
    </div>
    ${state$1.invoices.length ? state$1.invoices.map((invoice) => `<div class="biz-row">
      <div class="biz-row-main"><strong>${esc(invoice.number)} · ${price(invoice.total)}</strong><small>${esc(invoice.customer_name || "No customer")} · ${new Date(invoice.created_at).toLocaleDateString()} ${statusBadge(invoice.status)}</small></div>
      <button type="button" class="connect-button" data-invoice-open="${invoice.id}">Open</button>
    </div>`).join("") : `<div class="biz-empty"><strong>No invoices yet</strong><p>Create one, add items and tax, then share it with the customer.</p><button class="button-primary" id="emptyInvoice" type="button">New invoice</button></div>`}
    <p class="biz-note">Invoices stay private until you share a link or send the PDF. Sharing never publishes an invoice publicly.</p>`;
}
function renderInvoiceEditor() {
	const draft = state$1.draft;
	if (!draft) return `<p class="tiny-note">Start a new invoice.</p>`;
	const subtotal = draft.items.reduce((sum, item) => sum + item.quantity * item.unit_price, 0);
	const discount = Number(draft.invoice.discount ?? 0);
	const taxRate = Number(draft.invoice.tax_rate ?? 0);
	const taxAmount = Math.max(0, (subtotal - discount) * taxRate) / 100;
	const total = Math.max(0, subtotal - discount + taxAmount);
	return `
    <div class="settings-card">
      <div class="settings-title">${draft.invoice.id ? "Edit invoice" : "New invoice"}</div>
      <div class="biz-field-grid">
        <div class="modal-field"><label for="invNumber">NUMBER</label><input id="invNumber" value="${esc(draft.invoice.number ?? "")}" /></div>
        <div class="modal-field"><label for="invStatus">STATUS</label><select id="invStatus">${[
		"draft",
		"sent",
		"paid",
		"void"
	].map((status) => `<option value="${status}" ${draft.invoice.status === status ? "selected" : ""}>${status}</option>`).join("")}</select></div>
        <div class="modal-field"><label for="invCustomer">CUSTOMER</label><input id="invCustomer" maxlength="120" value="${esc(draft.invoice.customer_name ?? "")}" /></div>
        <div class="modal-field"><label for="invPhone">CUSTOMER PHONE</label><input id="invPhone" maxlength="30" value="${esc(draft.invoice.customer_phone ?? "")}" /></div>
        <div class="modal-field"><label for="invDiscount">DISCOUNT (${esc(currency())})</label><input id="invDiscount" type="number" min="0" step="0.01" value="${discount}" /></div>
        <div class="modal-field"><label for="invTax">TAX %</label><input id="invTax" type="number" min="0" max="100" step="0.01" value="${taxRate}" /></div>
      </div>
      <div class="modal-field"><label for="invNote">NOTE</label><textarea id="invNote" maxlength="500">${esc(draft.invoice.note ?? "")}</textarea></div>
      <div class="modal-field"><label for="invDue">DUE DATE</label><input id="invDue" type="date" value="${draft.invoice.due_date ?? ""}" /></div>
    </div>
    <div class="settings-card">
      <div class="settings-title">Items</div>
      ${draft.items.length ? draft.items.map((item, index) => `<div class="cart-row">
        <div class="cart-row-main"><strong>${esc(item.description)}</strong><small>${item.quantity} × ${price(item.unit_price)}</small></div>
        <div class="biz-row-value">${price(item.quantity * item.unit_price)}</div>
        <button type="button" class="connect-button" data-draft-remove="${index}">×</button>
      </div>`).join("") : `<p class="tiny-note">No items yet.</p>`}
      <div class="biz-toolbar" style="margin-top:8px">
        <button type="button" class="button-secondary" id="draftProductItem">Add product</button>
        <button type="button" class="button-secondary" id="draftCustomItem">Custom item</button>
      </div>
    </div>
    <div class="settings-card">
      <div class="biz-row"><div class="biz-row-main"><strong>Subtotal</strong></div><div class="biz-row-value">${price(subtotal)}</div></div>
      <div class="biz-row"><div class="biz-row-main"><strong>Discount</strong></div><div class="biz-row-value">${price(discount)}</div></div>
      <div class="biz-row"><div class="biz-row-main"><strong>Tax (${taxRate}%)</strong></div><div class="biz-row-value">${price(taxAmount)}</div></div>
      <div class="biz-total"><span>TOTAL</span>${price(total)}</div>
    </div>
    <div class="biz-toolbar">
      <button type="button" class="button-secondary" id="invoiceCancel">Cancel</button>
      <button type="button" class="button-primary" id="invoiceSave">Save invoice</button>
    </div>`;
}
async function beginInvoice(invoice) {
	if (!state$1.business) return;
	const items = invoice ? state$1.invoiceItems.filter((item) => item.invoice_id === invoice.id) : [];
	let number = invoice?.number;
	if (!number) {
		const { data } = await db.rpc("next_invoice_number", { _business: state$1.business.id });
		number = typeof data === "string" ? data : `INV-${Date.now()}`;
	}
	state$1.draft = {
		invoice: invoice ? { ...invoice } : {
			number,
			status: "draft",
			discount: 0,
			tax_rate: 0,
			customer_name: "",
			customer_phone: "",
			note: ""
		},
		items: items.map((item) => ({
			description: item.description,
			quantity: Number(item.quantity),
			unit_price: Number(item.unit_price)
		}))
	};
	state$1.tab = "invoice-edit";
	render$2();
}
function captureDraft() {
	const draft = state$1.draft;
	if (!draft) return;
	const field = (id) => $(id);
	draft.invoice.number = field("invNumber")?.value.trim() || draft.invoice.number || "";
	draft.invoice.status = field("invStatus")?.value ?? draft.invoice.status ?? "draft";
	draft.invoice.customer_name = field("invCustomer")?.value.trim() ?? draft.invoice.customer_name ?? "";
	draft.invoice.customer_phone = field("invPhone")?.value.trim() ?? draft.invoice.customer_phone ?? "";
	draft.invoice.discount = Number(field("invDiscount")?.value || 0);
	draft.invoice.tax_rate = Number(field("invTax")?.value || 0);
	draft.invoice.note = field("invNote")?.value ?? draft.invoice.note ?? "";
	draft.invoice.due_date = field("invDue")?.value || null;
}
async function saveInvoice() {
	captureDraft();
	const draft = state$1.draft, business = state$1.business;
	if (!draft || !business) return;
	if (!draft.items.length) return toast("Add at least one item.");
	const subtotal = draft.items.reduce((sum, item) => sum + item.quantity * item.unit_price, 0);
	const discount = Number(draft.invoice.discount ?? 0);
	const taxRate = Number(draft.invoice.tax_rate ?? 0);
	const taxAmount = Math.max(0, (subtotal - discount) * taxRate) / 100;
	const total = Math.max(0, subtotal - discount + taxAmount);
	const payload = {
		business_id: business.id,
		number: draft.invoice.number,
		customer_name: draft.invoice.customer_name ?? "",
		customer_phone: draft.invoice.customer_phone ?? "",
		customer_note: draft.invoice.customer_note ?? "",
		subtotal,
		discount,
		tax_rate: taxRate,
		tax_amount: taxAmount,
		total,
		status: draft.invoice.status ?? "draft",
		note: draft.invoice.note ?? "",
		due_date: draft.invoice.due_date ?? null,
		updated_at: (/* @__PURE__ */ new Date()).toISOString()
	};
	let invoiceId = draft.invoice.id;
	if (invoiceId) {
		const { error } = await db.from("invoices").update(payload).eq("id", invoiceId);
		if (error) return toast(error.message);
		await db.from("invoice_items").delete().eq("invoice_id", invoiceId);
	} else {
		const { data, error } = await db.from("invoices").insert(payload).select("id").single();
		if (error) return toast(error.message);
		invoiceId = data.id;
	}
	const { error: itemsError } = await db.from("invoice_items").insert(draft.items.map((item) => ({
		invoice_id: invoiceId,
		description: item.description,
		quantity: item.quantity,
		unit_price: item.unit_price,
		line_total: item.quantity * item.unit_price
	})));
	if (itemsError) return toast(itemsError.message);
	state$1.draft = null;
	state$1.tab = "invoices";
	await loadAll$1();
	render$2();
	toast("Invoice saved.");
}
function showInvoice(invoice) {
	const items = state$1.invoiceItems.filter((item) => item.invoice_id === invoice.id);
	openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">INVOICE</p><h2>${esc(invoice.number)}</h2>
     ${invoiceHtml(invoice, items)}
     <div class="modal-actions">
       <button class="button-secondary" id="invoiceEdit">Edit</button>
       <button class="button-secondary" id="invoicePdf">PDF</button>
       <button class="button-primary" id="invoiceShare">Share</button>
     </div>`, () => {
		$("invoiceEdit").onclick = () => {
			$("modalBackdrop").classList.add("hidden");
			beginInvoice(invoice);
		};
		$("invoicePdf").onclick = () => void invoicePdf(invoice, items);
		$("invoiceShare").onclick = async () => {
			const { data, error } = await db.from("share_links").insert({
				business_id: state$1.business.id,
				kind: "invoice",
				ref_id: invoice.id
			}).select("token").single();
			if (error) return toast(error.message);
			const url = `${window.location.origin}/?share=${data.token}`;
			await shareLink(url, `Invoice ${invoice.number}`);
		};
	});
}
function invoiceHtml(invoice, items) {
	const business = state$1.business;
	return `<div class="invoice-paper">
    <h3>${esc(business?.name ?? "Business")}</h3>
    <div class="invoice-meta">${esc(business?.address_label || "Community business")}${business?.phone ? ` · ${esc(business.phone)}` : ""}</div>
    <div class="invoice-meta">Invoice ${esc(invoice.number)} · ${new Date(invoice.created_at).toLocaleDateString()} · ${esc(invoice.status)}</div>
    ${invoice.customer_name ? `<div class="invoice-meta">Bill to: ${esc(invoice.customer_name)}${invoice.customer_phone ? ` · ${esc(invoice.customer_phone)}` : ""}</div>` : ""}
    <table><thead><tr><th>Description</th><th>Qty</th><th>Amount</th></tr></thead><tbody>
      ${items.map((item) => `<tr><td>${esc(item.description)}</td><td>${item.quantity}</td><td>${price(item.quantity * item.unit_price)}</td></tr>`).join("")}
    </tbody></table>
    <div class="invoice-meta">Subtotal ${price(invoice.subtotal)}${Number(invoice.discount) ? ` · Discount ${price(invoice.discount)}` : ""}${Number(invoice.tax_amount) ? ` · Tax ${price(invoice.tax_amount)}` : ""}</div>
    <div class="invoice-total"><span>Total</span><span>${price(invoice.total)}</span></div>
    ${invoice.note ? `<div class="invoice-meta">${esc(invoice.note)}</div>` : ""}
  </div>`;
}
async function invoicePdf(invoice, items, print = false) {
	const jsPDF = await loadPdf();
	if (!jsPDF) return;
	const business = state$1.business;
	const doc = new jsPDF({
		unit: "pt",
		format: "a4"
	});
	doc.setFont("helvetica", "bold");
	doc.setFontSize(20);
	doc.text(business.name, 40, 60);
	doc.setFontSize(10);
	doc.setFont("helvetica", "normal");
	doc.text(business.address_label || "Community business", 40, 78);
	if (business.phone) doc.text(business.phone, 40, 92);
	doc.setFontSize(16);
	doc.setFont("helvetica", "bold");
	doc.text("INVOICE", 555, 60, { align: "right" });
	doc.setFontSize(10);
	doc.setFont("helvetica", "normal");
	doc.text(invoice.number, 555, 78, { align: "right" });
	doc.text(new Date(invoice.created_at).toLocaleDateString(), 555, 92, { align: "right" });
	doc.text(`Status: ${invoice.status}`, 555, 106, { align: "right" });
	let y = 140;
	if (invoice.customer_name) {
		doc.text("Bill to", 40, y);
		doc.setFont("helvetica", "bold");
		doc.text(invoice.customer_name, 40, y + 14);
		doc.setFont("helvetica", "normal");
		if (invoice.customer_phone) doc.text(invoice.customer_phone, 40, y + 28);
		y += 46;
	}
	doc.setFont("helvetica", "bold");
	doc.text("Description", 40, y);
	doc.text("Qty", 400, y, { align: "right" });
	doc.text("Unit", 470, y, { align: "right" });
	doc.text("Amount", 555, y, { align: "right" });
	y += 8;
	doc.line(40, y, 555, y);
	y += 16;
	doc.setFont("helvetica", "normal");
	for (const item of items) {
		doc.text(String(item.description).slice(0, 60), 40, y);
		doc.text(String(item.quantity), 400, y, { align: "right" });
		doc.text(price(item.unit_price), 470, y, { align: "right" });
		doc.text(price(item.quantity * item.unit_price), 555, y, { align: "right" });
		y += 16;
		if (y > 720) {
			doc.addPage();
			y = 60;
		}
	}
	doc.line(40, y, 555, y);
	y += 18;
	doc.text(`Subtotal: ${price(invoice.subtotal)}`, 555, y, { align: "right" });
	y += 14;
	if (Number(invoice.discount)) {
		doc.text(`Discount: ${price(invoice.discount)}`, 555, y, { align: "right" });
		y += 14;
	}
	if (Number(invoice.tax_amount)) {
		doc.text(`Tax (${invoice.tax_rate}%): ${price(invoice.tax_amount)}`, 555, y, { align: "right" });
		y += 14;
	}
	doc.setFont("helvetica", "bold");
	doc.setFontSize(12);
	doc.text(`Total: ${price(invoice.total)}`, 555, y + 4, { align: "right" });
	doc.setFont("helvetica", "normal");
	doc.setFontSize(9);
	if (invoice.note) doc.text(invoice.note.slice(0, 400), 40, 780);
	doc.text("Generated by MY STREET", 40, 812);
	const blob = doc.output("blob");
	if (print) return printBlob(blob);
	download(blob, `invoice-${invoice.number}.pdf`);
}
function renderContacts() {
	const kinds = [
		{
			id: "all",
			label: "All"
		},
		{
			id: "customer",
			label: "Customers"
		},
		{
			id: "supplier",
			label: "Suppliers"
		},
		{
			id: "staff",
			label: "Staff"
		}
	];
	const rows = state$1.contacts.filter((contact) => state$1.contactKind === "all" || contact.kind === state$1.contactKind);
	return `
    <div class="discovery-tabs">
      ${kinds.map((kind) => `<button type="button" class="discovery-tab ${state$1.contactKind === kind.id ? "selected" : ""}" data-contact-filter="${kind.id}">${kind.label}</button>`).join("")}
    </div>
    <div class="biz-toolbar"><button type="button" class="button-primary" id="addContact">Add a contact</button></div>
    ${rows.length ? rows.map((contact) => `<div class="biz-row">
      <div class="biz-row-main"><strong>${esc(contact.name)}</strong><small>${esc(contact.kind)}${contact.phone ? ` · ${esc(contact.phone)}` : ""}${contact.email ? ` · ${esc(contact.email)}` : ""}${contact.note ? ` · ${esc(contact.note.slice(0, 80))}` : ""}</small></div>
      <button type="button" class="connect-button" data-contact-edit="${contact.id}">Edit</button>
    </div>`).join("") : `<div class="biz-empty"><strong>No contacts yet</strong><p>Keep customers, suppliers and staff in one private list.</p></div>`}
    <p class="biz-note">Customers, suppliers and staff are private to your business. Nothing here appears publicly.</p>`;
}
function showContactForm(contact) {
	const business = state$1.business;
	if (!business) return;
	const editing = Boolean(contact);
	openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">BUSINESS CONTACT</p><h2>${editing ? esc(contact.name) : "Add a contact"}</h2>
     <form id="contactForm">
       <div class="modal-field"><label for="cKind">TYPE</label><select id="cKind">${[
		["customer", "Customer"],
		["supplier", "Supplier"],
		["staff", "Staff"]
	].map(([id, label]) => `<option value="${id}" ${contact?.kind === id ? "selected" : ""}>${label}</option>`).join("")}</select></div>
       <div class="modal-field"><label for="cName">NAME</label><input id="cName" maxlength="120" required value="${esc(contact?.name ?? "")}" /></div>
       <div class="biz-field-grid">
         <div class="modal-field"><label for="cPhone">PHONE</label><input id="cPhone" maxlength="40" inputmode="tel" value="${esc(contact?.phone ?? "")}" /></div>
         <div class="modal-field"><label for="cEmail">EMAIL</label><input id="cEmail" type="email" maxlength="120" value="${esc(contact?.email ?? "")}" /></div>
       </div>
       <div class="modal-field"><label for="cNote">NOTE</label><input id="cNote" maxlength="200" value="${esc(contact?.note ?? "")}" placeholder="Optional" /></div>
       <p class="modal-note">Only you and your business can see this contact.</p>
       <div class="modal-actions">${editing ? "<button class=\"button-secondary danger-action\" type=\"button\" id=\"deleteContact\">Delete</button>" : ""}<button class="button-primary" type="submit">${editing ? "Save" : "Add contact"}</button></div>
     </form>`, () => {
		if (editing) $("deleteContact").onclick = async () => {
			if (!await confirmAction("Delete contact", "Remove this contact from your business list?", "Delete")) return;
			const { error } = await db.from("business_contacts").delete().eq("id", contact.id);
			if (error) return toast(error.message);
			$("modalBackdrop").classList.add("hidden");
			await loadAll$1();
			render$2();
			toast("Contact deleted.");
		};
		$("contactForm").onsubmit = async (event) => {
			event.preventDefault();
			const payload = {
				business_id: business.id,
				kind: $("cKind").value,
				name: $("cName").value.trim(),
				phone: $("cPhone").value.trim(),
				email: $("cEmail").value.trim(),
				note: $("cNote").value.trim()
			};
			const { error } = editing ? await db.from("business_contacts").update({
				...payload,
				updated_at: (/* @__PURE__ */ new Date()).toISOString()
			}).eq("id", contact.id) : await db.from("business_contacts").insert(payload);
			if (error) return toast(error.message);
			$("modalBackdrop").classList.add("hidden");
			await loadAll$1();
			render$2();
			toast(editing ? "Contact saved." : "Contact added.");
		};
	});
}
async function showPriceHistory(productId) {
	const product = state$1.products.find((row) => row.id === productId);
	const { data, error } = await db.from("product_price_history").select("id,old_price,new_price,changed_at").eq("product_id", productId).order("changed_at", { ascending: false }).limit(50);
	const rows = data ?? [];
	openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">PRICE HISTORY</p><h2>${esc(product?.name ?? "Product")}</h2>
     ${error ? "<p class=\"tiny-note\">Price history is unavailable until the database update is applied.</p>" : rows.length ? rows.map((row) => `<div class="biz-row"><div class="biz-row-main"><strong>${row.old_price == null ? "Opening price" : price(Number(row.old_price))} → ${price(Number(row.new_price))}</strong><small>${new Date(row.changed_at).toLocaleString()}</small></div></div>`).join("") : "<p class=\"tiny-note\">No price changes recorded yet. Every future change is logged here.</p>"}
     <p class="biz-note">Only you can see this history. Cost prices are never included.</p>`);
}
function renderCatalogue() {
	const business = state$1.business;
	const published = state$1.products.filter((product) => product.published);
	const link = `${window.location.origin}/?catalogue=${business.id}`;
	return `
    <div class="biz-stats">
      <div class="biz-stat"><span>PUBLISHED</span><strong>${published.length}</strong><small>${state$1.products.length - published.length} private</small></div>
      <div class="biz-stat"><span>STATE</span><strong style="font-size:12px">${business.catalogue_published ? "<span class=\"biz-badge ok\">Live</span>" : "<span class=\"biz-badge\">Off</span>"}</strong><small>Only you control this</small></div>
    </div>
    <div class="settings-card">
      <div class="settings-title">Catalogue link</div>
      ${business.catalogue_published ? `<div class="share-link-box">${esc(link)}</div>` : `<p class="tiny-note">Publish the catalogue to create a public link.</p>`}
      <div class="biz-toolbar">
        <button type="button" class="button-primary" id="publishCatalogue">${business.catalogue_published ? "Unpublish" : "Publish catalogue"}</button>
        <button type="button" class="button-secondary" id="shareCatalogue" ${business.catalogue_published ? "" : "disabled"}>Share link</button>
      </div>
      <div class="biz-toolbar">
        <button type="button" class="button-secondary" id="cataloguePdf">Download PDF</button>
        <button type="button" class="button-secondary" id="previewCatalogue" ${business.catalogue_published ? "" : "disabled"}>Preview</button>
      </div>
    </div>
    <div class="settings-card">
      <div class="settings-title">Products in the catalogue</div>
      ${state$1.products.length ? state$1.products.map((product) => `<div class="biz-row">
        <div class="biz-row-main"><strong>${esc(product.name)}</strong><small>${price(product.price)}${product.category ? ` · ${esc(product.category)}` : ""}</small></div>
        <label class="radio-choice" style="flex:0 0 auto"><input type="checkbox" data-publish="${product.id}" ${product.published ? "checked" : ""} /> Public</label>
      </div>`).join("") : `<p class="tiny-note">Add products first.</p>`}
    </div>
    <p class="biz-note">The catalogue only shows published products. Stock counts, cost prices and barcodes never appear publicly.</p>`;
}
async function cataloguePdf() {
	const jsPDF = await loadPdf();
	if (!jsPDF) return;
	const business = state$1.business;
	const products = state$1.products.filter((product) => product.published);
	if (!products.length) return toast("Publish at least one product first.");
	const doc = new jsPDF({
		unit: "pt",
		format: "a4"
	});
	doc.setFont("helvetica", "bold");
	doc.setFontSize(22);
	doc.text(business.name, 40, 64);
	doc.setFont("helvetica", "normal");
	doc.setFontSize(10);
	doc.text(business.address_label || "Community business", 40, 82);
	if (business.phone) doc.text(business.phone, 40, 96);
	doc.setFontSize(9);
	doc.text(`Catalogue · ${(/* @__PURE__ */ new Date()).toLocaleDateString()}`, 555, 64, { align: "right" });
	let y = 130;
	for (const product of products) {
		if (y > 720) {
			doc.addPage();
			y = 60;
		}
		doc.setFont("helvetica", "bold");
		doc.setFontSize(11);
		doc.text(product.name.slice(0, 70), 40, y);
		doc.text(price(product.price), 555, y, { align: "right" });
		doc.setFont("helvetica", "normal");
		doc.setFontSize(9);
		let textY = y + 14;
		if (product.category) {
			doc.text(product.category.slice(0, 60), 40, textY);
			textY += 12;
		}
		if (product.description) {
			const lines = doc.splitTextToSize(product.description, 500).slice(0, 4);
			doc.text(lines, 40, textY);
			textY += lines.length * 11;
		}
		doc.setDrawColor(232, 237, 239);
		doc.line(40, textY + 4, 555, textY + 4);
		y = textY + 22;
	}
	doc.setFontSize(8);
	doc.text("Published by the business on MY STREET. Prices and availability are set by the business.", 40, 812);
	download(doc.output("blob"), `catalogue-${business.name.replace(/\W+/g, "-").toLowerCase()}.pdf`);
}
function periodStart(period) {
	const now = Date.now();
	if (period === "today") return new Date((/* @__PURE__ */ new Date()).setHours(0, 0, 0, 0)).getTime();
	if (period === "7") return now - 6048e5;
	if (period === "30") return now - 2592e6;
	return 0;
}
function renderReports$1() {
	const start = periodStart(state$1.period);
	const sales = state$1.sales.filter((sale) => new Date(sale.created_at).getTime() >= start);
	const ids = new Set(sales.map((sale) => sale.id));
	const items = state$1.saleItems.filter((item) => ids.has(item.sale_id));
	const revenue = sales.reduce((sum, sale) => sum + Number(sale.total), 0);
	const units = items.reduce((sum, item) => sum + Number(item.quantity), 0);
	const best = /* @__PURE__ */ new Map();
	for (const item of items) {
		const entry = best.get(item.name) ?? {
			quantity: 0,
			revenue: 0
		};
		entry.quantity += Number(item.quantity);
		entry.revenue += Number(item.line_total);
		best.set(item.name, entry);
	}
	const top = [...best.entries()].sort((a, b) => b[1].quantity - a[1].quantity).slice(0, 8);
	const lowStock = state$1.products.filter((product) => product.stock <= product.low_stock_threshold);
	return `
    <div class="discovery-tabs" id="reportTabs">
      ${[
		["today", "Today"],
		["7", "7 days"],
		["30", "30 days"],
		["all", "All time"]
	].map(([id, label]) => `<button type="button" class="discovery-tab ${state$1.period === id ? "selected" : ""}" data-period="${id}">${label}</button>`).join("")}
    </div>
    <div class="biz-stats">
      <div class="biz-stat"><span>REVENUE</span><strong>${price(revenue)}</strong><small>${sales.length} transactions</small></div>
      <div class="biz-stat"><span>ITEMS SOLD</span><strong>${units}</strong><small>${items.length} lines</small></div>
      <div class="biz-stat"><span>AVERAGE SALE</span><strong>${price(sales.length ? revenue / sales.length : 0)}</strong><small>Per transaction</small></div>
      <div class="biz-stat"><span>LOW STOCK</span><strong>${lowStock.length}</strong><small>Products to restock</small></div>
    </div>
    <div class="settings-card">
      <div class="settings-title">Best sellers</div>
      ${top.length ? `<table class="data-table"><thead><tr><th>Product</th><th>Units</th><th>Revenue</th></tr></thead><tbody>${top.map(([name, entry]) => `<tr><td>${esc(name)}</td><td>${entry.quantity}</td><td>${price(entry.revenue)}</td></tr>`).join("")}</tbody></table>` : `<p class="tiny-note">No sales in this period.</p>`}
    </div>
    <div class="settings-card">
      <div class="settings-title">Recent transactions</div>
      ${sales.slice(0, 10).map((sale) => `<div class="biz-row"><div class="biz-row-main"><strong>${esc(sale.receipt_number)}</strong><small>${new Date(sale.created_at).toLocaleString()} · ${esc(sale.payment_method)}</small></div><div class="biz-row-value">${price(sale.total)}</div></div>`).join("") || `<p class="tiny-note">Nothing recorded in this period.</p>`}
    </div>
    <div class="settings-card">
      <div class="settings-title">Inventory</div>
      ${state$1.products.length ? `<table class="data-table"><thead><tr><th>Product</th><th>Stock</th><th>Value</th></tr></thead><tbody>${state$1.products.slice(0, 20).map((product) => `<tr><td>${esc(product.name)}</td><td>${product.stock}${product.stock <= product.low_stock_threshold ? " ⚠" : ""}</td><td>${price(product.stock * Number(product.cost_price ?? product.price))}</td></tr>`).join("")}</tbody></table>` : `<p class="tiny-note">Add products to see inventory value.</p>`}
    </div>
    <p class="biz-note">Every number above comes from your recorded sales and stock. Nothing is estimated.</p>`;
}
function renderSettings() {
	const business = state$1.business;
	return `
    <div class="settings-card">
      <div class="settings-title">Business profile</div>
      <div class="biz-row"><div class="biz-row-main"><strong>${esc(business.name)}</strong><small>${esc(placeLabel(business.category))} · ${esc(business.address_label || "No location label")}</small></div><button type="button" class="connect-button" id="editBusiness">Edit</button></div>
      <div class="biz-row"><div class="biz-row-main"><strong>Verification</strong><small>${business.verification_status === "verified" ? "Verified business" : "Not verified yet"}</small></div>${badgeFor(business.verification_status)}</div>
      ${business.verification_status !== "verified" ? `<button type="button" class="button-secondary full-width" id="businessVerify">${business.verification_status === "pending" ? "Verification in review" : "Apply for business verification"}</button>` : ""}
    </div>
    <div class="settings-card">
      <div class="settings-title">Map listing</div>
      <div class="setting-row">
        <div class="setting-icon mint"><svg viewBox="0 0 24 24"><path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/></svg></div>
        <div><strong>Show on the community map</strong><span>A one-time 500-coin fee lists your public business details.</span></div>
        <span class="check-mark">${business.is_listed ? "Listed" : "Not listed"}</span>
      </div>
      <button type="button" class="button-secondary full-width" id="buyMapListing" ${business.is_listed || business.verification_status !== "verified" ? "disabled" : ""}>${business.is_listed ? "Already on the map" : "List on the map — 500 coins"}</button>
      <p class="biz-note">Private stock, invoices, receipts and reports are never part of the map listing.</p>
    </div>
    <div class="settings-card">
      <div class="settings-title">Fees &amp; promotion</div>
      <div class="setting-row">
        <div><strong>Business verification</strong><span>2,000 coins, one-time. Opens a verification request for review.</span></div>
        ${badgeFor(business.verification_status)}
      </div>
      <button type="button" class="button-secondary full-width" id="payVerification" ${business.verification_status === "verified" || business.verification_status === "pending" ? "disabled" : ""}>Pay 2,000 coins for verification</button>
      <div class="setting-row" style="margin-top:12px">
        <div><strong>Pin a group</strong><span>20 coins per day, up to 30 days. Verified businesses only.</span></div>
      </div>
      <button type="button" class="button-secondary full-width" id="buyPin" ${business.verification_status === "verified" ? "" : "disabled"}>Pin a group</button>
      <div class="setting-row" style="margin-top:12px">
        <div><strong>Sponsor My Street</strong><span>5,000 coins for 365 days. Three slots exist on the platform.</span></div>
      </div>
      <button type="button" class="button-secondary full-width" id="buySponsorship" ${business.verification_status === "verified" ? "" : "disabled"}>Become a sponsor — 5,000 coins</button>
      <p class="biz-note">Fees are paid from your wallet. The ledger records every payment; nothing is charged twice.</p>
    </div>
    <div class="settings-card">
      <div class="settings-title">Store details</div>
      <p class="tiny-note">Currency ${esc(business.currency)}. Contact details published with the listing: phone ${business.phone ? "yes" : "not set"}.</p>
      <button type="button" class="button-secondary full-width" id="editBusiness2">Update contact and hours</button>
    </div>
    <div class="settings-card">
      <div class="settings-title">Data</div>
      <p class="tiny-note">Deleting your business removes its products, stock history, invoices and receipts.</p>
      <button type="button" class="button-secondary full-width danger-action" id="deleteBusiness">Delete business</button>
    </div>`;
}
async function showPinForm() {
	const business = state$1.business;
	if (!business) return;
	const { data, error } = await db.from("groups").select("id,name,state_name").eq("status", "approved").order("name").limit(100);
	if (error) return toast(error.message);
	const groups = data ?? [];
	if (!groups.length) return toast("No approved groups to pin yet.");
	openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">PROMOTION</p><h2>Pin a group</h2>
     <p class="tiny-note">20 coins per day. The pin runs for the number of days you choose, up to 30.</p>
     <div class="modal-field"><label for="pinGroup">GROUP</label>
       <select id="pinGroup">${groups.map((group) => `<option value="${esc(group.id)}">${esc(group.name)}${group.state_name ? ` · ${esc(group.state_name)}` : ""}</option>`).join("")}</select></div>
     <div class="modal-field"><label for="pinDays">DAYS (1–30)</label><input id="pinDays" type="number" min="1" max="30" value="7" /></div>
     <p class="modal-note" id="pinCost">7 days cost 140 coins.</p>
     <div class="modal-actions"><button class="button-secondary" id="pinCancel">Cancel</button><button class="button-primary" id="pinSubmit">Pay and pin</button></div>`, () => {
		const days = $("pinDays");
		const cost = $("pinCost");
		const update = () => {
			const value = Number(days.value);
			cost.textContent = Number.isFinite(value) && value >= 1 && value <= 30 ? `${value} ${value === 1 ? "day costs" : "days cost"} ${value * 20} coins.` : "Choose between 1 and 30 days.";
		};
		days.oninput = update;
		update();
		$("pinCancel").onclick = () => $("modalBackdrop").classList.add("hidden");
		$("pinSubmit").onclick = async () => {
			const value = Number(days.value);
			if (!Number.isFinite(value) || value < 1 || value > 30) return toast("Choose between 1 and 30 days.");
			const button = $("pinSubmit");
			button.disabled = true;
			button.textContent = "Pinning…";
			const { error: pinError } = await db.rpc("buy_group_pin", {
				_business: business.id,
				_group: $("pinGroup").value,
				_days: value
			});
			button.disabled = false;
			button.textContent = "Pay and pin";
			if (pinError) return toast(pinError.message);
			$("modalBackdrop").classList.add("hidden");
			toast(`Group pinned for ${value} ${value === 1 ? "day" : "days"} for ${value * 20} coins.`);
			render$2();
		};
	});
}
function showBusinessForm(existing) {
	const editing = Boolean(existing);
	const business = existing ?? state$1.business;
	openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">MY BUSINESS</p><h2>${editing ? "Edit business" : "Create your business"}</h2>
     <form id="businessForm">
       <div class="modal-field"><label for="bName">BUSINESS NAME</label><input id="bName" maxlength="100" required value="${esc(business?.name ?? "")}" /></div>
       <div class="modal-field"><label for="bCategory">CATEGORY</label><select id="bCategory">${PLACE_CATEGORIES.filter((category) => category.id !== "all").map((category) => `<option value="${category.id}" ${business?.category === category.id ? "selected" : ""}>${category.label}</option>`).join("")}</select></div>
       <div class="modal-field"><label for="bDescription">DESCRIPTION</label><textarea id="bDescription" maxlength="2000">${esc(business?.description ?? "")}</textarea></div>
       <div class="modal-field"><label for="bPhone">PUBLIC PHONE</label><input id="bPhone" maxlength="30" inputmode="tel" value="${esc(business?.phone ?? "")}" /></div>
       <div class="modal-field"><label for="bEmail">EMAIL</label><input id="bEmail" type="email" maxlength="120" value="${esc(business?.email ?? "")}" /></div>
       <div class="modal-field"><label for="bAddress">AREA (NO HOUSE NUMBER)</label><input id="bAddress" maxlength="160" value="${esc(business?.address_label ?? "")}" placeholder="e.g. Etembe Street, Calabar South" /></div>
       <div class="modal-field"><label for="bHours">OPENING HOURS</label><input id="bHours" maxlength="160" value="${esc(business?.hours ?? "")}" /></div>
       <div class="modal-field"><label for="bCurrency">CURRENCY</label><input id="bCurrency" maxlength="3" value="${esc(business?.currency ?? "NGN")}" /></div>
       <div class="biz-toolbar"><button type="button" class="button-secondary" id="bLocate">Use my location for the pin</button></div>
       <div class="modal-field"><label for="bCoords">PIN (OPTIONAL)</label><input id="bCoords" placeholder="latitude, longitude" value="${business?.latitude != null && business?.longitude != null ? `${business.latitude}, ${business.longitude}` : ""}" /></div>
       <p class="modal-note">Never publish a private home address. Your exact location is not shown to customers.</p>
       <div class="modal-actions"><button class="button-primary" type="submit">${editing ? "Save" : "Create business"}</button></div>
     </form>`, () => {
		$("bLocate").onclick = () => {
			if (!navigator.geolocation) return toast("This device cannot share a location.");
			navigator.geolocation.getCurrentPosition((position) => {
				$("bCoords").value = `${position.coords.latitude.toFixed(6)}, ${position.coords.longitude.toFixed(6)}`;
				toast("Pin set from your location.");
			}, () => toast("Location was not shared."));
		};
		$("businessForm").onsubmit = async (event) => {
			event.preventDefault();
			const coords = $("bCoords").value.split(",").map((part) => Number(part.trim()));
			const payload = {
				name: $("bName").value.trim(),
				category: $("bCategory").value,
				description: $("bDescription").value.trim(),
				phone: $("bPhone").value.trim(),
				email: $("bEmail").value.trim(),
				address_label: $("bAddress").value.trim(),
				hours: $("bHours").value.trim(),
				currency: ($("bCurrency").value.trim() || "NGN").toUpperCase(),
				latitude: coords.length === 2 && Number.isFinite(coords[0]) ? coords[0] : null,
				longitude: coords.length === 2 && Number.isFinite(coords[1]) ? coords[1] : null
			};
			if (editing) {
				const { error } = await db.from("businesses").update(payload).eq("id", business.id);
				if (error) return toast(error.message);
				await loadBusiness();
				$("modalBackdrop").classList.add("hidden");
				render$2();
				toast("Business updated.");
				return;
			}
			const { data: session } = await supabase.auth.getUser();
			const { error } = await db.from("businesses").insert({
				...payload,
				owner_id: session.user?.id
			}).select("id").single();
			if (error) return toast(error.message);
			await loadBusiness();
			$("modalBackdrop").classList.add("hidden");
			await loadAll$1();
			state$1.tab = "overview";
			render$2();
			toast("Business created.");
		};
	});
}
async function openScanner(onCode) {
	const cameraAvailable = Boolean(navigator.mediaDevices?.getUserMedia);
	openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">SCANNER</p><h2>Scan barcode or QR</h2>
     <div id="scanHolder"></div>
     <p class="tiny-note" id="scanStatus">${cameraAvailable ? "Point the camera at the barcode." : "This device has no camera scanner. Type the code below."}</p>
     <div class="biz-search"><input id="manualCode" placeholder="Enter barcode or QR value" inputmode="numeric" /></div>
     <div class="modal-actions"><button class="button-secondary" id="scanStop">Stop camera</button><button class="button-primary" id="manualLookup">Use this code</button></div>`, () => {
		const holder = $("scanHolder");
		const status = $("scanStatus");
		state$1.scannerStop?.();
		state$1.scannerStop = null;
		if (cameraAvailable) {
			holder.innerHTML = `<div class="scan-frame"><video id="scanVideo" muted playsinline></video><div class="scan-line"></div><div class="scan-hint">Scanning…</div></div>`;
			(async () => {
				try {
					const { BrowserMultiFormatReader } = await import("../_libs/ts-custom-error+zxing__library.mjs").then((n) => n.t);
					const reader = new BrowserMultiFormatReader(void 0, 250);
					const video = $("scanVideo");
					let handled = false;
					const controls = await reader.decodeFromVideoDevice(null, video, (result) => {
						if (!result || handled) return;
						handled = true;
						const text = result.getText().trim();
						state$1.scannerStop?.();
						state$1.scannerStop = null;
						$("modalBackdrop").classList.add("hidden");
						if (text) onCode(text);
					});
					state$1.scannerStop = () => {
						try {
							controls?.stop?.();
						} catch {}
						try {
							reader.reset();
						} catch {}
						if (video.srcObject instanceof MediaStream) video.srcObject.getTracks().forEach((track) => track.stop());
					};
				} catch (err) {
					status.textContent = `Camera scanning is unavailable (${err instanceof Error ? err.message : "permission denied"}). Type the code instead.`;
				}
			})();
		}
		$("modalClosePlaceholder")?.addEventListener("click", () => state$1.scannerStop?.());
		$("manualLookup").onclick = () => {
			const code = $("manualCode").value.trim();
			if (!code) return toast("Enter a code.");
			state$1.scannerStop?.();
			state$1.scannerStop = null;
			$("modalBackdrop").classList.add("hidden");
			onCode(code);
		};
		$("scanStop").onclick = () => {
			state$1.scannerStop?.();
			state$1.scannerStop = null;
			status.textContent = "Camera stopped. You can still type the code.";
		};
	});
}
async function lookupBarcode(code) {
	try {
		const res = await fetch(`https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=product_name,brands,quantity,categories,image_front_small_url`, { headers: { Accept: "application/json" } });
		if (!res.ok) return null;
		const body = await res.json();
		if (body.status !== 1 || !body.product) return null;
		return {
			found: true,
			name: body.product.product_name ?? "",
			brand: body.product.brands ?? "",
			quantity: body.product.quantity ?? "",
			categories: body.product.categories ?? "",
			image: body.product.image_front_small_url ?? "",
			source: "Open Food Facts (community database)"
		};
	} catch {
		return null;
	}
}
function showLookup(code) {
	(async () => {
		toast("Looking up this barcode…");
		const result = await lookupBarcode(code);
		const existing = state$1.products.find((product) => product.barcode === code);
		const discrepancy = Boolean(result?.name && existing?.name && !existing.name.toLowerCase().includes(result.name.toLowerCase().slice(0, 6)));
		openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">PRODUCT LOOKUP</p><h2>${esc(code)}</h2>
       ${result ? `<div class="map-place-row">
         ${result.image ? `<img class="map-place-photo" src="${esc(result.image)}" alt="${esc(result.name)}" />` : "<span class=\"avatar blue\">?</span>"}
         <div class="map-item-copy"><strong>${esc(result.name || "Unnamed product")}</strong><small>${esc([
			result.brand,
			result.quantity,
			result.categories
		].filter(Boolean).join(" · ") || "No extra details")}</small></div>
       </div>` : `<p class="tiny-note">No reliable match in the open product database. That does not mean the product is fake — it may simply not be listed.</p>`}
       <div class="biz-row"><div class="biz-row-main"><strong>Result basis</strong><small>${result ? `Database match from ${esc(result.source)}. Community-contributed data, not manufacturer-confirmed.` : "No reliable match."}</small></div><span class="biz-badge ${result ? "ok" : "warn"}">${result ? "Information matched" : "No match"}</span></div>
       ${existing ? `<div class="biz-row"><div class="biz-row-main"><strong>In your catalogue</strong><small>${esc(existing.name)} · ${price(existing.price)} · ${existing.stock} in stock</small></div><span class="biz-badge ${discrepancy ? "bad" : "ok"}">${discrepancy ? "Potential discrepancy" : "Matches your record"}</span></div>` : ""}
       ${discrepancy ? `<p class="tiny-note">The database name differs from your product record. Check the packaging before recording a price; a barcode alone cannot prove a product is genuine.</p>` : ""}
       <div class="modal-actions">
         <button class="button-secondary" id="lookupExisting">${existing ? "Edit product" : "Add as product"}</button>
         <button class="button-primary" id="lookupPrice">${existing ? "Update price" : "Record price"}</button>
       </div>`, () => {
			const openForm = () => {
				$("modalBackdrop").classList.add("hidden");
				if (existing) showProductForm(existing);
				else showProductForm(void 0, code);
			};
			$("lookupExisting").onclick = openForm;
			$("lookupPrice").onclick = () => {
				$("modalBackdrop").classList.add("hidden");
				if (existing) openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">PRICE RECORD</p><h2>${esc(existing.name)}</h2>
               <form id="priceForm"><div class="modal-field"><label for="newPrice">NEW PRICE (${esc(currency())})</label><input id="newPrice" type="number" min="0" step="0.01" required value="${existing.price}" /></div>
               <div class="modal-actions"><button class="button-primary" type="submit">Save price</button></div></form>`, () => {
					$("priceForm").onsubmit = async (event) => {
						event.preventDefault();
						const { error } = await db.from("business_products").update({ price: Number($("newPrice").value || 0) }).eq("id", existing.id);
						if (error) return toast(error.message);
						$("modalBackdrop").classList.add("hidden");
						await loadAll$1();
						render$2();
						toast("Price updated.");
					};
				});
				else openForm();
			};
		});
	})();
}
function wire$1() {
	const body = $("businessBody");
	body.querySelectorAll("[data-biz-go]").forEach((button) => {
		button.onclick = () => {
			state$1.tab = button.dataset["bizGo"];
			render$2();
		};
	});
	body.querySelectorAll("[data-contact-filter]").forEach((button) => {
		button.onclick = () => {
			state$1.contactKind = button.dataset["contactFilter"];
			render$2();
		};
	});
	$("addContact")?.addEventListener("click", () => showContactForm());
	body.querySelectorAll("[data-contact-edit]").forEach((button) => {
		button.onclick = () => {
			const contact = state$1.contacts.find((row) => row.id === button.dataset["contactEdit"]);
			if (contact) showContactForm(contact);
		};
	});
	$("newProduct")?.addEventListener("click", () => showProductForm());
	$("emptyAddProduct")?.addEventListener("click", () => showProductForm());
	$("stockAddProduct")?.addEventListener("click", () => showProductForm());
	$("productScan")?.addEventListener("click", () => void openScanner((code) => showLookup(code)));
	$("overviewScan")?.addEventListener("click", () => void openScanner((code) => showLookup(code)));
	$("posScan")?.addEventListener("click", () => void openScanner((code) => {
		const product = state$1.products.find((row) => row.barcode === code);
		if (product) addToCart(product);
		else showLookup(code);
	}));
	$("stockReceive")?.addEventListener("click", () => showStockForm(void 0, "received"));
	$("stockAdjust")?.addEventListener("click", () => showStockForm(void 0, "adjustment"));
	const search = $("productSearch") ?? $("stockSearch") ?? $("posSearch");
	if (search) search.oninput = () => {
		state$1.search = search.value;
		const focusId = search.id;
		render$2();
		const next = $(focusId);
		if (next) {
			next.focus();
			next.setSelectionRange(next.value.length, next.value.length);
		}
	};
	body.querySelectorAll("[data-product-edit]").forEach((button) => {
		button.onclick = () => {
			const product = state$1.products.find((row) => row.id === button.dataset["productEdit"]);
			if (product) showProductForm(product);
		};
	});
	body.querySelectorAll("[data-stock-add]").forEach((button) => {
		button.onclick = () => showStockForm(button.dataset["stockAdd"], "received");
	});
	body.querySelectorAll("[data-stock-plus]").forEach((button) => {
		button.onclick = () => void quickStock(button.dataset["stockPlus"], 1);
	});
	body.querySelectorAll("[data-stock-minus]").forEach((button) => {
		button.onclick = () => void quickStock(button.dataset["stockMinus"], -1);
	});
	body.querySelectorAll("[data-stock-history]").forEach((button) => {
		button.onclick = () => void showStockHistory(button.dataset["stockHistory"]);
	});
	body.querySelectorAll("[data-pos-add]").forEach((button) => {
		button.onclick = () => {
			const product = state$1.products.find((row) => row.id === button.dataset["posAdd"]);
			if (product) addToCart(product);
		};
	});
	body.querySelectorAll("[data-cart-plus]").forEach((button) => {
		button.onclick = () => {
			const line = state$1.cart.find((row) => row.key === button.dataset["cartPlus"]);
			if (!line) return;
			const product = state$1.products.find((row) => row.id === line.product_id);
			if (product && line.quantity + 1 > product.stock) return toast(`Only ${product.stock} left.`);
			line.quantity += 1;
			render$2();
		};
	});
	body.querySelectorAll("[data-cart-minus]").forEach((button) => {
		button.onclick = () => {
			const line = state$1.cart.find((row) => row.key === button.dataset["cartMinus"]);
			if (!line) return;
			line.quantity -= 1;
			if (line.quantity <= 0) state$1.cart = state$1.cart.filter((row) => row.key !== line.key);
			render$2();
		};
	});
	body.querySelectorAll("[data-cart-remove]").forEach((button) => {
		button.onclick = () => {
			state$1.cart = state$1.cart.filter((row) => row.key !== button.dataset["cartRemove"]);
			render$2();
		};
	});
	$("posCheckout")?.addEventListener("click", () => checkout());
	$("posCustom")?.addEventListener("click", () => {
		openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">CUSTOM ITEM</p><h2>Add an item</h2>
       <form id="customForm"><div class="modal-field"><label for="customName">DESCRIPTION</label><input id="customName" maxlength="120" required /></div>
       <div class="biz-field-grid"><div class="modal-field"><label for="customQty">QUANTITY</label><input id="customQty" type="number" min="1" step="1" value="1" required /></div>
       <div class="modal-field"><label for="customPrice">PRICE</label><input id="customPrice" type="number" min="0" step="0.01" required /></div></div>
       <div class="modal-actions"><button class="button-primary" type="submit">Add to cart</button></div></form>`, () => {
			$("customForm").onsubmit = (event) => {
				event.preventDefault();
				state$1.cart.push({
					key: crypto.randomUUID(),
					product_id: null,
					name: $("customName").value.trim(),
					quantity: Math.max(1, Number($("customQty").value || 1)),
					unit_price: Math.max(0, Number($("customPrice").value || 0))
				});
				$("modalBackdrop").classList.add("hidden");
				render$2();
			};
		});
	});
	body.querySelectorAll("[data-receipt]").forEach((button) => {
		button.onclick = () => {
			const sale = state$1.sales.find((row) => row.id === button.dataset["receipt"]);
			if (sale) showReceipt({
				sale,
				items: state$1.saleItems.filter((item) => item.sale_id === sale.id)
			});
		};
	});
	$("newInvoice")?.addEventListener("click", () => void beginInvoice());
	$("emptyInvoice")?.addEventListener("click", () => void beginInvoice());
	body.querySelectorAll("[data-invoice-open]").forEach((button) => {
		button.onclick = () => {
			const invoice = state$1.invoices.find((row) => row.id === button.dataset["invoiceOpen"]);
			if (invoice) showInvoice(invoice);
		};
	});
	body.querySelectorAll("[data-period]").forEach((button) => {
		button.onclick = () => {
			state$1.period = button.dataset["period"];
			render$2();
		};
	});
	body.querySelectorAll("[data-publish]").forEach((checkbox) => {
		checkbox.onchange = async () => {
			const { error } = await db.from("business_products").update({ published: checkbox.checked }).eq("id", checkbox.dataset["publish"]);
			if (error) return toast(error.message);
			await loadAll$1();
			render$2();
			toast(checkbox.checked ? "Product is in the catalogue." : "Product removed from the catalogue.");
		};
	});
	$("publishCatalogue")?.addEventListener("click", async () => {
		const next = !state$1.business.catalogue_published;
		if (next && !state$1.products.some((product) => product.published)) return toast("Publish at least one product first.");
		const { error } = await db.from("businesses").update({ catalogue_published: next }).eq("id", state$1.business.id);
		if (error) return toast(error.message);
		await loadBusiness();
		render$2();
		toast(next ? "Catalogue is live." : "Catalogue unpublished.");
	});
	$("shareCatalogue")?.addEventListener("click", () => {
		shareLink(`${window.location.origin}/?catalogue=${state$1.business.id}`, `${state$1.business.name} catalogue`);
	});
	$("previewCatalogue")?.addEventListener("click", () => void showPublicCatalogue(state$1.business.id));
	$("cataloguePdf")?.addEventListener("click", () => void cataloguePdf());
	$("editBusiness")?.addEventListener("click", () => showBusinessForm(state$1.business));
	$("editBusiness2")?.addEventListener("click", () => showBusinessForm(state$1.business));
	$("businessVerify")?.addEventListener("click", () => startBusinessVerification());
	$("buyMapListing")?.addEventListener("click", async () => {
		if (!await confirmAction("List on the map", "This charges 500 coins from your wallet and lists your public business details.", "Pay 500 coins")) return;
		const { error } = await db.rpc("buy_map_listing", { _business: state$1.business.id });
		if (error) return toast(error.message);
		await loadBusiness();
		render$2();
		toast("Your business is on the map.");
	});
	$("payVerification")?.addEventListener("click", async () => {
		if (!await confirmAction("Business verification", "This charges 2,000 coins and opens a verification request. An administrator reviews it before you become verified.", "Pay 2,000 coins")) return;
		const { error } = await db.rpc("pay_business_verification", { _business: state$1.business.id });
		if (error) return toast(error.message);
		await loadBusiness();
		render$2();
		toast("Verification fee paid. Your request is in review.");
	});
	$("buyPin")?.addEventListener("click", () => void showPinForm());
	$("buySponsorship")?.addEventListener("click", async () => {
		if (!await confirmAction("Sponsor My Street", "This charges 5,000 coins and marks your business as a gold sponsor for 365 days.", "Pay 5,000 coins")) return;
		const { error } = await db.rpc("buy_sponsorship", { _business: state$1.business.id });
		if (error) return toast(error.message);
		render$2();
		toast("Sponsorship active for 365 days.");
	});
	$("deleteBusiness")?.addEventListener("click", async () => {
		if (!await confirmAction("Delete business", "This removes the business, its products, stock history, invoices and receipts.", "Delete everything")) return;
		const { error } = await db.from("businesses").delete().eq("id", state$1.business.id);
		if (error) return toast(error.message);
		state$1.business = null;
		state$1.products = [];
		state$1.sales = [];
		state$1.invoices = [];
		state$1.cart = [];
		render$2();
		toast("Business deleted.");
	});
	if (state$1.tab === "invoice-edit") {
		body.querySelectorAll("input, select, textarea").forEach((field) => {
			field.addEventListener("change", () => captureDraft());
		});
		body.querySelectorAll("[data-draft-remove]").forEach((button) => {
			button.onclick = () => {
				captureDraft();
				state$1.draft.items.splice(Number(button.dataset["draftRemove"]), 1);
				render$2();
			};
		});
		$("draftProductItem")?.addEventListener("click", () => {
			captureDraft();
			openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">INVOICE ITEM</p><h2>Add a product</h2>
         ${state$1.products.length ? state$1.products.map((product) => `<div class="biz-row"><div class="biz-row-main"><strong>${esc(product.name)}</strong><small>${price(product.price)}</small></div><button type="button" class="connect-button" data-add-item="${product.id}">Add</button></div>`).join("") : "<p class=\"tiny-note\">No products yet.</p>"}`, () => {
				$("modalCard").querySelectorAll("[data-add-item]").forEach((button) => {
					button.onclick = () => {
						const product = state$1.products.find((row) => row.id === button.dataset["addItem"]);
						if (!product) return;
						state$1.draft.items.push({
							description: product.name,
							quantity: 1,
							unit_price: Number(product.price)
						});
						$("modalBackdrop").classList.add("hidden");
						render$2();
					};
				});
			});
		});
		$("draftCustomItem")?.addEventListener("click", () => {
			captureDraft();
			openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">INVOICE ITEM</p><h2>Custom item</h2>
         <form id="invoiceItemForm"><div class="modal-field"><label for="itemDesc">DESCRIPTION</label><input id="itemDesc" maxlength="120" required /></div>
         <div class="biz-field-grid"><div class="modal-field"><label for="itemQty">QUANTITY</label><input id="itemQty" type="number" min="0.01" step="0.01" value="1" required /></div>
         <div class="modal-field"><label for="itemPrice">UNIT PRICE</label><input id="itemPrice" type="number" min="0" step="0.01" required /></div></div>
         <div class="modal-actions"><button class="button-primary" type="submit">Add item</button></div></form>`, () => {
				$("invoiceItemForm").onsubmit = (event) => {
					event.preventDefault();
					state$1.draft.items.push({
						description: $("itemDesc").value.trim(),
						quantity: Number($("itemQty").value || 1),
						unit_price: Number($("itemPrice").value || 0)
					});
					$("modalBackdrop").classList.add("hidden");
					render$2();
				};
			});
		});
		$("invoiceCancel")?.addEventListener("click", () => {
			state$1.draft = null;
			state$1.tab = "invoices";
			render$2();
		});
		$("invoiceSave")?.addEventListener("click", () => void saveInvoice());
	}
}
async function quickStock(productId, delta) {
	const { error } = await db.rpc("adjust_stock", {
		_product: productId,
		_delta: delta,
		_reason: delta > 0 ? "received" : "adjustment",
		_note: ""
	});
	if (error) return toast(error.message);
	await loadAll$1();
	render$2();
}
async function loadPdf() {
	try {
		return (await import("../_libs/jspdf.mjs").then((n) => /* @__PURE__ */ __toESM(n.t()))).jsPDF;
	} catch {
		toast("The PDF library is unavailable. Reload the app and try again.");
		return null;
	}
}
function printBlob(blob) {
	const url = URL.createObjectURL(blob);
	if (!window.open(url, "_blank")) toast("Allow pop-ups to print this document.");
	setTimeout(() => URL.revokeObjectURL(url), 6e4);
}
async function showPublicCatalogue(businessId) {
	const screen = $("catalogueScreen");
	const body = $("catalogueBody");
	if (!screen || !body) return;
	screen.classList.remove("hidden");
	body.innerHTML = `<p class="tiny-note">Loading catalogue…</p>`;
	const { data, error } = await db.rpc("public_catalogue", { _business: businessId });
	if (error || !data) {
		body.innerHTML = `<div class="biz-empty"><strong>Catalogue unavailable</strong><p>This catalogue is not published, or the business has not shared it.</p></div>`;
		return;
	}
	const catalogue = data;
	const { data: session } = await supabase.auth.getUser();
	const ownBusiness = state$1.business?.id === businessId;
	const existingFollow = session.user ? (await db.from("business_follows").select("id").eq("business_id", businessId).eq("follower_id", session.user.id).maybeSingle()).data : null;
	$("catalogueTitle").textContent = catalogue.business.name;
	$("catalogueSubtitle").textContent = `${placeLabel(catalogue.business.category)} · Public catalogue`;
	const paths = catalogue.products.map((product) => product.image_path).filter((path) => Boolean(path));
	const images = paths.length ? await mediaUrls("business-media", paths, 3600) : /* @__PURE__ */ new Map();
	body.innerHTML = `
    ${catalogue.business.description ? `<p class="map-detail-text">${esc(catalogue.business.description)}</p>` : ""}
    <div class="settings-card">
      <div class="settings-title">${esc(catalogue.business.name)}</div>
      <div class="setting-row"><div class="setting-icon mint"><svg viewBox="0 0 24 24"><path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/></svg></div><div><strong>${esc(catalogue.business.address_label || "Community business")}</strong><span>${esc(catalogue.business.hours || "Opening hours not shared")}</span></div>${catalogue.business.verification_status === "verified" ? "<span class=\"biz-badge ok\">Verified</span>" : ""}</div>
      ${catalogue.business.phone ? `<div class="setting-row"><div class="setting-icon blue"><svg viewBox="0 0 24 24"><path d="M5 4h4l2 5-2.5 1.5a12 12 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2Z"/></svg></div><div><strong>${esc(catalogue.business.phone)}</strong><span>Call the business</span></div><a class="connect-button" href="tel:${esc(catalogue.business.phone)}">Call</a></div>` : ""}
    </div>
    ${catalogue.products.length ? catalogue.products.map((product) => `<div class="biz-row">
      ${product.image_path && images.get(product.image_path) ? `<img class="map-place-photo" src="${images.get(product.image_path)}" alt="${esc(product.name)}" />` : `<span class="avatar">${esc(product.name.slice(0, 2).toUpperCase())}</span>`}
      <div class="biz-row-main"><strong>${esc(product.name)}</strong><small>${esc(product.category || "Product")}${product.variants ? ` · ${esc(product.variants)}` : ""}</small>${product.description ? `<small>${esc(product.description.slice(0, 120))}</small>` : ""}</div>
      <div class="biz-row-value">${money(Number(product.price), catalogue.business.currency)}${Number(product.discount) ? `<small>Save ${money(Number(product.discount), catalogue.business.currency)}</small>` : ""}</div>
    </div>`).join("") : `<div class="biz-empty"><strong>No products published</strong><p>This business has not published any products yet.</p></div>`}
    ${!ownBusiness ? `<div class="biz-toolbar"><button type="button" class="${existingFollow ? "button-secondary" : "button-primary"}" id="followBusiness">${existingFollow ? "Unfollow business" : "Follow business"}</button></div>` : ""}
    <p class="biz-note">Published by the business on MY STREET. Prices and availability are set by the business; a listing is not a guarantee of product authenticity.</p>`;
	const followButton = $("followBusiness");
	if (followButton) followButton.onclick = async () => {
		if (!session.user) return toast("Sign in to follow businesses.");
		const on = Boolean(existingFollow);
		const { error: followError } = on ? await db.from("business_follows").delete().eq("business_id", businessId).eq("follower_id", session.user.id) : await db.from("business_follows").insert({ business_id: businessId });
		if (followError) return toast(followError.message);
		window.dispatchEvent(new CustomEvent("my-street:business-follow-changed"));
		toast(on ? "Stopped following this business." : "Following this business. Their posts appear in your feed.");
		await showPublicCatalogue(businessId);
	};
}
function closeCatalogue() {
	$("catalogueScreen")?.classList.add("hidden");
}
async function showSharedDocument(token) {
	const screen = $("shareScreen");
	const body = $("shareBody");
	if (!screen || !body) return;
	screen.classList.remove("hidden");
	body.innerHTML = `<p class="tiny-note">Opening document…</p>`;
	const { data, error } = await db.rpc("shared_document", { _token: token });
	if (error || !data) {
		body.innerHTML = `<div class="biz-empty"><strong>Link unavailable</strong><p>This share link was revoked or does not exist.</p></div>`;
		return;
	}
	const payload = data;
	const document_ = payload.document;
	const currency = payload.business.currency || "NGN";
	const total = Number(document_["total"] ?? 0);
	$("shareTitle").textContent = payload.kind === "invoice" ? `Invoice ${String(document_["number"] ?? "")}` : `Receipt ${String(document_["receipt_number"] ?? "")}`;
	$("shareSubtitle").textContent = payload.business.name;
	body.innerHTML = `<div class="invoice-paper" id="sharedPaper">
      <h3>${esc(payload.business.name)}</h3>
      <div class="invoice-meta">${esc(payload.business.address_label || "Community business")}${payload.business.phone ? ` · ${esc(payload.business.phone)}` : ""}</div>
      <div class="invoice-meta">${payload.kind === "invoice" ? `Invoice ${esc(String(document_["number"] ?? ""))}` : `Receipt ${esc(String(document_["receipt_number"] ?? ""))}`} · ${new Date(String(document_["created_at"] ?? Date.now())).toLocaleDateString()}</div>
      ${document_["customer_name"] ? `<div class="invoice-meta">Customer: ${esc(String(document_["customer_name"]))}</div>` : ""}
      <table><thead><tr><th>Item</th><th>Qty</th><th>Amount</th></tr></thead><tbody>
        ${payload.items.map((item) => `<tr><td>${esc(item.description ?? item.name ?? "Item")}</td><td>${item.quantity}</td><td>${money(Number(item.line_total ?? item.quantity * item.unit_price), currency)}</td></tr>`).join("")}
      </tbody></table>
      <div class="invoice-total"><span>Total</span><span>${money(total, currency)}</span></div>
      ${payload.kind === "receipt" ? `<div class="invoice-meta">Paid ${money(Number(document_["paid"] ?? 0), currency)} · ${esc(String(document_["payment_method"] ?? ""))}</div>` : ""}
      ${document_["note"] ? `<div class="invoice-meta">${esc(String(document_["note"]))}</div>` : ""}
    </div>
    <p class="biz-note">Shared privately with you by the business. This link can be revoked at any time.</p>`;
}
function closeShare() {
	$("shareScreen")?.classList.add("hidden");
}
/** Boot hooks for the public screens and the workspace back button. */
function mountBusiness() {
	$("businessClose")?.addEventListener("click", closeBusiness);
	$("catalogueClose")?.addEventListener("click", closeCatalogue);
	$("shareClose")?.addEventListener("click", closeShare);
	const params = new URLSearchParams(window.location.search);
	const catalogue = params.get("catalogue");
	const share = params.get("share");
	if (catalogue) showPublicCatalogue(catalogue);
	if (share) showSharedDocument(share);
	window.addEventListener("my-street:signed-in", () => void loadBusiness());
	window.addEventListener("my-street:open-catalogue", (event) => {
		const id = event.detail;
		if (id) showPublicCatalogue(id);
	});
}
var state = {
	tab: "reports",
	reports: [],
	messageReports: [],
	flags: [],
	verifications: [],
	businesses: [],
	audit: [],
	loading: false
};
var TABS$1 = [
	{
		id: "reports",
		label: "Reports"
	},
	{
		id: "verification",
		label: "Verification"
	},
	{
		id: "businesses",
		label: "Businesses"
	},
	{
		id: "audit",
		label: "Audit log"
	}
];
async function openAdmin() {
	const { data: mod } = await db.rpc("is_mod");
	if (!mod) return toast("Moderator access is required.");
	$("adminScreen")?.classList.remove("hidden");
	await loadAdmin();
}
function closeAdmin() {
	$("adminScreen")?.classList.add("hidden");
}
async function loadAdmin() {
	state.loading = true;
	renderAdmin();
	const [reports, messageReports, flags, verifications, businesses, audit] = await Promise.all([
		db.from("reports").select("id,post_id,reason,created_at,reporter_id,posts(body,hidden,category,author_id)").order("created_at", { ascending: false }).limit(80),
		db.from("message_reports").select("id,message_id,reason,created_at,reporter_id,messages(body,conversation_id,sender_id)").order("created_at", { ascending: false }).limit(50),
		db.from("moderation_actions").select("id,action,entity,entity_id,detail,created_at,actor_id").eq("action", "report.filed").order("created_at", { ascending: false }).limit(60),
		db.from("verification_requests").select("id,kind,status,reference,document_path,created_at,user_id,business_id,profiles(display_name,username)").eq("status", "pending").order("created_at"),
		db.from("businesses").select("id,name,category,address_label,owner_id,verification_status,created_at").neq("verification_status", "verified").order("created_at"),
		db.from("moderation_actions").select("id,action,entity,entity_id,detail,created_at,actor_id").order("created_at", { ascending: false }).limit(60)
	]);
	state.reports = reports.data ?? [];
	state.messageReports = messageReports.data ?? [];
	state.flags = flags.data ?? [];
	state.verifications = verifications.data ?? [];
	state.businesses = businesses.data ?? [];
	state.audit = audit.data ?? [];
	state.loading = false;
	renderAdmin();
}
function renderAdmin() {
	$("adminTabs").innerHTML = TABS$1.map((tab) => `<button type="button" class="workspace-tab ${state.tab === tab.id ? "selected" : ""}" data-admin-tab="${tab.id}">${tab.label}</button>`).join("");
	$("adminTabs").querySelectorAll("[data-admin-tab]").forEach((button) => {
		button.onclick = () => {
			state.tab = button.dataset["adminTab"];
			renderAdmin();
		};
	});
	const body = $("adminBody");
	const renderers = {
		reports: renderReports,
		verification: renderVerification,
		businesses: renderBusinesses,
		audit: renderAudit
	};
	body.innerHTML = state.loading ? "<p class=\"tiny-note\">Loading the moderation queue…</p>" : renderers[state.tab]();
	wireAdmin();
}
function renderReports() {
	if (!(state.reports.length + state.messageReports.length + state.flags.length)) return `<div class="biz-empty"><strong>Nothing reported</strong><p>Reported posts, messages and content appear here for review.</p></div>`;
	return `
    <div class="biz-stats">
      <div class="biz-stat"><span>POSTS</span><strong>${state.reports.length}</strong><small>Community reports</small></div>
      <div class="biz-stat"><span>MESSAGES</span><strong>${state.messageReports.length}</strong><small>Only reported messages</small></div>
    </div>
    <div class="admin-list">
    ${state.reports.map((report) => `<div class="settings-card">
      <div class="biz-row"><div class="biz-row-main"><strong>${esc(report.posts?.category ?? "post")} · ${report.posts?.hidden ? "hidden" : "visible"}</strong><small>Reported ${timeAgo(report.created_at)} · ${esc(report.reason)}</small></div><span class="biz-badge warn">Post</span></div>
      <p class="map-detail-text">${esc(report.posts?.body?.slice(0, 300) ?? "This post was deleted.")}</p>
      <div class="biz-toolbar">
        <button type="button" class="button-secondary" data-admin-action="dismiss-report" data-id="${report.id}">Dismiss</button>
        <button type="button" class="button-primary" data-admin-action="hide-post" data-id="${report.post_id}">Hide post</button>
      </div>
    </div>`).join("")}
    ${state.messageReports.map((report) => `<div class="settings-card">
      <div class="biz-row"><div class="biz-row-main"><strong>Reported message</strong><small>${timeAgo(report.created_at)} · ${esc(report.reason)}</small></div><span class="biz-badge warn">Message</span></div>
      <p class="map-detail-text">${esc(report.messages?.body?.slice(0, 300) ?? "Message deleted")}</p>
      <p class="tiny-note">Opening the conversation is limited to this reported message and is recorded in the audit log.</p>
      <div class="biz-toolbar">
        <button type="button" class="button-secondary" data-admin-action="dismiss-message-report" data-id="${report.id}">Dismiss</button>
        <button type="button" class="button-danger button-secondary danger-action" data-admin-action="remove-message" data-id="${report.message_id}" data-conversation="${report.messages?.conversation_id ?? ""}">Remove message</button>
      </div>
    </div>`).join("")}
    ${state.flags.map((flag) => `<div class="settings-card">
      <div class="biz-row"><div class="biz-row-main"><strong>Reported ${esc(flag.entity)}</strong><small>${timeAgo(flag.created_at)} · ${esc(flag.detail?.reason ?? "No reason")}</small></div><span class="biz-badge">${esc(flag.entity)}</span></div>
      <div class="biz-toolbar"><button type="button" class="button-secondary" data-admin-action="dismiss-flag" data-id="${flag.id}">Dismiss</button></div>
    </div>`).join("")}
    </div>`;
}
function renderVerification() {
	if (!state.verifications.length) return `<div class="biz-empty"><strong>No verification waiting</strong><p>Phone, address, identity and business requests appear here.</p></div>`;
	return state.verifications.map((row) => `<div class="settings-card">
      <div class="biz-row">
        <div class="biz-row-main"><strong>${esc(row.kind)} · ${esc(row.profiles?.display_name || row.profiles?.username || "Neighbour")}</strong><small>@${esc(row.profiles?.username ?? "")} · ${timeAgo(row.created_at)}</small></div>
        <span class="biz-badge warn">${esc(row.status)}</span>
      </div>
      <p class="tiny-note">${esc(row.reference || "No reference given")}</p>
      ${row.document_path ? `<button type="button" class="connect-button" data-admin-action="view-document" data-path="${esc(row.document_path)}">Open document</button>` : ""}
      <div class="biz-toolbar">
        <button type="button" class="button-secondary danger-action" data-admin-action="reject-verification" data-id="${row.id}">Reject</button>
        <button type="button" class="button-primary" data-admin-action="approve-verification" data-id="${row.id}">Approve</button>
      </div>
      <p class="tiny-note">Approving updates the account flag or business status. Documents stay private and are never copied into public profiles.</p>
    </div>`).join("");
}
function renderBusinesses() {
	if (!state.businesses.length) return `<div class="biz-empty"><strong>No businesses waiting</strong><p>Businesses applying for map listings appear here.</p></div>`;
	return state.businesses.map((business) => `<div class="settings-card">
      <div class="biz-row"><div class="biz-row-main"><strong>${esc(business.name)}</strong><small>${esc(business.category)} · ${esc(business.address_label || "No area given")} · ${timeAgo(business.created_at)}</small></div><span class="biz-badge ${business.verification_status === "pending" ? "warn" : ""}">${esc(business.verification_status)}</span></div>
      <div class="biz-toolbar">
        <button type="button" class="button-secondary" data-admin-action="reject-business" data-id="${business.id}">Reject</button>
        <button type="button" class="button-primary" data-admin-action="verify-business" data-id="${business.id}">Mark verified</button>
      </div>
      <p class="tiny-note">Verifying a business confirms the documents were reviewed. It does not guarantee the products sold there.</p>
    </div>`).join("");
}
function renderAudit() {
	if (!state.audit.length) return `<div class="biz-empty"><strong>No moderation activity yet</strong><p>Every moderation action is written here.</p></div>`;
	return `<div class="settings-card"><div class="settings-title">Recent actions</div>
    ${state.audit.map((row) => `<div class="biz-row"><div class="biz-row-main"><strong>${esc(row.action)} · ${esc(row.entity)}</strong><small>${timeAgo(row.created_at)} · ${esc(String(row.detail?.["note"] ?? row.detail?.["reason"] ?? ""))}</small></div></div>`).join("")}
  </div>`;
}
async function logAction(action, entity, entityId, detail = {}) {
	await db.from("moderation_actions").insert({
		action,
		entity,
		entity_id: entityId,
		detail
	});
}
function wireAdmin() {
	$("adminBody").querySelectorAll("[data-admin-action]").forEach((button) => {
		button.onclick = async () => {
			const action = button.dataset["adminAction"];
			const id = button.dataset["id"] ?? "";
			if (action === "hide-post") {
				if (!await confirmAction("Hide post", "This hides the post from the community feed for review.", "Hide")) return;
				const { error } = await supabase.from("posts").update({ hidden: true }).eq("id", id);
				if (error) return toast(error.message);
				await logAction("post.hidden", "post", id);
				toast("Post hidden.");
			} else if (action === "dismiss-report") {
				const { error } = await db.from("reports").delete().eq("id", id);
				if (error) return toast(error.message);
				await logAction("report.dismissed", "post_report", id);
				toast("Report dismissed.");
			} else if (action === "dismiss-message-report") {
				const { error } = await db.from("message_reports").delete().eq("id", id);
				if (error) return toast(error.message);
				await logAction("report.dismissed", "message_report", id);
				toast("Report dismissed.");
			} else if (action === "remove-message") {
				if (!await confirmAction("Remove message", "The message is deleted for everyone. Only this reported message is opened.", "Remove")) return;
				const { data, error } = await db.rpc("moderate_message", { _message: id });
				if (error) return toast(error.message);
				await logAction("message.removed", "message", id, { conversation: button.dataset["conversation"] ?? "" });
				toast("Message removed.");
			} else if (action === "dismiss-flag") {
				const { error } = await db.from("moderation_actions").delete().eq("id", id);
				if (error) return toast(error.message);
				toast("Report dismissed.");
			} else if (action === "approve-verification" || action === "reject-verification") {
				const approve = action === "approve-verification";
				const note = approve ? "Documents reviewed" : "Document did not match the request";
				const { error } = await db.rpc("review_verification", {
					_request: id,
					_approve: approve,
					_note: note
				});
				if (error) return toast(error.message);
				toast(approve ? "Verification approved." : "Verification rejected.");
			} else if (action === "verify-business") {
				const { error } = await db.from("businesses").update({
					verification_status: "verified",
					verified_at: (/* @__PURE__ */ new Date()).toISOString()
				}).eq("id", id);
				if (error) return toast(error.message);
				await logAction("business.verified", "business", id);
				toast("Business verified.");
			} else if (action === "reject-business") {
				const { error } = await db.from("businesses").update({ verification_status: "rejected" }).eq("id", id);
				if (error) return toast(error.message);
				await logAction("business.rejected", "business", id);
				toast("Business rejected.");
			} else if (action === "view-document") {
				const path = button.dataset["path"];
				const signedUrl = (await mediaUrls("verification", [path], 120)).get(path);
				if (!signedUrl) return toast("The document could not be opened.");
				openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">PRIVATE DOCUMENT</p><h2>Verification document</h2>
           <p>This signed link expires in two minutes. Opening it is recorded in the audit log.</p>
           <img class="admin-evidence" src="${esc(signedUrl)}" alt="Verification document" />
           <div class="modal-actions"><a class="button-secondary" href="${esc(signedUrl)}" target="_blank" rel="noreferrer">Open full size</a></div>`);
				await logAction("verification.document_viewed", "verification_request", id, { path });
			}
			await loadAdmin();
		};
	});
}
var ISSUE_CATEGORIES = [
	{
		id: "road",
		label: "Damaged road"
	},
	{
		id: "flood",
		label: "Flooding"
	},
	{
		id: "water",
		label: "Water"
	},
	{
		id: "electricity",
		label: "Electricity"
	}
];
var ISSUE_STATUSES = [
	{
		id: "submitted",
		label: "Submitted"
	},
	{
		id: "acknowledged",
		label: "Acknowledged"
	},
	{
		id: "in_progress",
		label: "In progress"
	},
	{
		id: "resolved",
		label: "Resolved"
	}
];
var OPPORTUNITY_CATEGORIES = [
	{
		id: "job",
		label: "Job"
	},
	{
		id: "apprenticeship",
		label: "Apprenticeship"
	},
	{
		id: "scholarship",
		label: "Scholarship"
	},
	{
		id: "skill",
		label: "Skill"
	},
	{
		id: "service",
		label: "Service"
	},
	{
		id: "volunteer",
		label: "Volunteering"
	},
	{
		id: "request",
		label: "Request"
	}
];
var TABS = [
	{
		id: "notices",
		label: "Notices"
	},
	{
		id: "issues",
		label: "Issues"
	},
	{
		id: "polls",
		label: "Polls"
	},
	{
		id: "board",
		label: "Board"
	}
];
var issueLabel = (id) => ISSUE_CATEGORIES.find((c) => c.id === id)?.label ?? "Community problem";
var issueStatusLabel = (id) => ISSUE_STATUSES.find((s) => s.id === id)?.label ?? "Submitted";
var opportunityLabel = (id) => OPPORTUNITY_CATEGORIES.find((c) => c.id === id)?.label ?? "Opportunity";
var st$1 = {
	open: false,
	tab: "notices",
	ctx: null,
	loading: false,
	failed: false,
	notices: [],
	issues: [],
	polls: [],
	board: [],
	boardFilter: "all",
	media: /* @__PURE__ */ new Map(),
	names: /* @__PURE__ */ new Map()
};
var live = (notice) => !notice.retracted_at && (!notice.expires_at || new Date(notice.expires_at).getTime() > Date.now());
var deskChannel = null;
var deskTimer;
function scheduleDeskRefresh() {
	if (!st$1.open || !st$1.ctx?.communityId) return;
	clearTimeout(deskTimer);
	deskTimer = setTimeout(() => {
		loadAll();
		if (st$1.ctx) refreshCommunityStrip(st$1.ctx);
	}, 250);
}
function subscribeDesk() {
	const communityId = st$1.ctx?.communityId;
	if (!communityId || deskChannel) return;
	const filter = `community_id=eq.${communityId}`;
	deskChannel = supabase.channel(`community-desk-${communityId}-${crypto.randomUUID()}`).on("postgres_changes", {
		event: "*",
		schema: "public",
		table: "community_notices",
		filter
	}, scheduleDeskRefresh).on("postgres_changes", {
		event: "*",
		schema: "public",
		table: "posts",
		filter
	}, scheduleDeskRefresh).on("postgres_changes", {
		event: "*",
		schema: "public",
		table: "community_polls",
		filter
	}, scheduleDeskRefresh).on("postgres_changes", {
		event: "*",
		schema: "public",
		table: "opportunity_posts",
		filter
	}, scheduleDeskRefresh).on("postgres_changes", {
		event: "*",
		schema: "public",
		table: "poll_votes"
	}, scheduleDeskRefresh).subscribe();
}
function unsubscribeDesk() {
	clearTimeout(deskTimer);
	if (!deskChannel) return;
	supabase.removeChannel(deskChannel);
	deskChannel = null;
}
function shell() {
	const body = $("communityBody");
	if (!body) return null;
	return body;
}
function stateCard(title, text) {
	return `<div class="biz-empty"><strong>${esc(title)}</strong><p>${esc(text)}</p></div>`;
}
async function loadNames$1(ids) {
	const missing = [...new Set(ids)].filter((id) => id && !st$1.names.has(id));
	if (!missing.length) return;
	const { data } = await db.from("profiles").select("id,display_name,username").in("id", missing);
	(data ?? []).forEach((row) => {
		st$1.names.set(row.id, row.display_name || row.username || "Neighbour");
	});
}
var nameOf$1 = (id) => id === st$1.ctx?.userId ? "You" : st$1.names.get(id) || "Neighbour";
async function loadAll() {
	const ctx = st$1.ctx;
	if (!ctx?.communityId) {
		st$1.loading = false;
		st$1.failed = false;
		render$1();
		return;
	}
	st$1.loading = true;
	st$1.failed = false;
	render$1();
	const [notices, issues, polls, board] = await Promise.all([
		db.from("community_notices").select("*").eq("community_id", ctx.communityId).order("created_at", { ascending: false }).limit(30),
		db.from("posts").select("id,body,category,issue_reference,issue_status,location_label,media_path,created_at").eq("community_id", ctx.communityId).not("issue_reference", "is", null).order("created_at", { ascending: false }).limit(60),
		db.from("community_polls").select("*, poll_options(id,label,position), poll_votes(option_id,user_id)").eq("community_id", ctx.communityId).order("created_at", { ascending: false }).limit(30),
		db.from("opportunity_posts").select("*, profiles(display_name,username)").eq("community_id", ctx.communityId).order("created_at", { ascending: false }).limit(60)
	]);
	st$1.failed = Boolean(notices.error || issues.error || polls.error || board.error);
	st$1.notices = (notices.data ?? []).filter(live);
	st$1.issues = issues.data ?? [];
	st$1.polls = (polls.data ?? []).map((poll) => ({
		...poll,
		poll_options: [...poll.poll_options ?? []].sort((a, b) => a.position - b.position),
		poll_votes: poll.poll_votes ?? []
	}));
	st$1.board = board.data ?? [];
	await loadNames$1([...st$1.board.map((row) => row.author_id), ...st$1.notices.map((row) => row.author_id)]);
	await signIssueMedia();
	st$1.loading = false;
	render$1();
}
async function signIssueMedia() {
	const paths = st$1.issues.map((row) => row.media_path).filter((path) => Boolean(path) && !st$1.media.has(path));
	if (!paths.length) return;
	(await mediaUrls("post-media", paths, 3600)).forEach((url, path) => st$1.media.set(path, url));
}
function render$1() {
	const body = shell();
	if (!body || !st$1.ctx) return;
	$("communityTitle").textContent = st$1.ctx.communityName || "Community desk";
	$("communitySubtitle").textContent = st$1.ctx.isMod ? "Moderator tools are available" : "Notices, reports, polls and opportunities";
	$("communityTabs").innerHTML = TABS.map((tab) => `<button type="button" class="workspace-tab ${st$1.tab === tab.id ? "selected" : ""}" data-desk-tab="${tab.id}">${tab.label}</button>`).join("");
	$("communityTabs").querySelectorAll("[data-desk-tab]").forEach((button) => {
		button.onclick = () => {
			st$1.tab = button.dataset["deskTab"];
			render$1();
		};
	});
	if (!st$1.ctx.communityId) {
		body.innerHTML = stateCard("Choose your street first", "Join a community to see its notices, reports and polls.");
		return;
	}
	if (st$1.loading) {
		body.innerHTML = "<p class=\"tiny-note\">Loading the community desk…</p>";
		return;
	}
	if (st$1.failed) {
		body.innerHTML = stateCard("The community desk is not available yet", "The database has not been updated with the community tables. Run supabase/install_full_backend.sql in the Supabase SQL editor, then reopen this screen.");
		return;
	}
	body.innerHTML = {
		notices: renderNotices,
		issues: renderIssues,
		polls: renderPolls,
		board: renderBoard
	}[st$1.tab]();
	wire();
}
function renderNotices() {
	const ctx = st$1.ctx;
	const rows = st$1.notices;
	const header = `<div class="biz-toolbar">
    <button type="button" class="button-primary" data-desk-action="new-notice">Share an update</button>
    ${ctx.isMod ? "<button type=\"button\" class=\"button-secondary\" data-desk-action=\"new-alert\">Send alert</button>" : ""}
  </div>`;
	if (!rows.length) return `${header}${stateCard("No updates yet", "Share street information — water schedules, meetings, road works or a warning — and it stays on the board instead of scrolling away with the feed.")}`;
	return `${header}${rows.map((notice) => `<div class="settings-card notice-card ${notice.kind} ${notice.severity}">
      <div class="biz-row">
        <div class="biz-row-main"><strong>${esc(notice.title)}</strong><small>${timeAgo(notice.created_at)}${notice.expires_at ? ` · until ${esc(new Date(notice.expires_at).toLocaleDateString())}` : ""}</small></div>
        <span class="biz-badge ${notice.kind === "alert" ? "warn" : ""}">${notice.kind === "alert" ? "Alert" : "Notice"}</span>
      </div>
      <p class="map-detail-text">${esc(notice.body)}</p>
      <p class="tiny-note">${notice.official ? "Published by a street moderator. This is not a government announcement." : `Shared by ${esc(nameOf$1(notice.author_id))}.`}</p>
      ${ctx.isMod || notice.author_id === ctx.userId && !notice.official ? `<div class="biz-toolbar"><button type="button" class="button-secondary" data-desk-action="retract-notice" data-id="${notice.id}">Retract</button></div>` : ""}
    </div>`).join("")}`;
}
function renderIssues() {
	const ctx = st$1.ctx;
	const open = st$1.issues.filter((issue) => issue.issue_status !== "resolved").length;
	const header = `<div class="biz-stats">
      <div class="biz-stat"><span>OPEN</span><strong>${open}</strong><small>Not yet resolved</small></div>
      <div class="biz-stat"><span>RESOLVED</span><strong>${st$1.issues.length - open}</strong><small>Closed reports</small></div>
    </div>
    <div class="biz-toolbar"><button type="button" class="button-primary" data-desk-action="new-issue">Report a problem</button></div>`;
	if (!st$1.issues.length) return `${header}${stateCard("No problems reported", "Report a damaged road, flooding, a water interruption or an electricity fault. Every report gets a reference number.")}`;
	return `${header}${st$1.issues.map((issue) => {
		const photo = issue.media_path ? st$1.media.get(issue.media_path) : void 0;
		const next = ISSUE_STATUSES.find((status) => status.id === issue.issue_status);
		return `<div class="settings-card">
      <div class="biz-row">
        <div class="biz-row-main"><strong>${esc(issueLabel(issue.category))}</strong><small>${esc(issue.issue_reference)} · ${timeAgo(issue.created_at)}${issue.location_label ? ` · ${esc(issue.location_label)}` : ""}</small></div>
        <span class="biz-badge ${issue.issue_status === "resolved" ? "ok" : issue.issue_status === "submitted" ? "" : "warn"}">${esc(issueStatusLabel(issue.issue_status))}</span>
      </div>
      <p class="map-detail-text">${esc(issue.body)}</p>
      ${photo ? `<img class="post-media" src="${esc(photo)}" alt="Photo attached to this report" loading="lazy" />` : ""}
      ${ctx.isMod && issue.issue_status !== "resolved" ? `<div class="biz-toolbar"><button type="button" class="button-secondary" data-desk-action="advance-issue" data-id="${issue.id}" data-reference="${esc(issue.issue_reference)}">Update status</button></div>` : ""}
      <p class="tiny-note">Reference ${esc(issue.issue_reference)} · ${esc(next?.label ?? "Submitted")}. A report is a neighbour's observation, not an official government statement.</p>
    </div>`;
	}).join("")}`;
}
function renderPolls() {
	const ctx = st$1.ctx;
	const header = `<div class="biz-toolbar"><button type="button" class="button-primary" data-desk-action="new-poll">Start a poll</button></div>`;
	if (!st$1.polls.length) return `${header}${stateCard("No polls yet", "Ask the street a question and let neighbours vote. One vote per person; results update as votes arrive.")}`;
	return `${header}${st$1.polls.map((poll) => {
		const mine = poll.poll_votes.find((vote) => vote.user_id === ctx.userId)?.option_id ?? null;
		const total = poll.poll_votes.length;
		const closed = poll.closes_at ? new Date(poll.closes_at).getTime() <= Date.now() : false;
		const options = poll.poll_options.map((option) => {
			const count = poll.poll_votes.filter((vote) => vote.option_id === option.id).length;
			const percent = total ? Math.round(count / total * 100) : 0;
			return `<button type="button" class="poll-option ${mine === option.id ? "selected" : ""}" data-desk-action="vote" data-poll="${poll.id}" data-option="${option.id}" ${closed ? "disabled" : ""}>
          <span class="poll-option-label">${esc(option.label)}${mine === option.id ? " ✓" : ""}</span>
          <span class="poll-option-count">${count} · ${percent}%</span>
          <span class="poll-bar"><i style="width:${percent}%"></i></span>
        </button>`;
		}).join("");
		return `<div class="settings-card">
        <div class="biz-row"><div class="biz-row-main"><strong>${esc(poll.question)}</strong><small>${timeAgo(poll.created_at)} · ${total} ${total === 1 ? "vote" : "votes"}${poll.closes_at ? ` · closes ${esc(new Date(poll.closes_at).toLocaleDateString())}` : ""}</small></div><span class="biz-badge">${closed ? "Closed" : "Open"}</span></div>
        <div class="poll-options">${options}</div>
        <p class="tiny-note">${poll.resident_only ? "Members of this community can vote." : "Everyone in this community can vote."} Tap your choice again to withdraw it.</p>
      </div>`;
	}).join("")}`;
}
function renderBoard() {
	const ctx = st$1.ctx;
	const filters = [{
		id: "all",
		label: "All"
	}, ...OPPORTUNITY_CATEGORIES.map((category) => ({
		id: category.id,
		label: category.label
	}))];
	const rows = st$1.board.filter((row) => st$1.boardFilter === "all" || row.category === st$1.boardFilter);
	const header = `<div class="feed-scope" style="margin:0 0 10px">${filters.map((filter) => `<button type="button" class="${st$1.boardFilter === filter.id ? "selected" : ""}" data-board-filter="${filter.id}">${esc(filter.label)}</button>`).join("")}</div>
    <div class="biz-toolbar"><button type="button" class="button-primary" data-desk-action="new-opportunity">Post an opportunity</button></div>`;
	if (!rows.length) return `${header}${stateCard("Nothing on the board yet", "Jobs, apprenticeships, scholarships, skills, services, volunteering and requests for help are shared here.")}`;
	return `${header}${rows.map((row) => `<div class="settings-card">
      <div class="biz-row">
        <div class="biz-row-main"><strong>${esc(row.title)}</strong><small>${esc(opportunityLabel(row.category))} · ${esc(nameOf$1(row.author_id))} · ${timeAgo(row.created_at)}</small></div>
        <span class="biz-badge ${row.status === "closed" ? "" : "ok"}">${row.status === "closed" ? "Closed" : "Open"}</span>
      </div>
      <p class="map-detail-text">${esc(row.body)}</p>
      ${row.location_label ? `<p class="tiny-note">Where: ${esc(row.location_label)}</p>` : ""}
      ${row.contact_note ? `<p class="tiny-note">How to apply: ${esc(row.contact_note)}</p>` : ""}
      ${row.author_id === ctx.userId && row.status === "open" ? `<div class="biz-toolbar"><button type="button" class="button-secondary" data-desk-action="close-opportunity" data-id="${row.id}">Mark closed</button></div>` : ""}
    </div>`).join("")}`;
}
function wire() {
	const body = shell();
	if (!body) return;
	body.querySelectorAll("[data-desk-action]").forEach((button) => {
		button.onclick = () => {
			const action = button.dataset["deskAction"];
			if (action === "new-notice") showNoticeForm("notice");
			else if (action === "new-alert") showNoticeForm("alert");
			else if (action === "retract-notice") retractNotice(button.dataset["id"]);
			else if (action === "new-issue") showIssueForm();
			else if (action === "advance-issue") showIssueStatus(button.dataset["id"], button.dataset["reference"] ?? "");
			else if (action === "new-poll") showPollForm();
			else if (action === "vote") vote(button.dataset["poll"], button.dataset["option"]);
			else if (action === "new-opportunity") showOpportunityForm();
			else if (action === "close-opportunity") closeOpportunity(button.dataset["id"]);
		};
	});
	body.querySelectorAll("[data-board-filter]").forEach((button) => {
		button.onclick = () => {
			st$1.boardFilter = button.dataset["boardFilter"];
			render$1();
		};
	});
}
function showNoticeForm(kind) {
	const ctx = st$1.ctx;
	if (kind === "alert" && !ctx.isMod) return toast("Only moderators can send alerts.");
	openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">${kind === "alert" ? "COMMUNITY ALERT" : "STREET INFORMATION"}</p><h2>${kind === "alert" ? "Send an alert" : "Share an update"}</h2>
     <p>${kind === "alert" ? "Alerts are for flooding, road closures, outages and safety notices." : "Post information for your street. It stays on the board instead of scrolling away with the feed."}</p>
     <form id="noticeForm">
       <div class="modal-field"><label for="noticeTitle">TITLE</label><input id="noticeTitle" maxlength="120" required placeholder="e.g. Water off on Saturday" /></div>
       <div class="modal-field"><label for="noticeBody">DETAILS</label><textarea id="noticeBody" maxlength="2000" required placeholder="What neighbours need to know"></textarea></div>
       <div class="modal-field"><label for="noticeSeverity">SEVERITY</label><select id="noticeSeverity"><option value="info">Information</option><option value="warning">Warning</option><option value="critical">Critical</option></select></div>
       <div class="modal-field"><label for="noticeDays">STAYS VISIBLE FOR (DAYS)</label><input id="noticeDays" type="number" min="1" max="30" value="7" /></div>
       <p class="modal-note">${ctx.isMod ? "This is posted as an official community notice by a moderator, not as a government announcement." : "This is shared by you as a neighbour. It is not an official announcement."}</p>
       <div class="modal-actions"><button class="button-primary" type="submit">Publish</button></div>
     </form>`, () => {
		$("noticeForm").onsubmit = async (event) => {
			event.preventDefault();
			const days = Math.min(30, Math.max(1, Number($("noticeDays").value) || 7));
			const { error } = await db.from("community_notices").insert({
				community_id: ctx.communityId,
				kind,
				severity: $("noticeSeverity").value,
				title: $("noticeTitle").value.trim(),
				body: $("noticeBody").value.trim(),
				official: ctx.isMod,
				expires_at: new Date(Date.now() + days * 864e5).toISOString()
			});
			if (error) return toast(error.message);
			$("modalBackdrop").classList.add("hidden");
			toast(kind === "alert" ? "Alert sent to the street." : "Update shared with the street.");
			await loadAll();
			await refreshCommunityStrip(ctx);
		};
	});
}
async function retractNotice(id) {
	if (!await confirmAction("Retract notice", "The notice stays in the record but stops showing on the street board.", "Retract")) return;
	const { error } = await db.from("community_notices").update({ retracted_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("id", id);
	if (error) return toast(error.message);
	toast("Notice retracted.");
	await loadAll();
}
function showIssueForm() {
	const ctx = st$1.ctx;
	openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">COMMUNITY PROBLEM SOLVER</p><h2>Report a problem</h2>
     <p>The database gives every report a reference number. Moderators move it from submitted to acknowledged, in progress and resolved.</p>
     <form id="issueForm">
       <div class="modal-field"><label for="issueCategory">WHAT IS THE PROBLEM?</label><select id="issueCategory">${ISSUE_CATEGORIES.map((category) => `<option value="${category.id}">${category.label}</option>`).join("")}</select></div>
       <div class="modal-field"><label for="issueBody">DESCRIBE IT</label><textarea id="issueBody" maxlength="1500" required placeholder="What is wrong, and how long has it been like this?"></textarea></div>
       <div class="modal-field"><label for="issueLocation">NEAREST LANDMARK</label><input id="issueLocation" maxlength="160" required placeholder="e.g. beside the primary school gate" /></div>
       <div class="modal-field"><label for="issuePhoto">PHOTO (OPTIONAL)</label><input id="issuePhoto" type="file" accept="image/jpeg,image/png,image/webp" /></div>
       <p class="modal-note">Do not include anyone's home address or private details. Your name is attached to the report.</p>
       <div class="modal-actions"><button class="button-primary" type="submit">Submit report</button></div>
     </form>`, () => {
		$("issueForm").onsubmit = async (event) => {
			event.preventDefault();
			const category = $("issueCategory").value;
			const body = $("issueBody").value.trim();
			const location = $("issueLocation").value.trim();
			const button = event.target.querySelector("button[type=submit]");
			if (button) {
				button.disabled = true;
				button.textContent = "Sending…";
			}
			const { data, error } = await db.from("posts").insert({
				community_id: ctx.communityId,
				category,
				body,
				location_label: location
			}).select("id,issue_reference").single();
			if (error) {
				if (button) {
					button.disabled = false;
					button.textContent = "Submit report";
				}
				return toast(error.message);
			}
			const file = $("issuePhoto").files?.[0] ?? null;
			if (file && data) if (file.size > 8388608) toast("The photo is larger than 8 MB, so the report was sent without it.");
			else {
				const path = `${ctx.communityId}/${crypto.randomUUID()}.${file.name.split(".").pop() ?? "jpg"}`;
				const upload = await uploadMedia("post-media", path, file, { contentType: file.type });
				if (upload.url) await db.from("posts").update({ media_path: upload.url }).eq("id", data.id);
			}
			$("modalBackdrop").classList.add("hidden");
			toast(data?.issue_reference ? `Report sent · ${data.issue_reference}` : "Report sent.");
			await loadAll();
			await refreshCommunityStrip(ctx);
		};
	});
}
function showIssueStatus(id, reference) {
	openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">${esc(reference)}</p><h2>Update this report</h2>
     <form id="issueStatusForm"><div class="modal-field"><label for="issueStatus">STATUS</label><select id="issueStatus">${ISSUE_STATUSES.map((status) => `<option value="${status.id}">${status.label}</option>`).join("")}</select></div>
     <p class="modal-note">The reference and its history stay with the report. Only moderators can change this.</p>
     <div class="modal-actions"><button class="button-primary" type="submit">Save status</button></div></form>`, () => {
		$("issueStatusForm").onsubmit = async (event) => {
			event.preventDefault();
			const { error } = await db.from("posts").update({ issue_status: $("issueStatus").value }).eq("id", id);
			if (error) return toast(error.message);
			$("modalBackdrop").classList.add("hidden");
			toast("Report updated.");
			await loadAll();
		};
	});
}
function showPollForm() {
	const ctx = st$1.ctx;
	openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">COMMUNITY VOICE</p><h2>Start a poll</h2>
     <p>One vote per neighbour. Everyone can see the running result.</p>
     <form id="pollForm">
       <div class="modal-field"><label for="pollQuestion">QUESTION</label><input id="pollQuestion" maxlength="200" required placeholder="e.g. Should we repair the gate this month?" /></div>
       <div class="modal-field"><label for="pollOptions">OPTIONS (ONE PER LINE, 2-6)</label><textarea id="pollOptions" required placeholder="Yes&#10;No&#10;Not sure"></textarea></div>
       <div class="modal-field"><label for="pollDays">CLOSES AFTER (DAYS, BLANK FOR NEVER)</label><input id="pollDays" type="number" min="1" max="60" /></div>
       <div class="modal-actions"><button class="button-primary" type="submit">Start poll</button></div>
     </form>`, () => {
		$("pollForm").onsubmit = async (event) => {
			event.preventDefault();
			const options = $("pollOptions").value.split("\n").map((line) => line.trim()).filter(Boolean);
			if (options.length < 2) return toast("Add at least two options, one per line.");
			const days = Number($("pollDays").value);
			const closes = days > 0 ? new Date(Date.now() + Math.min(60, days) * 864e5).toISOString() : null;
			const { error } = await db.rpc("create_poll", {
				_community: ctx.communityId,
				_question: $("pollQuestion").value.trim(),
				_options: options,
				_resident_only: true,
				_closes_at: closes
			});
			if (error) return toast(error.message);
			$("modalBackdrop").classList.add("hidden");
			toast("Poll started.");
			await loadAll();
			await refreshCommunityStrip(ctx);
		};
	});
}
async function vote(pollId, optionId) {
	const ctx = st$1.ctx;
	const current = st$1.polls.find((row) => row.id === pollId)?.poll_votes.find((row) => row.user_id === ctx.userId)?.option_id ?? null;
	const { error: deleteError } = await db.from("poll_votes").delete().eq("poll_id", pollId).eq("user_id", ctx.userId);
	if (deleteError) return toast(deleteError.message);
	if (current === optionId) {
		toast("Vote withdrawn.");
		await loadAll();
		return;
	}
	const { error } = await db.from("poll_votes").insert({
		poll_id: pollId,
		option_id: optionId
	});
	if (error) return toast(error.message);
	await loadAll();
}
function showOpportunityForm() {
	const ctx = st$1.ctx;
	openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">OPPORTUNITY BOARD</p><h2>Post an opportunity</h2>
     <form id="opportunityForm">
       <div class="modal-field"><label for="opportunityCategory">TYPE</label><select id="opportunityCategory">${OPPORTUNITY_CATEGORIES.map((category) => `<option value="${category.id}">${category.label}</option>`).join("")}</select></div>
       <div class="modal-field"><label for="opportunityTitle">TITLE</label><input id="opportunityTitle" maxlength="120" required placeholder="e.g. Shop assistant needed at weekends" /></div>
       <div class="modal-field"><label for="opportunityBody">DETAILS</label><textarea id="opportunityBody" maxlength="2000" required placeholder="What is involved, what it pays, what you need"></textarea></div>
       <div class="modal-field"><label for="opportunityLocation">WHERE</label><input id="opportunityLocation" maxlength="160" placeholder="e.g. Etembe Street" /></div>
       <div class="modal-field"><label for="opportunityContact">HOW TO APPLY</label><input id="opportunityContact" maxlength="200" placeholder="e.g. Ask for Mama Ngozi at the shop" /></div>
       <p class="modal-note">Do not post another person's phone number without their permission.</p>
       <div class="modal-actions"><button class="button-primary" type="submit">Post to the board</button></div>
     </form>`, () => {
		$("opportunityForm").onsubmit = async (event) => {
			event.preventDefault();
			const { error } = await db.from("opportunity_posts").insert({
				community_id: ctx.communityId,
				category: $("opportunityCategory").value,
				title: $("opportunityTitle").value.trim(),
				body: $("opportunityBody").value.trim(),
				location_label: $("opportunityLocation").value.trim(),
				contact_note: $("opportunityContact").value.trim()
			});
			if (error) return toast(error.message);
			$("modalBackdrop").classList.add("hidden");
			toast("Posted to the board.");
			await loadAll();
		};
	});
}
async function closeOpportunity(id) {
	if (!await confirmAction("Close this opportunity", "It stays on the board marked closed so people who saw it know it has been filled.", "Close it")) return;
	const { error } = await db.from("opportunity_posts").update({ status: "closed" }).eq("id", id);
	if (error) return toast(error.message);
	toast("Marked closed.");
	await loadAll();
}
async function refreshCommunityStrip(ctx) {
	st$1.ctx = ctx;
	const highlight = $("deskHighlight");
	const badge = $("deskBadge");
	if (!ctx.communityId) {
		if (highlight) highlight.textContent = "Join your street to see notices, reports and polls.";
		if (badge) badge.textContent = "—";
		return;
	}
	const [notices, issues, polls, board] = await Promise.all([
		db.from("community_notices").select("id", {
			count: "exact",
			head: true
		}).eq("community_id", ctx.communityId).is("retracted_at", null),
		db.from("posts").select("id", {
			count: "exact",
			head: true
		}).eq("community_id", ctx.communityId).not("issue_reference", "is", null).neq("issue_status", "resolved"),
		db.from("community_polls").select("id", {
			count: "exact",
			head: true
		}).eq("community_id", ctx.communityId),
		db.from("opportunity_posts").select("id", {
			count: "exact",
			head: true
		}).eq("community_id", ctx.communityId).eq("status", "open")
	]);
	if (notices.error || issues.error || polls.error || board.error) {
		if (highlight) highlight.textContent = "Run the backend SQL to switch on the community desk.";
		if (badge) badge.textContent = "!";
		return;
	}
	const parts = [
		`${notices.count ?? 0} ${notices.count === 1 ? "notice" : "notices"}`,
		`${issues.count ?? 0} open ${issues.count === 1 ? "report" : "reports"}`,
		`${polls.count ?? 0} ${polls.count === 1 ? "poll" : "polls"}`,
		`${board.count ?? 0} ${board.count === 1 ? "opportunity" : "opportunities"}`
	];
	if (highlight) highlight.textContent = parts.join(" · ");
	if (badge) badge.textContent = String(notices.count ?? 0);
}
async function openCommunityDesk(ctx, tab) {
	st$1.ctx = ctx;
	if (tab) st$1.tab = tab;
	st$1.open = true;
	$("communityScreen")?.classList.remove("hidden");
	subscribeDesk();
	await loadAll();
}
function closeCommunityDesk() {
	st$1.open = false;
	unsubscribeDesk();
	$("communityScreen")?.classList.add("hidden");
}
function mountCommunityDesk() {
	$("communityClose")?.addEventListener("click", closeCommunityDesk);
	const strip = $("communityStrip");
	strip?.addEventListener("click", (event) => {
		const button = event.target.closest("[data-desk]");
		openCommunityDesk(st$1.ctx ?? {
			userId: "",
			communityId: null,
			communityName: "",
			isMod: false
		}, button?.dataset["desk"] ?? "notices");
	});
	strip?.querySelectorAll("[data-desk]").forEach((button) => {
		button.setAttribute("aria-controls", "communityScreen");
	});
}
/**
* Wallet, referrals and earnings — the typed browser side of
* supabase/migrations/20261206000000_monetization_ledger.sql.
*
* Every number here is computed by Postgres. This module never adds, subtracts
* or rounds a coin amount: it calls the database functions that do it inside a
* transaction, with row locks and idempotency keys. A browser cannot change a
* balance, and RLS keeps every wallet private to its owner.
*/
var n = (value) => {
	const num = Number(value);
	return Number.isFinite(num) ? num : 0;
};
function message(error, fallback) {
	const text = (error?.message ?? "").toLowerCase();
	if (!error) return fallback;
	if (text.includes("not enough coins")) return error.message;
	if (text.includes("withdrawals open")) return error.message;
	if (text.includes("already")) return error.message;
	if (text.includes("not allowed") || error.message?.includes("permission denied")) return "You are not allowed to do that.";
	return error.message || fallback;
}
async function walletSummary() {
	const { data, error } = await db.rpc("wallet_summary");
	if (error || !data) return null;
	const raw = data;
	return {
		purchased: n(raw["purchased"]),
		promo: n(raw["promo"]),
		available: n(raw["available"]),
		locked: n(raw["locked"]),
		pending: n(raw["pending"]),
		reserved: n(raw["reserved"]),
		lifetime_earned: n(raw["lifetime_earned"]),
		spent: n(raw["spent"]),
		withdrawn: n(raw["withdrawn"]),
		is_monetized: raw["is_monetized"] === true,
		referral_code: raw["referral_code"] ?? null,
		total_followers: n(raw["total_followers"]),
		active_followers: n(raw["active_followers"])
	};
}
async function listTransactions(limit = 20) {
	const { data, error } = await db.from("coin_transactions").select("id,bucket,kind,amount,direction,balance_after,description,reference,created_at").order("created_at", { ascending: false }).limit(limit);
	if (error) return [];
	return data ?? [];
}
async function referralSummary() {
	const { data } = await db.from("referrals").select("status,inviter_reward");
	const rows = data ?? [];
	const rewarded = rows.filter((row) => row.status === "rewarded");
	return {
		invited: rows.length,
		rewarded: rewarded.length,
		pending: rows.filter((row) => row.status === "pending").length,
		earned: rewarded.reduce((total, row) => total + n(row.inviter_reward), 0)
	};
}
async function activateMonetization() {
	const { data, error } = await db.rpc("activate_monetization");
	if (error) return {
		ok: false,
		message: message(error, "Could not activate monetization.")
	};
	const result = data;
	if (!result?.ok) return {
		ok: false,
		message: result?.reason === "already_monetized" ? "Monetization is already active on this account." : "Could not activate monetization."
	};
	return {
		ok: true,
		message: result.released ? `Monetization active. ${result.released} locked coins were released.` : "Monetization active."
	};
}
async function applyReferralCode(code) {
	const { data, error } = await db.rpc("apply_referral", { _code: code });
	if (error) return {
		ok: false,
		message: message(error, "Could not apply that invitation.")
	};
	const result = data;
	if (!result?.ok) {
		const reason = result?.reason;
		return {
			ok: false,
			message: reason === "unknown_code" ? "That invitation code was not found." : reason === "self_referral" ? "You cannot use your own invitation code." : reason === "already_referred" ? "An invitation has already been recorded for this account." : "Could not apply that invitation."
		};
	}
	return {
		ok: true,
		message: result.status === "rewarded" ? "Invitation accepted. The rewards are locked until monetization is activated." : "Invitation recorded. Rewards unlock once your email is confirmed."
	};
}
/** Records that this account was active today (active-follower rewards). */
async function touchActivity() {
	try {
		await db.rpc("touch_activity");
	} catch {}
}
/** Applies `?ref=CODE` once, after the visitor has an account and a session. */
async function captureReferralFromUrl() {
	try {
		const code = (new URL(window.location.href).searchParams.get("ref") ?? "").trim();
		if (!code) return null;
		if (sessionStorage.getItem("my-street:referral-applied") === code) return null;
		const result = await applyReferralCode(code);
		sessionStorage.setItem("my-street:referral-applied", code);
		return result.message;
	} catch {
		return null;
	}
}
/**
* The Wallet section inside the existing Profile page.
*
* It adds no new navigation and no new visual language: it is one more
* `settings-card` built from the same rows, buttons and notes the rest of the
* app uses. Every value comes from the database, and every button calls a
* SECURITY DEFINER function from the monetization and bank-transfer migrations.
*
* Nothing here can credit coins. A transfer is declared with a receipt and
* stays pending until an administrator approves it.
*/
var bound = false;
var busyNow = false;
var depositToken = newDepositToken();
var coins = (value) => `${value.toLocaleString(void 0, { maximumFractionDigits: 2 })} ${value === 1 ? "coin" : "coins"}`;
var naira = (value) => `₦${value.toLocaleString(void 0, { maximumFractionDigits: 2 })}`;
var BUCKET_LABELS = {
	purchased: "Purchased",
	promo: "Promotional",
	available: "Available",
	locked: "Locked",
	pending: "Pending",
	reserved: "Reserved",
	withdrawn: "Withdrawn",
	spent: "Spent"
};
var KIND_LABELS = {
	coin_purchase: "Coins purchased",
	monetization_fee: "Monetization activation",
	monetization_release: "Locked rewards released",
	referral_reward: "Referral reward",
	post_earning: "Post earnings",
	follower_reward: "Follower reward",
	group_earning: "Group earnings",
	group_activation_fee: "Group activation",
	business_verification_fee: "Business verification",
	map_listing_fee: "Map listing",
	group_pin_fee: "Group pin",
	sponsorship_fee: "Sponsorship",
	withdrawal_request: "Withdrawal reserved",
	withdrawal_paid: "Withdrawal paid",
	withdrawal_refund: "Withdrawal returned",
	admin_adjustment: "Adjustment",
	earning_release: "Earnings released"
};
var STATUS_LABELS = {
	pending: "Pending",
	requested: "Pending",
	under_review: "Under review",
	approved: "Approved",
	processing: "Processing",
	paid: "Paid",
	rejected: "Rejected"
};
function balancesHtml(wallet) {
	const rows = [
		[
			"Available",
			wallet.available,
			"Ready to spend or withdraw"
		],
		[
			"Pending",
			wallet.pending,
			"Inside the three-day hold"
		],
		[
			"Locked",
			wallet.locked,
			"Released when you activate monetization"
		],
		[
			"Purchased",
			wallet.purchased,
			"Bought by bank transfer"
		],
		[
			"Promotional",
			wallet.promo,
			"Bonus coins"
		],
		[
			"Reserved",
			wallet.reserved,
			"Held by a withdrawal request"
		]
	];
	return `
    <div class="setting-row">
      <div class="setting-icon mint"><svg viewBox="0 0 24 24"><path d="M4 8h16v10H4z" /><path d="M4 8l4-4h8l4 4" /><circle cx="12" cy="13" r="2" /></svg></div>
      <div><strong>${esc(coins(wallet.available))}</strong><span>Available to spend</span></div>
      <span class="check-mark">${wallet.is_monetized ? "Monetized" : "Not monetized"}</span>
    </div>
    ${rows.filter(([label]) => label !== "Available").map(([label, value, note]) => `
      <div class="setting-row">
        <div><strong>${value.toLocaleString(void 0, { maximumFractionDigits: 2 })}</strong><span>${esc(label)} — ${esc(note)}</span></div>
      </div>`).join("")}
    <p class="tiny-note">Lifetime earned ${esc(coins(wallet.lifetime_earned))} · spent ${esc(coins(wallet.spent))} · withdrawn ${esc(coins(wallet.withdrawn))}</p>
  `;
}
function transactionsHtml(rows) {
	if (!rows.length) return `<p class="tiny-note">No wallet activity yet.</p>`;
	return rows.map((row) => {
		const amount = Number(row.amount) || 0;
		const sign = row.direction === "credit" ? "+" : "−";
		return `
        <div class="setting-row">
          <div>
            <strong>${esc(KIND_LABELS[row.kind] ?? row.kind)} ${sign}${amount.toLocaleString(void 0, { maximumFractionDigits: 2 })}</strong>
            <span>${esc(row.description || BUCKET_LABELS[row.bucket] || row.bucket)} · ${esc(fmt(row.created_at))}</span>
          </div>
          <span class="check-mark">${esc(BUCKET_LABELS[row.bucket] ?? row.bucket)}</span>
        </div>`;
	}).join("");
}
function buyCoinsHtml(wallet) {
	return `
    <div class="setting-row">
      <div class="setting-icon mint"><svg viewBox="0 0 24 24"><path d="M4 8h16v10H4z" /><path d="M4 8l4-4h8l4 4" /></svg></div>
      <div><strong>${esc(OFFICIAL_ACCOUNT.name)}</strong><span>${esc(OFFICIAL_ACCOUNT.bank)} · ${esc(OFFICIAL_ACCOUNT.currency)} · 1 coin = ${esc(naira(1))}</span></div>
      <span class="check-mark">OFFICIAL</span>
    </div>
    <div class="setting-input-row">
      <input id="officialAccountNumber" readonly value="${esc(OFFICIAL_ACCOUNT.number)}" aria-label="Official account number" />
      <button class="button-secondary small-button" id="copyAccountNumber" type="button">Copy</button>
    </div>
    <ol class="tiny-note" style="padding-left:18px;margin:10px 0">
      <li>Enter the amount of coins you want to purchase.</li>
      <li>Transfer the exact amount to the official My Street account above.</li>
      <li>Use your My Street username as the transfer narration.</li>
      <li>Upload a screenshot of your successful transfer receipt.</li>
      <li>Click "I Have Sent Payment".</li>
    </ol>
    <p class="tiny-note">Minimum purchase ${esc(coins(500))}. Coins are credited only after an administrator confirms the transfer.</p>
    <label class="field-label" for="buyAmount">Amount in naira</label>
    <input id="buyAmount" type="number" inputmode="numeric" min="500" step="50" value="500" />
    <p class="tiny-note" id="buyCoinsPreview">You will receive ${esc(coins(500))}.</p>
    <label class="field-label" for="buyReceipt">Transfer receipt screenshot</label>
    <input id="buyReceipt" type="file" accept="image/png,image/jpeg,image/webp" />
    <label class="tiny-note" style="display:flex;gap:8px;align-items:flex-start;margin:10px 0">
      <input type="checkbox" id="buyConfirm" />
      <span>I confirm that I have transferred the correct amount.</span>
    </label>
    <button class="button-primary full-width" id="buyCoinsSubmit" type="button">I Have Sent Payment</button>
    <p class="tiny-note">Available balance: ${esc(coins(wallet.available))}.</p>`;
}
function bindBuyCoins(wallet) {
	const amount = $("buyAmount");
	const preview = $("buyCoinsPreview");
	const copy = $("copyAccountNumber");
	const submit = $("buyCoinsSubmit");
	if (!amount || !preview || !submit) return;
	const updatePreview = () => {
		const value = Number(amount.value);
		preview.textContent = Number.isFinite(value) && value > 0 ? `You will receive ${coins(value * 1)}.` : `Enter at least ${naira(500)}.`;
	};
	amount.oninput = updatePreview;
	updatePreview();
	if (copy) copy.onclick = async () => {
		try {
			await navigator.clipboard.writeText(OFFICIAL_ACCOUNT.number);
			toast("Account number copied.");
		} catch {
			$("officialAccountNumber")?.select();
			toast("Press copy on your keyboard.");
		}
	};
	submit.onclick = async () => {
		if (busyNow) return;
		const value = Number(amount.value);
		const receipt = $("buyReceipt")?.files?.[0] ?? null;
		const confirmed = $("buyConfirm")?.checked === true;
		if (!Number.isFinite(value) || value < 500) return toast(`The minimum purchase is ${naira(500)}.`);
		if (value !== Math.floor(value)) return toast("Enter a whole naira amount.");
		if (!receipt) return toast("Upload the transfer receipt screenshot.");
		if (!confirmed) return toast("Tick the confirmation box after sending the transfer.");
		if (!await confirmAction("Confirm your transfer", `You sent ${naira(value)} to ${OFFICIAL_ACCOUNT.bank} ${OFFICIAL_ACCOUNT.number} (${OFFICIAL_ACCOUNT.name}) for ${coins(value)}. Your coins stay pending until an administrator confirms the payment.`, "I have sent it")) return;
		busyNow = true;
		busy(submit, true, "Sending…");
		const result = await submitDeposit({
			amount: value,
			receipt,
			clientToken: depositToken,
			narration: ""
		});
		busy(submit, false);
		busyNow = false;
		if (!result.ok) return toast(result.message);
		depositToken = newDepositToken();
		toast(result.message);
		await refresh();
	};
	const note = $("withdrawalNote");
	if (note) note.textContent = `Available ${coins(wallet.available)}. Cash out is open on the 1st–7th of each month; requests are reviewed before any money is sent.`;
}
function depositsHtml(rows) {
	if (!rows.length) return `<p class="tiny-note">No coin purchases declared yet.</p>`;
	return rows.map((row) => `
      <div class="setting-row">
        <div>
          <strong>${esc(naira(row.amount))} · ${esc(coins(row.coins))}</strong>
          <span>${esc(STATUS_LABELS[row.status] ?? row.status)} · ${esc(fmt(row.created_at))}${row.review_note ? ` · ${esc(row.review_note)}` : ""}</span>
        </div>
        <span class="check-mark">${row.status === "approved" ? "Credited" : row.status === "rejected" ? "Rejected" : "Pending"}</span>
      </div>`).join("");
}
function withdrawalsHtml(rows) {
	if (!rows.length) return `<p class="tiny-note">No withdrawal requests yet.</p>`;
	return rows.map((row) => `
      <div class="setting-row">
        <div>
          <strong>${esc(coins(row.amount))} · ${esc(naira(row.net))} net</strong>
          <span>${esc(STATUS_LABELS[row.status] ?? row.status)} · ${esc(row.bank_name)} ${esc(row.account_number)} · ${esc(fmt(row.created_at))}${row.review_note ? ` · ${esc(row.review_note)}` : ""}</span>
        </div>
        <span class="check-mark">${esc(STATUS_LABELS[row.status] ?? row.status)}</span>
      </div>`).join("");
}
function render(wallet) {
	const balance = $("walletBalance");
	const note = $("walletMonetizationNote");
	const activate = $("activateMonetizationButton");
	if (!balance || !note || !activate) return;
	if (!wallet) {
		balance.innerHTML = `<p class="tiny-note">Run the monetization migration in Supabase to open the wallet.</p>`;
		note.textContent = "";
		activate.classList.add("hidden");
		const panel = $("buyCoinsPanel");
		if (panel) panel.innerHTML = `<p class="tiny-note">Buying coins opens once the wallet migration has run.</p>`;
		return;
	}
	balance.innerHTML = balancesHtml(wallet);
	activate.classList.toggle("hidden", wallet.is_monetized);
	note.textContent = wallet.is_monetized ? `Monetization is active. ${wallet.total_followers.toLocaleString()} followers, ${wallet.active_followers.toLocaleString()} active this month.` : "Activate monetization once for 50 coins to release locked rewards and start earning.";
	const linkInput = $("referralLinkInput");
	if (linkInput && wallet.referral_code) linkInput.value = `${window.location.origin}/?ref=${wallet.referral_code}`;
	const panel = $("buyCoinsPanel");
	if (panel) {
		panel.innerHTML = buyCoinsHtml(wallet);
		bindBuyCoins(wallet);
	}
}
async function refresh() {
	const [wallet, transactions, referrals, withdrawals, deposits] = await Promise.all([
		walletSummary(),
		listTransactions(),
		referralSummary(),
		listMyWithdrawals(),
		listMyDeposits()
	]);
	render(wallet);
	const list = $("walletTransactions");
	if (list) list.innerHTML = transactionsHtml(transactions);
	const stats = $("referralStats");
	if (stats) stats.textContent = referrals.invited ? `${referrals.rewarded} of ${referrals.invited} invitations rewarded · ${coins(referrals.earned)} earned · ${referrals.pending} pending` : "No invitations yet. Share your link with a neighbour.";
	const history = $("withdrawalHistory");
	if (history) history.innerHTML = withdrawalsHtml(withdrawals);
	const depositList = $("depositHistory");
	if (depositList) depositList.innerHTML = depositsHtml(deposits);
}
function ineligibleHtml(eligibility) {
	if (eligibility.blocked) return `<button class="modal-close" aria-label="Close">×</button>
      <p class="eyebrow">WALLET</p><h2>Cash out unavailable</h2>
      <p>This account cannot withdraw while it is suspended or banned. Contact an administrator if you believe this is wrong.</p>
      <div class="modal-actions"><button class="button-secondary" id="withdrawClose">Close</button></div>`;
	return `<button class="modal-close" aria-label="Close">×</button>
    <p class="eyebrow">WALLET</p><h2>Cash out unavailable</h2>
    <p>Cash withdrawals are available only to Verified Residents and Verified Businesses. Complete verification to unlock withdrawals.</p>
    <p class="tiny-note">${eligibility.business ? "Your business verification is still in review." : "Open Verification in your profile to submit your residency or business documents."}</p>
    <div class="modal-actions"><button class="button-secondary" id="withdrawClose">Close</button></div>`;
}
function openWithdrawModal(wallet) {
	const max = Math.floor(wallet.available);
	openModal(`<button class="modal-close" aria-label="Close">×</button>
    <p class="eyebrow">WALLET</p>
    <h2>Cash out</h2>
    <p class="tiny-note">Minimum ${esc(coins(MIN_WITHDRAWAL))}. A ${WITHDRAWAL_FEE_RATE * 100}% fee applies, so ${esc(coins(MIN_WITHDRAWAL))} pays ${esc(naira(MIN_WITHDRAWAL * (1 - WITHDRAWAL_FEE_RATE)))}. Requests open on the 1st and close on the 7th.</p>
    <label class="field-label" for="withdrawAmount">Coins to withdraw</label>
    <input id="withdrawAmount" type="number" min="${MIN_WITHDRAWAL}" step="50" value="${Math.max(MIN_WITHDRAWAL, Math.min(max, 5e3))}" />
    <p class="tiny-note" id="withdrawPreview"></p>
    <label class="field-label" for="withdrawBank">Bank or payment institution</label>
    <select id="withdrawBank">
      <option value="">Select your bank</option>
      ${NIGERIAN_BANKS.map((bank) => `<option value="${esc(bank)}">${esc(bank)}</option>`).join("")}
    </select>
    <label class="field-label" for="withdrawNumber">Account number</label>
    <input id="withdrawNumber" inputmode="numeric" maxlength="10" placeholder="10 digits" />
    <label class="field-label" for="withdrawName">Account holder's full name</label>
    <input id="withdrawName" maxlength="80" placeholder="Exactly as the bank has it" />
    <label class="field-label" for="withdrawPhone">Phone for payment notifications (optional)</label>
    <input id="withdrawPhone" inputmode="tel" maxlength="20" placeholder="e.g. 08012345678" />
    <p class="tiny-note">Enter your own bank details. Never send money to an account claiming to represent My Street unless it matches the official account shown under Buy coins.</p>
    <div class="modal-actions">
      <button class="button-secondary" id="withdrawCancel">Cancel</button>
      <button class="button-primary" id="withdrawSubmit">Review request</button>
    </div>`, () => {
		const amount = $("withdrawAmount");
		const preview = $("withdrawPreview");
		const update = () => {
			const value = Number(amount.value);
			if (!Number.isFinite(value) || value < 1e3) {
				preview.textContent = `Minimum ${coins(MIN_WITHDRAWAL)}.`;
				return;
			}
			const fee = value * WITHDRAWAL_FEE_RATE;
			preview.textContent = `Fee ${naira(fee)} · you receive ${naira(value - fee)} (${coins(value - fee)}).`;
		};
		amount.oninput = update;
		update();
		$("withdrawCancel").onclick = () => closeModal();
		$("withdrawSubmit").onclick = async () => {
			const value = Number(amount.value);
			const bankName = $("withdrawBank").value.trim();
			const accountNumber = $("withdrawNumber").value.trim();
			const accountName = $("withdrawName").value.trim();
			const phone = $("withdrawPhone").value.trim();
			const button = $("withdrawSubmit");
			if (!Number.isFinite(value) || value < 1e3) return toast(`The minimum withdrawal is ${coins(MIN_WITHDRAWAL)}.`);
			if (value > max) return toast(`You only have ${coins(max)} available.`);
			if (!bankName) return toast("Choose your bank.");
			if (!/^[0-9]{10}$/.test(accountNumber)) return toast("Enter a 10-digit account number.");
			if (!accountName) return toast("Enter the account holder's name.");
			const fee = value * WITHDRAWAL_FEE_RATE;
			if (!await confirmAction("Confirm your cash out", `Coins to withdraw: ${coins(value)}. Naira to receive: ${naira(value - fee)} (fee ${naira(fee)}). Bank: ${bankName}. Account: ${accountNumber}. Holder: ${accountName}. Your coins are reserved while the request is reviewed and are returned if it is rejected.`, "Submit request")) return;
			busy(button, true, "Submitting…");
			const result = await requestWithdrawal({
				amount: value,
				bankName,
				accountNumber,
				accountName,
				phone
			});
			busy(button, false);
			if (!result.ok) return toast(result.message);
			closeModal();
			toast(`Withdrawal requested. ${naira(result.net ?? 0)} is waiting for review.`);
			await refresh();
		};
	});
}
async function beginWithdraw() {
	const wallet = await walletSummary();
	if (!wallet) return toast("The wallet is not available yet.");
	let eligibility;
	try {
		eligibility = await withdrawalEligibility();
	} catch {
		eligibility = {
			eligible: false,
			resident: false,
			business: false,
			blocked: false,
			reason: "unknown"
		};
	}
	if (!eligibility.eligible && eligibility.reason !== "unknown") {
		openModal(ineligibleHtml(eligibility), () => {
			$("withdrawClose").onclick = () => closeModal();
		});
		return;
	}
	if (wallet.available < 1e3) return toast(`You need at least ${coins(MIN_WITHDRAWAL)} available to cash out.`);
	openWithdrawModal(wallet);
}
async function hydrateWallet() {
	try {
		await touchActivity();
		const message = await captureReferralFromUrl();
		if (message) toast(message);
	} catch {}
	await refresh();
}
function initWallet() {
	if (bound) return;
	bound = true;
	$("activateMonetizationButton").onclick = async () => {
		if (busyNow) return;
		busyNow = true;
		const button = $("activateMonetizationButton");
		busy(button, true, "Activating…");
		const result = await activateMonetization();
		busy(button, false);
		busyNow = false;
		toast(result.message);
		if (result.ok) await refresh();
	};
	$("copyReferralButton").onclick = async () => {
		const input = $("referralLinkInput");
		if (!input?.value) return toast("Your invitation link is not ready yet.");
		try {
			await navigator.clipboard.writeText(input.value);
			toast("Invitation link copied.");
		} catch {
			input.select();
			toast("Press copy on your keyboard.");
		}
	};
	$("shareReferralButton").onclick = async () => {
		const input = $("referralLinkInput");
		if (!input?.value) return toast("Your invitation link is not ready yet.");
		const text = "Join me on MY STREET — one street, one people.";
		if (navigator.share) try {
			await navigator.share({
				title: "MY STREET",
				text,
				url: input.value
			});
			return;
		} catch {}
		window.open(`https://wa.me/?text=${encodeURIComponent(`${text} ${input.value}`)}`, "_blank", "noopener");
	};
	$("withdrawButton").onclick = () => {
		beginWithdraw();
	};
}
var jitsiApi = null;
var containerEl = null;
function loadJitsiScript() {
	return new Promise((resolve, reject) => {
		if (window.JitsiMeetExternalAPI) return resolve();
		const existing = document.querySelector("script[data-jitsi=\"1\"]");
		if (existing) {
			existing.addEventListener("load", () => resolve());
			existing.addEventListener("error", () => reject(/* @__PURE__ */ new Error("Jitsi script failed to load")));
			return;
		}
		const script = document.createElement("script");
		script.src = "https://meet.jit.si/external_api.js";
		script.async = true;
		script.setAttribute("data-jitsi", "1");
		script.onload = () => resolve();
		script.onerror = () => reject(/* @__PURE__ */ new Error("Jitsi script failed to load"));
		document.head.appendChild(script);
	});
}
async function openJitsiCall(opts) {
	await loadJitsiScript();
	const API = window.JitsiMeetExternalAPI;
	if (!API) throw new Error("Jitsi is unavailable on this device");
	const host = document.createElement("div");
	host.id = "jitsi-call-host";
	host.style.position = "fixed";
	host.style.inset = "0";
	host.style.zIndex = "9999";
	host.style.background = "#0b1220";
	document.body.appendChild(host);
	containerEl = host;
	const api = new API("meet.jit.si", {
		roomName: opts.roomName,
		parentNode: host,
		prejoinPageEnabled: false,
		startWithVideoMuted: opts.audioOnly,
		userInfo: { displayName: opts.displayName || "My Street" },
		toolbarButtons: [
			"microphone",
			"camera",
			"hangup",
			"chat",
			"tileview"
		],
		disableDeepLinking: true
	});
	jitsiApi = api;
	api.addListener("readyToClose", () => {
		closeJitsiCall();
		opts.onHangup?.();
	});
	api.addListener("videoConferenceLeft", () => {
		closeJitsiCall();
		opts.onHangup?.();
	});
	opts.onReady?.();
	return api;
}
function closeJitsiCall() {
	try {
		jitsiApi?.dispose?.();
	} catch {}
	jitsiApi = null;
	if (containerEl) {
		containerEl.remove();
		containerEl = null;
	}
}
async function createCallSession(params) {
	const id = crypto.randomUUID();
	const sorted = params.context_type === "dm" && params.recipient_id ? [params.caller_id, params.recipient_id].sort().join("-") : params.street_id || "";
	const roomName = params.context_type === "dm" ? `app-dm-${sorted}-${id}` : `app-street-${params.street_id}-${id}`;
	const { data, error } = await db.from("call_sessions").insert({
		id,
		call_type: params.call_type,
		context_type: params.context_type,
		room_name: roomName,
		caller_id: params.caller_id,
		recipient_id: params.recipient_id ?? null,
		street_id: params.street_id ?? null,
		status: "ringing"
	}).select().single();
	if (error) {
		console.error("createCallSession", error);
		return null;
	}
	return data ?? null;
}
async function updateCallStatus(id, status) {
	const patch = { status };
	if (status === "accepted") patch["accepted_at"] = (/* @__PURE__ */ new Date()).toISOString();
	if (status === "ended" || status === "missed" || status === "declined" || status === "expired") patch["ended_at"] = (/* @__PURE__ */ new Date()).toISOString();
	await db.from("call_sessions").update(patch).eq("id", id);
}
var st = {
	userId: "",
	email: "",
	name: "",
	username: "",
	profile: null,
	communityId: null,
	communities: [],
	follows: [],
	groups: [],
	posts: [],
	media: /* @__PURE__ */ new Map(),
	saved: /* @__PURE__ */ new Set(),
	openComments: /* @__PURE__ */ new Set(),
	comments: /* @__PURE__ */ new Map(),
	names: /* @__PURE__ */ new Map(),
	filter: "all",
	search: "",
	scope: "street",
	page: 20,
	hasMore: false,
	conversations: [],
	activeConversation: null,
	messages: [],
	chatFilter: "all",
	chatSearch: "",
	messageSearch: "",
	replyTo: null,
	blocked: [],
	notifications: [],
	savedPosts: [],
	commentReactions: /* @__PURE__ */ new Map(),
	neighbours: [],
	businessFollows: [],
	typing: [],
	messagesHasMore: false,
	messagesLoadingOlder: false,
	sending: false,
	isMod: false,
	isAdmin: false,
	businessId: null,
	businessState: ""
};
var messageChannel = null;
var typingChannel = null;
var feedChannel = null;
var feedTimer;
var typingClear;
var typingSentAt = 0;
var recorder = null;
var mapMounted = false;
var MESSAGE_PAGE = 100;
var GOOGLE_SVG = "<svg width=\"18\" height=\"18\" aria-hidden=\"true\" viewBox=\"0 0 24 24\"><path fill=\"#4285F4\" d=\"M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z\"/><path fill=\"#34A853\" d=\"M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z\"/><path fill=\"#FBBC05\" d=\"M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z\"/><path fill=\"#EA4335\" d=\"M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z\"/></svg>";
function switchTab(name) {
	document.querySelectorAll(".nav-item").forEach((i) => i.classList.toggle("active", i.dataset["tab"] === name));
	document.querySelectorAll("[data-drawer-tab]").forEach((i) => i.classList.toggle("active", i.dataset["drawerTab"] === name));
	const section = document.getElementById("topbarSection");
	if (section) section.textContent = name.charAt(0).toUpperCase() + name.slice(1);
	document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === `view-${name}`));
	if (name === "chat" && st.userId) loadConversations();
	if (name === "map") {
		mountMap();
		window.dispatchEvent(new CustomEvent("my-street:map-visible", { detail: st.communityId }));
	}
	if (name === "profile") refreshProfileExtras();
	window.scrollTo(0, 0);
}
var current = () => st.communities.find((c) => c.id === st.communityId) ?? null;
async function mountMap() {
	const root = document.getElementById("etembeMapRoot");
	if (!root) return;
	if (mapMounted) {
		window.dispatchEvent(new CustomEvent("my-street:map-visible", { detail: st.communityId }));
		return;
	}
	mapMounted = true;
	const [{ createRoot }, react, mod] = await Promise.all([
		import("../_libs/react-dom+scheduler.mjs").then((n) => /* @__PURE__ */ __toESM(n.t())),
		import("../_libs/react+tanstack__react-query.mjs").then((n) => /* @__PURE__ */ __toESM(n.r())),
		import("./EtembeMap-BR0IijEv.mjs")
	]);
	createRoot(root).render(react.createElement(mod.default));
	window.setTimeout(() => window.dispatchEvent(new CustomEvent("my-street:map-visible", { detail: st.communityId })), 500);
}
function showAuth(mode = "signin") {
	const up = mode === "signup";
	openModal(`<p class="eyebrow">WELCOME TO MY STREET</p><h2>${up ? "Create your account" : "Sign in"}</h2><p>One street, one people. Your street has its own internet.</p>
  <button class="google-button" id="googleBtn" type="button">${GOOGLE_SVG}Continue with Google</button>
  <div class="auth-divider">OR</div>
  <form id="authForm">${up ? "<div class=\"modal-field\"><label for=\"authName\">YOUR NAME</label><input id=\"authName\" maxlength=\"40\" autocomplete=\"name\" required /></div><div class=\"modal-field\"><label for=\"authUsername\">USERNAME</label><input id=\"authUsername\" maxlength=\"20\" pattern=\"[a-z0-9_]{3,20}\" placeholder=\"e.g. etembe_peter\" autocomplete=\"username\" autocapitalize=\"none\" required /></div>" : ""}
  <div class="modal-field"><label for="authEmail">EMAIL</label><input id="authEmail" type="email" autocomplete="email" required /></div>
  <div class="modal-field"><label for="authPassword">PASSWORD</label><input id="authPassword" type="password" minlength="6" autocomplete="${up ? "new-password" : "current-password"}" required /></div>
  <div class="modal-actions"><button class="button-secondary" type="button" id="authSwitch">${up ? "I have an account" : "Create account"}</button><button class="button-primary" type="submit">${up ? "Sign up" : "Sign in"}</button></div></form>`, () => {
		$("authSwitch").onclick = () => showAuth(up ? "signin" : "signup");
		$("googleBtn").onclick = async () => {
			const result = await signInWithGoogle();
			if (result.error) toast(result.error.message);
		};
		$("authForm").onsubmit = async (e) => {
			e.preventDefault();
			const email = $("authEmail").value.trim();
			const password = $("authPassword").value;
			const submit = $("authForm").querySelector("button[type=\"submit\"]");
			if (submit) {
				submit.disabled = true;
				submit.textContent = up ? "Signing up…" : "Signing in…";
			}
			try {
				if (up) {
					const { needsEmailConfirmation } = await signUpWithEmail(email, password, $("authUsername").value, $("authName").value.trim());
					if (needsEmailConfirmation) {
						openModal(`<p class="eyebrow">ALMOST THERE</p><h2>Check your email</h2><p>We sent a confirmation link to ${esc(email)}. Open it to finish signing up.</p><div class="modal-actions"><button class="button-primary" id="backToSignIn">Back to sign in</button></div>`, () => {
							$("backToSignIn").onclick = () => showAuth("signin");
						}, true);
						return;
					}
					toast("Welcome to My Street.");
				} else {
					await signInWithEmail(email, password);
					toast("Signed in.");
				}
				closeModal();
			} catch (error) {
				toast(error instanceof Error ? error.message : "Something went wrong. Please try again.");
				if (submit) {
					submit.disabled = false;
					submit.textContent = up ? "Sign up" : "Sign in";
				}
			}
		};
	}, true);
}
async function loadCommunities() {
	const { data: mem } = await supabase.from("memberships").select("community_id");
	const ids = (mem ?? []).map((m) => m.community_id);
	const { data: follows } = await db.from("community_follows").select("community_id");
	const followIds = (follows ?? []).map((row) => row.community_id);
	const all = [.../* @__PURE__ */ new Set([...ids, ...followIds])];
	if (!all.length) {
		st.communities = [];
		st.follows = [];
		return;
	}
	const { data } = await supabase.from("communities").select("id,name,kind,area,status").in("id", all);
	const rows = data ?? [];
	st.communities = rows.filter((c) => ids.includes(c.id));
	st.follows = rows.filter((c) => followIds.includes(c.id) && !ids.includes(c.id));
}
async function setCurrent(id) {
	st.communityId = id;
	await supabase.from("profiles").update({ community_id: id }).eq("id", st.userId);
	renderTop();
	renderProfile();
	subscribeToFeed();
	await loadFeed(true);
	if (st.userId) await Promise.all([
		loadConversations(),
		loadBlocked(),
		loadFollows()
	]);
	window.dispatchEvent(new CustomEvent("my-street:community-changed", { detail: st.communityId }));
	refreshCommunityStrip({
		userId: st.userId,
		communityId: st.communityId,
		communityName: current()?.name ?? "",
		isMod: st.isMod
	});
}
async function joinCommunity(c) {
	const { error } = await supabase.from("memberships").insert({ community_id: c.id });
	if (error && !error.message.includes("duplicate")) return toast("Couldn't join. Please try again.");
	await db.from("community_follows").insert({ community_id: c.id }).then(() => void 0, () => void 0);
	await loadCommunities();
	await setCurrent(c.id);
	closeModal();
	toast(`Welcome to ${c.name}.`);
}
async function followCommunity(c, follow) {
	const { error } = follow ? await db.from("community_follows").insert({ community_id: c.id }) : await db.from("community_follows").delete().eq("community_id", c.id);
	if (error) return toast("Couldn't update your follows.");
	await loadCommunities();
	await loadFollows();
	await loadFeed(true);
	toast(follow ? `Following ${c.name}.` : `Stopped following ${c.name}.`);
}
async function loadFollows() {
	$("followList").innerHTML = st.follows.length ? st.follows.map((c) => `<div class="community-row"><span><strong>${esc(c.name)}</strong><small>${esc(c.kind)}${c.area ? " · " + esc(c.area) : ""}</small></span><button class="connect-button" data-unfollow="${c.id}">Unfollow</button></div>`).join("") : "<p class=\"tiny-note\">You are not following other communities.</p>";
}
function showCommunityPicker(locked = false) {
	openModal(`${locked ? "" : "<button class=\"modal-close\" aria-label=\"Close\">×</button>"}<p class="eyebrow">YOUR COMMUNITY</p><h2>Find your street</h2><p>Search for a street, estate, village, layout or landmark near you.</p>
  <div class="modal-field"><label for="communitySearch">SEARCH</label><input id="communitySearch" placeholder="e.g. Etembe Street" autocomplete="off" /></div>
  <div id="communityResults"></div>
  <p class="modal-note">Can't find it? <button class="text-action" id="requestCommunity" type="button">Create a group</button></p>`, () => {
		const input = $("communitySearch");
		let timer;
		const run = async () => {
			const q = input.value.trim();
			const box = $("communityResults");
			if (q.length < 2) {
				box.innerHTML = "<p class=\"tiny-note\">Type at least 2 letters.</p>";
				return;
			}
			const safe = q.replace(/[%_,()]/g, " ");
			const { data, error } = await supabase.from("communities").select("id,name,kind,area,status").or(`name.ilike.%${safe}%,area.ilike.%${safe}%`).limit(20);
			if (error) {
				box.innerHTML = "<p class=\"tiny-note\">Search failed. Try again.</p>";
				return;
			}
			const rows = data ?? [];
			const isMember = (id) => st.communities.some((m) => m.id === id);
			const isFollowed = (id) => st.follows.some((m) => m.id === id) || isMember(id);
			box.innerHTML = rows.length ? rows.map((c, i) => `<div class="community-row"><span><strong>${esc(c.name)}</strong><small>${esc(c.kind)}${c.area ? " · " + esc(c.area) : ""} · ${c.status === "verified" ? "Verified" : "Not yet verified"}</small></span>
        ${isMember(c.id) ? "<span class=\"check-mark\">✓</span>" : `<button class="connect-button" data-join="${i}">Join</button>`}
        <button class="connect-button" data-follow="${i}">${isFollowed(c.id) ? "Unfollow" : "Follow"}</button></div>`).join("") : "<p class=\"tiny-note\">No communities match yet. Create a group for this place.</p>";
			box.querySelectorAll("[data-join]").forEach((b) => b.onclick = () => {
				const r = rows[Number(b.dataset["join"])];
				if (r) joinCommunity(r);
			});
			box.querySelectorAll("[data-follow]").forEach((b) => b.onclick = () => {
				const r = rows[Number(b.dataset["follow"])];
				if (r) followCommunity(r, !isFollowed(r.id));
			});
		};
		input.oninput = () => {
			clearTimeout(timer);
			timer = setTimeout(run, 250);
		};
		run();
		$("requestCommunity").onclick = () => {
			closeModal();
			openGroups("create");
		};
	}, locked);
}
function feedCommunityIds() {
	if (st.scope === "street") return st.communityId ? [st.communityId] : [];
	const groupCommunities = st.groups.map((group) => group.community_id).filter((id) => Boolean(id));
	return [.../* @__PURE__ */ new Set([
		...st.communities.map((c) => c.id),
		...st.follows.map((c) => c.id),
		...groupCommunities
	])];
}
function mapPost(p) {
	return {
		id: p.id,
		author_id: p.author_id,
		community_id: p.community_id,
		category: p.category,
		body: p.body,
		hidden: p.hidden,
		created_at: p.created_at,
		media_path: p.media_path ?? null,
		video_url: p.video_url ?? null,
		edited_at: p.edited_at ?? null,
		location_label: p.location_label ?? null,
		issue_type: p.issue_type ?? null,
		post_type: p.post_type ?? null,
		status: p.status ?? "open",
		price: p.price === null || p.price === void 0 ? null : Number(p.price),
		issue_reference: p.issue_reference ?? null,
		issue_status: p.issue_status ?? "submitted",
		likes: (p.reactions ?? []).length,
		liked: (p.reactions ?? []).some((r) => r.user_id === st.userId),
		commentCount: (p.comments ?? []).length
	};
}
/** Search, category filter and paging all run in the database, not on the screen. */
async function loadFeed(reset = true, size) {
	const ids = feedCommunityIds();
	const groupIds = st.groups.map((group) => group.id);
	if (st.scope === "street" && !ids.length) {
		st.posts = [];
		st.hasMore = false;
		renderFeed();
		return;
	}
	const pageSize = size ?? st.page;
	const from = reset ? 0 : st.posts.length;
	const owners = [...new Set(st.businessFollows.map((b) => b.owner_id).filter(Boolean))];
	let query = supabase.from("posts").select("*, reactions(user_id), comments(id)");
	if (st.scope === "following") {
		const clauses = [];
		if (ids.length) clauses.push(`community_id.in.(${ids.join(",")})`);
		if (groupIds.length) clauses.push(`group_id.in.(${groupIds.join(",")})`);
		if (owners.length) clauses.push(`author_id.in.(${owners.join(",")})`);
		if (!clauses.length) {
			st.posts = [];
			st.hasMore = false;
			renderFeed();
			return;
		}
		query = query.or(clauses.join(","));
	} else query = query.in("community_id", ids);
	if (st.filter !== "all") query = query.eq("category", st.filter);
	const term = st.search.trim().replace(/[%,()*]/g, " ").slice(0, 60);
	if (term) query = query.ilike("body", `%${term}%`);
	const { data, error } = await query.order("pinned_at", {
		ascending: false,
		nullsFirst: false
	}).order("created_at", { ascending: false }).range(from, from + pageSize - 1);
	if (error) {
		toast("Couldn't load posts.");
		return;
	}
	const rows = data ?? [];
	const mapped = rows.map(mapPost);
	st.posts = reset ? mapped : [...st.posts, ...mapped];
	st.hasMore = rows.length === pageSize;
	await loadNames(st.posts.map((p) => p.author_id));
	await loadPostMedia(st.posts.map((p) => p.media_path).filter((path) => Boolean(path)));
	renderFeed();
}
/** Every saved post, not only the page that happens to be loaded. */
async function loadSavedPosts() {
	if (!st.userId) return;
	const { data } = await supabase.from("saves").select("post_id");
	const ids = (data ?? []).map((row) => row.post_id);
	st.saved = new Set(ids);
	if (!ids.length) {
		st.savedPosts = [];
		renderSaved();
		return;
	}
	const { data: rows, error } = await supabase.from("posts").select("*, reactions(user_id), comments(id)").in("id", ids).order("created_at", { ascending: false }).limit(100);
	if (error) {
		renderSaved();
		return;
	}
	const mapped = (rows ?? []).map(mapPost);
	await loadNames(mapped.map((p) => p.author_id));
	await loadPostMedia(mapped.map((p) => p.media_path).filter((path) => Boolean(path)));
	st.savedPosts = mapped;
	renderSaved();
}
function subscribeToFeed() {
	if (feedChannel) {
		supabase.removeChannel(feedChannel);
		feedChannel = null;
	}
	if (!st.communityId) return;
	feedChannel = supabase.channel(`feed-${st.communityId}-${crypto.randomUUID()}`).on("postgres_changes", {
		event: "*",
		schema: "public",
		table: "posts"
	}, () => {
		clearTimeout(feedTimer);
		feedTimer = setTimeout(() => {
			loadFeed(true, Math.max(st.page, st.posts.length || st.page));
		}, 600);
	}).on("postgres_changes", {
		event: "*",
		schema: "public",
		table: "comments"
	}, () => {
		clearTimeout(feedTimer);
		feedTimer = setTimeout(() => void refreshOpenComments(), 600);
	}).subscribe();
}
async function refreshOpenComments() {
	const open = [...st.openComments];
	if (!open.length) return;
	await Promise.all(open.map((id) => loadComments(id)));
	renderFeed();
}
async function loadPostMedia(paths) {
	const missing = paths.filter((path) => !st.media.has(path));
	if (!missing.length) return;
	(await mediaUrls("post-media", missing, 3600)).forEach((url, path) => st.media.set(path, url));
}
async function loadNames(ids) {
	const missing = [...new Set(ids)].filter((i) => !st.names.has(i));
	if (!missing.length) return;
	const { data } = await supabase.from("profiles").select("*").in("id", missing);
	(data ?? []).forEach((p) => st.names.set(p.id, p.display_name || p.username || "Neighbour"));
}
var nameOf = (id) => id === st.userId ? st.name || "You" : st.names.get(id) || "Neighbour";
function postHtml(p) {
	const n = nameOf(p.author_id);
	const comments = st.openComments.has(p.id) ? commentsHtml(p.id) : "";
	const mediaUrl = p.media_path ? st.media.get(p.media_path) : void 0;
	const videoUrl = p.video_url || void 0;
	const mine = p.author_id === st.userId;
	return `<article class="post-card" data-post="${p.id}"><div class="post-head"><span class="avatar ${avatarClass(n)}" data-person="${p.author_id}">${esc(initials(n))}</span><span class="conversation-copy"><span class="conversation-topline"><span class="conversation-name" data-person="${p.author_id}">${esc(n)}${p.edited_at ? "<span class=\"post-edited\">edited</span>" : ""}</span><span class="conversation-time">${fmt(p.created_at)}</span></span><span class="post-tag">${esc(categoryLabel(p.category))}</span>${p.post_type ? ` <span class="post-tag">${esc(postTypeLabel(p.post_type))}</span>` : ""}${p.price !== null ? ` <span class="post-tag">${esc(money(Number(p.price)))}</span>` : ""}${p.issue_reference ? ` <span class="post-tag">${esc(p.issue_reference)}</span>` : ""}${mine || p.status !== "open" ? ` <button type="button" class="post-tag post-status ${esc(p.status)}" data-act="status"${mine ? "" : " disabled"}>${esc(statusLabel(p.status))}</button>` : ""}${p.hidden ? " <span class=\"post-tag\">Hidden for review</span>" : ""}</span></div>
  <div class="post-body">${esc(p.body)}</div>
  ${videoUrl ? `<video class="post-media" src="${esc(videoUrl)}" controls preload="metadata" playsinline></video>` : ""}
  ${mediaUrl ? `<img class="post-media" src="${esc(mediaUrl)}" alt="Photo shared by ${esc(n)}" loading="lazy" />` : ""}
  <div class="post-actions"><button class="post-action ${p.liked ? "on" : ""}" data-act="like">♥ ${p.likes}</button><button class="post-action" data-act="comments">💬 ${p.commentCount}</button><button class="post-action ${st.saved.has(p.id) ? "on" : ""}" data-act="save">${st.saved.has(p.id) ? "Saved" : "Save"}</button><button class="post-action" data-act="share">Share</button>${mine ? "<button class=\"post-action\" data-act=\"edit\">Edit</button><button class=\"post-action\" data-act=\"delete\">Delete</button>" : "<button class=\"post-action\" data-act=\"report\">Report</button>"}</div>${comments}</article>`;
}
function commentsHtml(postId) {
	const list = st.comments.get(postId) ?? [];
	const top = list.filter((c) => !c.parent_id);
	const item = (c, reply) => {
		const reactions = st.commentReactions.get(c.id) ?? [];
		const chips = [
			"👍",
			"❤️",
			"😂"
		].map((reaction) => {
			const all = reactions.filter((r) => r.reaction === reaction);
			return `<button class="message-reaction ${all.some((r) => r.user_id === st.userId) ? "mine" : ""}" data-comment-react="${reaction}" data-comment="${c.id}">${reaction}${all.length ? ` ${all.length}` : ""}</button>`;
		}).join("");
		return `<div class="comment-item ${reply ? "reply" : ""}"><strong data-person="${c.author_id}">${esc(nameOf(c.author_id))}</strong>${esc(c.body)}${c.edited_at ? " <span class=\"post-edited\">edited</span>" : ""}
      <div class="comment-actions">${chips}<button class="post-action" data-reply="${c.id}">Reply</button>${c.author_id === st.userId ? `<button class="post-action" data-editcomment="${c.id}">Edit</button><button class="post-action" data-delcomment="${c.id}">Delete</button>` : ""}</div></div>`;
	};
	return `<div class="comment-list">${top.map((c) => item(c, false) + list.filter((r) => r.parent_id === c.id).map((r) => item(r, true)).join("")).join("") || "<p class=\"tiny-note\">No comments yet.</p>"}
  <form class="comment-form" data-commentform="${postId}"><input maxlength="1000" placeholder="Write a comment..." aria-label="Write a comment" /><button class="button-primary small-button" type="submit">Send</button></form></div>`;
}
function renderFilters() {
	$("feedFilters").innerHTML = [["all", "All"], ...CATEGORIES.map((c) => [c.id, c.label])].map(([id, l]) => `<button class="discovery-tab ${st.filter === id ? "selected" : ""}" data-filter="${id}">${l}</button>`).join("");
}
function renderFeed() {
	const c = current();
	$("homeEyebrow").textContent = st.scope === "following" ? "COMMUNITIES YOU FOLLOW" : c ? c.name.toUpperCase() : "YOUR STREET";
	const list = filterPosts(st.posts, st.filter, st.search);
	$("feedList").innerHTML = list.map(postHtml).join("");
	$("postCount").textContent = `${list.length} ${list.length === 1 ? "post" : "posts"}`;
	const empty = list.length === 0;
	$("emptyFeed").classList.toggle("hidden", !empty);
	$("feedList").classList.toggle("hidden", empty);
	$("feedMore").classList.toggle("hidden", !st.hasMore);
	$("feedScope").querySelectorAll("button").forEach((b) => b.classList.toggle("selected", b.dataset["scope"] === st.scope));
	const refining = st.filter !== "all" || st.search.trim().length > 0;
	const noGroups = st.groups.length === 0;
	$("emptyFeedTitle").textContent = noGroups ? "Follow your first group" : refining ? "No matching posts" : "Your street starts here";
	$("emptyFeedText").textContent = noGroups ? "Follow a state, an LGA or a street anywhere in Nigeria and its posts appear here." : refining ? "Try another filter or search." : st.scope === "following" ? "Follow another group to read more posts here." : "Be the first to share something with this group.";
	$("emptyFeedAction").textContent = noGroups ? "Find a group" : "Create a post";
	renderFeedSuggestions();
}
var suggestedGroups = null;
async function renderFeedSuggestions() {
	const box = document.getElementById("emptyFeedGroups");
	if (!box) return;
	if (!st.userId || st.groups.length) {
		box.innerHTML = "";
		return;
	}
	if (!suggestedGroups) try {
		suggestedGroups = await listGroups();
	} catch {
		suggestedGroups = [];
	}
	const rows = suggestedGroups.slice(0, 5);
	box.innerHTML = rows.length ? `<p class="tiny-note" style="margin-top:10px">Groups to discover</p>${rows.map((group) => `<div class="community-row"><span><strong>${esc(group.name)}</strong><small>${esc(placeLabel$1(group))} · ${group.members_count} ${group.members_count === 1 ? "follower" : "followers"}</small></span><button type="button" class="connect-button" data-suggest-follow="${esc(group.id)}">Follow</button></div>`).join("")}` : "";
}
async function loadComments(postId) {
	const { data } = await supabase.from("comments").select("*").eq("post_id", postId).order("created_at");
	const rows = data ?? [];
	await loadNames(rows.map((r) => r.author_id));
	st.comments.set(postId, rows);
	if (rows.length) {
		const { data: reactions } = await db.from("comment_reactions").select("comment_id,user_id,reaction").in("comment_id", rows.map((r) => r.id));
		const grouped = /* @__PURE__ */ new Map();
		(reactions ?? []).forEach((row) => {
			const list = grouped.get(row.comment_id) ?? [];
			list.push({
				user_id: row.user_id,
				reaction: row.reaction
			});
			grouped.set(row.comment_id, list);
		});
		rows.forEach((row) => st.commentReactions.set(row.id, grouped.get(row.id) ?? []));
	}
	const p = st.posts.find((x) => x.id === postId);
	if (p) p.commentCount = rows.length;
}
async function showNewPost(groupId) {
	let groups = [];
	try {
		groups = await listFollowedGroups();
	} catch {
		return toast("Couldn't load your groups. Check your connection.");
	}
	st.groups = groups;
	const targets = groups.filter((group) => Boolean(group.community_id)).map((group) => ({
		id: group.id,
		community_id: group.community_id,
		name: `${group.name} · ${placeLabel$1(group)}`
	}));
	if (st.communityId && st.communities.some((c) => c.id === st.communityId)) targets.unshift({
		id: "",
		community_id: st.communityId,
		name: `${current()?.name ?? "Your street"} · Public post`
	});
	if (!targets.length) {
		openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">GROUPS</p><h2>Follow a group first</h2><p>Posts go to a group you follow — your street, your LGA or your state. Following a group also puts its posts on your feed.</p><div class="modal-actions"><button class="button-primary" id="followFirstButton" type="button">Find a group</button></div>`, () => {
			$("followFirstButton").onclick = () => {
				closeModal();
				openGroups("discover");
			};
		});
		return;
	}
	const chosen = targets.find((target) => target.id === groupId) ?? targets[0];
	openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">NEW POST</p><h2>Share with your street</h2>
  <form id="postForm"><div class="modal-field"><label for="postGroup">WHERE</label><select id="postGroup">${targets.map((target) => `<option value="${target.id}"${target.id === chosen.id ? " selected" : ""}>${esc(target.name)}</option>`).join("")}</select></div>
  <div class="modal-field"><label for="postCategory">CATEGORY</label><select id="postCategory">${CATEGORIES.map((c) => `<option value="${c.id}">${c.label}</option>`).join("")}<option value="__custom">Other — type my own</option></select></div>
  <div class="modal-field hidden" id="postCategoryCustomField"><label for="postCategoryCustom">YOUR CATEGORY</label><input id="postCategoryCustom" maxlength="30" placeholder="e.g. Security, Market days" /></div>
  <div class="modal-field"><label for="postType">WHAT IS THIS?</label><select id="postType"><option value="">General update</option>${POST_TYPES.map((t) => `<option value="${t.id}">${t.label}</option>`).join("")}</select></div>
  <div class="modal-field"><label for="postPrice">PRICE (OPTIONAL)</label><input id="postPrice" inputmode="decimal" maxlength="12" placeholder="e.g. 2500" /></div>
  <div class="modal-field"><label for="postBody">WHAT'S HAPPENING?</label><textarea id="postBody" maxlength="3000" required placeholder="Share news, sell something, ask for help or report a problem..."></textarea></div>
  <div class="modal-field"><label for="postImage">PHOTO OR VIDEO (OPTIONAL)</label><input id="postImage" type="file" accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime" /></div>
  <p class="modal-note">Don't share anyone's home address or private details.</p>
  <div class="modal-actions"><button class="button-primary" type="submit" id="postSubmit">Post</button></div></form>`, () => {
		$("postCategory").onchange = () => {
			const custom = $("postCategory").value === "__custom";
			$("postCategoryCustomField").classList.toggle("hidden", !custom);
			if (custom) $("postCategoryCustom").focus();
		};
		$("postForm").onsubmit = async (e) => {
			e.preventDefault();
			const body = $("postBody").value.trim();
			if (!body) return;
			const selected = targets.find((target) => target.id === $("postGroup").value) ?? chosen;
			const categoryChoice = $("postCategory").value;
			const category = categoryChoice === "__custom" ? $("postCategoryCustom").value.trim().slice(0, 30) || "community" : categoryChoice;
			const button = $("postSubmit");
			button.disabled = true;
			button.textContent = "Posting…";
			const priceValue = $("postPrice").value.trim();
			const price = priceValue ? Number(priceValue.replace(/[^0-9.]/g, "")) : null;
			const { data, error } = await db.from("posts").insert({
				community_id: selected.community_id,
				group_id: selected.id || null,
				category,
				body,
				post_type: $("postType").value || null,
				price: price !== null && Number.isFinite(price) ? price : null
			}).select("id").single();
			if (error || !data) {
				button.disabled = false;
				button.textContent = "Post";
				return toast("Couldn't post. Please try again.");
			}
			const file = $("postImage").files?.[0] ?? null;
			if (file) {
				const isVideo = file.type.startsWith("video/");
				const limit = isVideo ? 104857600 : 10485760;
				if (file.size > limit) toast(`That file is larger than ${isVideo ? "100 MB" : "10 MB"}, so the post was shared without it.`);
				else {
					const postId = data.id;
					const extension = file.name.split(".").pop()?.replace(/[^a-z0-9]/gi, "") || (isVideo ? "mp4" : "jpg");
					const path = `${selected.community_id}/${postId}/${crypto.randomUUID()}.${extension}`;
					const upload = await uploadMedia("post-media", path, file, { contentType: file.type });
					if (upload.error || !upload.url) toast("The file could not be uploaded. The post was shared without it.");
					else {
						await db.from("posts").update(isVideo ? { video_url: upload.url } : { media_path: upload.url }).eq("id", postId);
						await db.from("post_media").insert({
							post_id: postId,
							user_id: st.userId,
							storage_path: upload.url,
							media_type: isVideo ? "video" : "image"
						}).then(() => void 0, () => void 0);
					}
				}
			}
			await logActivity(st.userId, "post", `Posted in ${selected.name}`);
			closeModal();
			toast(`Posted to ${selected.name}.`);
			await loadFeed(true);
		};
	});
}
function showEditPost(post) {
	openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">EDIT POST</p><h2>Update your post</h2>
  <form id="editPostForm"><div class="modal-field"><label for="editPostBody">MESSAGE</label><textarea id="editPostBody" maxlength="3000" required>${esc(post.body)}</textarea></div>
  <div class="modal-field"><label for="editPostStatus">STATUS</label><select id="editPostStatus">${POST_STATUSES.map((s) => `<option value="${s.id}"${s.id === post.status ? " selected" : ""}>${s.label}</option>`).join("")}</select></div>
  <div class="modal-field"><label for="editPostPrice">PRICE (OPTIONAL)</label><input id="editPostPrice" inputmode="decimal" maxlength="12" value="${post.price !== null ? esc(String(post.price)) : ""}" /></div>
  <div class="modal-field"><label for="editPostImage">REPLACE PHOTO OR VIDEO</label><input id="editPostImage" type="file" accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime" /></div>
  <div class="modal-actions"><button class="button-secondary" type="button" id="removePostImage">Remove photo</button><button class="button-primary" type="submit">Save</button></div></form>`, () => {
		$("removePostImage").onclick = async () => {
			const { error } = await db.from("posts").update({ media_path: null }).eq("id", post.id);
			if (error) return toast(error.message);
			if (post.media_path) await removeMedia("post-media", [post.media_path]);
			closeModal();
			toast("Photo removed.");
			await loadFeed(true);
		};
		$("editPostForm").onsubmit = async (e) => {
			e.preventDefault();
			const body = $("editPostBody").value.trim();
			if (!body) return;
			const priceValue = $("editPostPrice").value.trim();
			const price = priceValue ? Number(priceValue.replace(/[^0-9.]/g, "")) : null;
			const { error } = await db.from("posts").update({
				body,
				status: $("editPostStatus").value,
				price: price !== null && Number.isFinite(price) ? price : null
			}).eq("id", post.id);
			if (error) return toast(error.message);
			const file = $("editPostImage").files?.[0] ?? null;
			if (file) {
				const isVideo = file.type.startsWith("video/");
				const extension = file.name.split(".").pop()?.replace(/[^a-z0-9]/gi, "") || (isVideo ? "mp4" : "jpg");
				const path = `${post.community_id}/${post.id}/${crypto.randomUUID()}.${extension}`;
				const upload = await uploadMedia("post-media", path, file, { contentType: file.type });
				if (upload.error || !upload.url) toast("The file could not be uploaded.");
				else {
					await db.from("posts").update(isVideo ? { video_url: upload.url } : { media_path: upload.url }).eq("id", post.id);
					if (!isVideo && post.media_path) await removeMedia("post-media", [post.media_path]);
				}
			}
			closeModal();
			toast("Post updated.");
			await loadFeed(true);
		};
	});
}
function showPostStatus(post) {
	openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">YOUR POST</p><h2>Update availability</h2>
     <p>Marking a post sold, fulfilled, resolved or closed tells neighbours it no longer needs an answer.</p>
     <form id="postStatusForm"><div class="modal-field"><label for="postStatusChoice">STATUS</label><select id="postStatusChoice">${POST_STATUSES.map((s) => `<option value="${s.id}"${s.id === post.status ? " selected" : ""}>${s.label}</option>`).join("")}</select></div>
     <div class="modal-actions"><button class="button-primary" type="submit">Save status</button></div></form>`, () => {
		$("postStatusForm").onsubmit = async (event) => {
			event.preventDefault();
			const { error } = await db.from("posts").update({ status: $("postStatusChoice").value }).eq("id", post.id);
			if (error) return toast(error.message);
			closeModal();
			toast("Status updated.");
			await loadFeed(true);
		};
	});
}
function showReport(target) {
	const options = target.kind === "post" || target.kind === "message" ? [
		"Spam or scam",
		"Harassment or hate",
		"Shares private address",
		"False information",
		"Inappropriate content"
	] : target.kind === "group" ? [
		"Spam or scam",
		"Harassment or hate",
		"Impersonation",
		"Inappropriate content",
		"Unsafe group"
	] : target.kind === "business" ? [
		"Fake business",
		"Misleading products",
		"Scam",
		"Inappropriate content"
	] : [
		"Harassment or hate",
		"Impersonation",
		"Spam or scam",
		"Inappropriate content"
	];
	openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">KEEP IT SAFE</p><h2>Report ${esc(target.label)}</h2>
  <form id="reportForm"><div class="modal-field"><label for="reportReason">WHY?</label><select id="reportReason">${options.map((option) => `<option>${option}</option>`).join("")}</select></div>
  <div class="modal-field"><label for="reportDetail">ANYTHING ELSE? (OPTIONAL)</label><textarea id="reportDetail" maxlength="400" placeholder="Add a short description"></textarea></div>
  <p class="modal-note">Reports go to moderators only. The person you report is not told who reported them.</p>
  <div class="modal-actions"><button class="button-primary" type="submit">Send report</button></div></form>`, () => {
		$("reportForm").onsubmit = async (e) => {
			e.preventDefault();
			const reason = $("reportReason").value;
			const detail = $("reportDetail").value.trim();
			const { error } = await db.rpc("report_content", {
				_entity: target.kind,
				_entity_id: target.id,
				_reason: `${reason}${detail ? ` — ${detail}` : ""}`.slice(0, 300)
			});
			closeModal();
			toast(error ? error.message.includes("duplicate") ? "You already reported this." : "Couldn't send report." : "Thanks. Moderators will review it.");
		};
	});
}
async function onFeedClick(e) {
	const t = e.target;
	const card = t.closest("[data-post]");
	if (!card) return;
	const id = card.dataset["post"];
	const p = st.posts.find((x) => x.id === id);
	if (!p) return;
	const person = t.closest("[data-person]");
	if (person?.dataset["person"]) {
		showPublicProfile(person.dataset["person"]);
		return;
	}
	const commentReact = t.closest("[data-comment-react]");
	if (commentReact) {
		await toggleCommentReaction(commentReact.dataset["comment"], commentReact.dataset["commentReact"]);
		await loadComments(id);
		renderFeed();
		return;
	}
	const commentEdit = t.closest("[data-editcomment]");
	if (commentEdit) {
		const comment = (st.comments.get(id) ?? []).find((c) => c.id === commentEdit.dataset["editcomment"]);
		if (comment) showEditComment(comment, id);
		return;
	}
	const reply = t.closest("[data-reply]");
	if (reply) {
		const f = card.querySelector("[data-commentform]");
		f.dataset["parent"] = reply.dataset["reply"];
		const i = f.querySelector("input");
		i.placeholder = "Write a reply...";
		i.focus();
		return;
	}
	const delc = t.closest("[data-delcomment]");
	if (delc) {
		await supabase.from("comments").delete().eq("id", delc.dataset["delcomment"]);
		await loadComments(id);
		return renderFeed();
	}
	const act = t.closest("[data-act]")?.dataset["act"];
	if (act === "status") {
		showPostStatus(p);
		return;
	}
	if (act === "like") {
		const { error } = p.liked ? await supabase.from("reactions").delete().eq("post_id", id).eq("user_id", st.userId) : await supabase.from("reactions").insert({ post_id: id });
		if (!error) {
			p.liked = !p.liked;
			p.likes += p.liked ? 1 : -1;
			renderFeed();
		}
	} else if (act === "save") {
		const on = st.saved.has(id);
		const { error } = on ? await supabase.from("saves").delete().eq("post_id", id).eq("user_id", st.userId) : await supabase.from("saves").insert({ post_id: id });
		if (!error) {
			if (on) st.saved.delete(id);
			else st.saved.add(id);
			renderFeed();
			await loadSavedPosts();
			toast(on ? "Removed from saved." : "Saved.");
		}
	} else if (act === "comments") {
		if (st.openComments.has(id)) st.openComments.delete(id);
		else {
			st.openComments.add(id);
			await loadComments(id);
		}
		renderFeed();
	} else if (act === "share") {
		const text = `${p.body}\n\n— shared from My Street`;
		if (navigator.share) navigator.share({ text }).catch(() => {});
		else {
			await navigator.clipboard?.writeText(text);
			toast("Copied to share.");
		}
	} else if (act === "report") showReport({
		kind: "post",
		id,
		label: "post"
	});
	else if (act === "edit") showEditPost(p);
	else if (act === "delete") {
		if (!await confirmAction("Delete post", "This removes the post and its comments from your street.", "Delete")) return;
		const { error } = await supabase.from("posts").delete().eq("id", id);
		if (!error) {
			if (p.media_path) await removeMedia("post-media", [p.media_path]);
			toast("Post deleted.");
			await loadFeed(true);
		}
	}
}
async function onFeedSubmit(e) {
	const f = e.target.closest("[data-commentform]");
	if (!f) return;
	e.preventDefault();
	const body = f.querySelector("input").value.trim();
	if (!body) return;
	const postId = f.dataset["commentform"];
	const { error } = await supabase.from("comments").insert({
		post_id: postId,
		body,
		parent_id: f.dataset["parent"] || null
	});
	if (error) return toast("Couldn't send comment.");
	await loadComments(postId);
	renderFeed();
}
var activeChat = () => st.conversations.find((c) => c.id === st.activeConversation) ?? null;
var memberOf = (c) => c.conversation_members.find((m) => m.user_id === st.userId);
var joinedChat = (c) => memberOf(c)?.status !== "pending" && Boolean(memberOf(c));
var pendingChat = (c) => memberOf(c)?.status === "pending";
var isGroupAdmin = (c) => ["admin", "moderator"].includes(memberOf(c)?.role ?? "") || st.isMod;
var isGroupCreator = (c) => c.created_by === st.userId || st.isMod;
var otherMember = (c) => c.conversation_members.find((m) => m.user_id !== st.userId)?.user_id ?? "";
function chatTitle(c) {
	return c.kind === "direct" ? nameOf(otherMember(c)) : c.title;
}
function chatSubtitle(c) {
	if (c.kind === "direct") return "Personal message · shared community";
	const community = st.communities.find((x) => x.id === c.community_id)?.name ?? st.follows.find((x) => x.id === c.community_id)?.name ?? "Community";
	const role = memberOf(c)?.role;
	return `${community} · ${c.category}${role && role !== "member" ? ` · ${role}` : ""}`;
}
var callChannel = null;
var activeCallId = null;
function communityOf(id) {
	return st.communities.find((x) => x.id === id) ?? st.follows.find((x) => x.id === id) ?? null;
}
function callAllowed(c) {
	if (c.kind === "direct") return true;
	const community = communityOf(c.community_id);
	return Boolean(community && community.kind === "street" && community.status === "verified");
}
function renderCallButtons(c) {
	const allowed = Boolean(c && joinedChat(c) && callAllowed(c));
	$("callAudioButton").classList.toggle("hidden", !allowed);
	$("callVideoButton").classList.toggle("hidden", !allowed);
}
async function startCall(kind) {
	const c = activeChat();
	if (!c) return;
	if (!callAllowed(c)) return toast("Calling is available in personal chats and verified street groups only.");
	const direct = c.kind === "direct";
	const session = await createCallSession({
		call_type: kind,
		context_type: direct ? "dm" : "street",
		caller_id: st.userId,
		recipient_id: direct ? otherMember(c) : null,
		street_id: direct ? null : c.community_id
	});
	if (!session) return toast("Couldn't start the call. Check your connection and try again.");
	activeCallId = session.id;
	const hangup = () => {
		updateCallStatus(session.id, "ended");
		if (activeCallId === session.id) activeCallId = null;
	};
	try {
		await openJitsiCall({
			roomName: session.room_name,
			audioOnly: kind === "audio",
			displayName: st.name || "Neighbour",
			onHangup: hangup
		});
	} catch {
		await updateCallStatus(session.id, "ended");
		activeCallId = null;
		return toast("The call could not open on this device.");
	}
	await updateCallStatus(session.id, "accepted");
	toast(direct ? `Calling ${chatTitle(c)}…` : "You joined the street call.");
}
function showIncomingCall(session) {
	if (activeCallId) return;
	const kind = session.call_type === "audio" ? "audio call" : "video call";
	openModal(`<p class="eyebrow">INCOMING CALL</p><h2>${esc(nameOf(session.caller_id))}</h2><p>Is calling you — ${kind}. Answer only if you know this neighbour.</p>
    <div class="modal-actions"><button class="button-secondary" id="declineCallButton" type="button">Decline</button><button class="button-primary" id="acceptCallButton" type="button">Accept</button></div>`, () => {
		$("declineCallButton").onclick = async () => {
			await updateCallStatus(session.id, "declined");
			closeModal();
		};
		$("acceptCallButton").onclick = async () => {
			closeModal();
			await updateCallStatus(session.id, "accepted");
			activeCallId = session.id;
			try {
				await openJitsiCall({
					roomName: session.room_name,
					audioOnly: session.call_type === "audio",
					displayName: st.name || "Neighbour",
					onHangup: () => {
						updateCallStatus(session.id, "ended");
						if (activeCallId === session.id) activeCallId = null;
					}
				});
			} catch {
				activeCallId = null;
				await updateCallStatus(session.id, "ended");
				toast("The call could not open on this device.");
			}
		};
	});
}
function subscribeToCalls() {
	if (!st.userId || callChannel) return;
	callChannel = supabase.channel(`calls-${st.userId}`).on("postgres_changes", {
		event: "INSERT",
		schema: "public",
		table: "call_sessions",
		filter: `recipient_id=eq.${st.userId}`
	}, (payload) => {
		const session = payload.new;
		if (!session?.room_name || session.caller_id === st.userId) return;
		loadNames([session.caller_id]).then(() => showIncomingCall(session));
	}).subscribe();
}
async function loadConversations() {
	if (!st.userId) return;
	const { data, error } = await supabase.from("conversations").select("*, conversation_members(*)").order("created_at", { ascending: false });
	if (error) {
		toast("Couldn't load chats.");
		return;
	}
	st.conversations = (data ?? []).map((c) => ({
		...c,
		conversation_members: (c.conversation_members ?? []).filter((m) => m.status !== "removed")
	}));
	const ids = st.conversations.filter(joinedChat).map((c) => c.id);
	const latest = /* @__PURE__ */ new Map();
	const unread = /* @__PURE__ */ new Map();
	if (ids.length) {
		const { data: rows } = await supabase.from("messages").select("conversation_id,body,attachment_kind,sender_id,created_at").in("conversation_id", ids).order("created_at", { ascending: false }).limit(500);
		for (const m of rows ?? []) {
			if (!latest.has(m.conversation_id)) latest.set(m.conversation_id, m);
			const read = st.conversations.find((x) => x.id === m.conversation_id)?.conversation_members.find((x) => x.user_id === st.userId)?.last_read_at;
			if (m.sender_id !== st.userId && (!read || m.created_at > read)) unread.set(m.conversation_id, (unread.get(m.conversation_id) ?? 0) + 1);
		}
		await loadNames((rows ?? []).map((m) => m.sender_id));
	}
	await loadNames(st.conversations.flatMap((c) => c.conversation_members.map((m) => m.user_id)));
	renderChat(latest, unread);
}
function renderChat(latest = /* @__PURE__ */ new Map(), unread = /* @__PURE__ */ new Map()) {
	const q = st.chatSearch.trim().toLowerCase();
	const rows = st.conversations.filter((c) => (st.chatFilter === "all" || c.kind === st.chatFilter) && (!q || `${chatTitle(c)} ${chatSubtitle(c)} ${latest.get(c.id)?.body ?? ""}`.toLowerCase().includes(q)));
	$("chatList").innerHTML = rows.map((c) => {
		const title = chatTitle(c), last = latest.get(c.id), joined = joinedChat(c), count = unread.get(c.id) ?? 0;
		const pending = pendingChat(c);
		const preview = last ? `${last.sender_id === st.userId ? "You: " : ""}${last.body || (last.attachment_kind === "voice" ? "Voice message" : "Image")}` : joined ? "No messages yet" : pending ? "Waiting for admin approval" : "Join this community group";
		return `<button class="conversation-row chat-row" data-${joined ? "open-chat" : "join-chat"}="${c.id}"><span class="avatar ${c.kind === "community" ? "group-avatar" : avatarClass(title)}">${esc(initials(title))}</span><span class="chat-row-copy"><span class="conversation-topline"><span class="conversation-name">${esc(title)}</span><span class="conversation-time">${last ? fmt(last.created_at) : ""}</span></span><span class="conversation-preview">${esc(preview)}</span></span>${!joined ? `<span class="connect-button chat-join">${pending ? "Pending" : "Join"}</span>` : count ? `<span class="unread-badge">${count}</span>` : ""}</button>`;
	}).join("");
	$("emptyChat").classList.toggle("hidden", rows.length > 0);
	$("chatList").classList.toggle("hidden", rows.length === 0);
	$("emptyChatTitle").textContent = st.conversations.length ? "No matching chats" : "No chats yet";
	$("emptyChatText").textContent = st.conversations.length ? "Try another search or filter." : "Start a community group or send a personal message to a neighbour.";
	const total = [...unread.values()].reduce((a, b) => a + b, 0);
	$("chatUnread").textContent = String(total);
	$("chatUnread").classList.toggle("hidden", total === 0);
}
function showNewChat() {
	if (!current()) return showCommunityPicker();
	openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">YOUR PEOPLE</p><h2>Start a chat</h2><p>Community groups are for members. Personal messages need a shared community and a username or name.</p><div class="modal-actions"><button class="button-secondary" id="newGroupChoice">Community group</button><button class="button-primary" id="newDirectChoice">Personal message</button></div><p class="modal-note">Never share your home address, passwords or private details.</p>`, () => {
		$("newGroupChoice").onclick = showNewGroup;
		$("newDirectChoice").onclick = showDirectSearch;
	});
}
function showNewGroup() {
	openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">${esc(current()?.name.toUpperCase() ?? "COMMUNITY")}</p><h2>New community group</h2>
  <form id="groupForm"><div class="modal-field"><label for="groupName">GROUP NAME</label><input id="groupName" minlength="2" maxlength="100" required /></div>
  <div class="modal-field"><label for="groupCategory">CATEGORY</label><select id="groupCategory"><option value="general">General</option><option value="community">Community</option><option value="help">Help</option><option value="business">Business</option><option value="events">Events</option></select></div>
  <div class="modal-field"><label for="groupDescription">DESCRIPTION</label><textarea id="groupDescription" maxlength="500" placeholder="What is this group for?"></textarea></div>
  <div class="modal-field"><label for="groupJoin">WHO CAN JOIN</label><select id="groupJoin"><option value="open">Any member of this community</option><option value="approval">Only with admin approval</option></select></div>
  <p class="modal-note">You become the group administrator. Duplicate groups for the same street and category are prevented.</p>
  <div class="modal-actions"><button class="button-primary" type="submit">Create group</button></div></form>`, () => {
		$("groupForm").onsubmit = async (e) => {
			e.preventDefault();
			const { data, error } = await db.rpc("create_community_conversation", {
				_name: $("groupName").value.trim(),
				_category: $("groupCategory").value,
				_description: $("groupDescription").value.trim(),
				_join_mode: $("groupJoin").value
			});
			if (error || !data) return toast(error?.message || "Couldn't create the group.");
			closeModal();
			await loadConversations();
			await openConversation(data);
		};
	});
}
function showDirectSearch() {
	openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">PERSONAL MESSAGE</p><h2>Find a neighbour</h2><p>Search by username, or by name for people who share one of your communities.</p>
  <div class="modal-field"><label for="neighbourSearch">USERNAME OR NAME</label><input id="neighbourSearch" minlength="2" autocomplete="off" /></div><div id="neighbourResults"><p class="tiny-note">Type at least 2 letters.</p></div>
  <p class="modal-note">Adults and minors cannot message each other. Blocking stops personal messages both ways.</p>`, () => {
		const input = $("neighbourSearch");
		let timer;
		const startChat = async (id) => {
			const { data: conversationId, error } = await supabase.rpc("create_direct_conversation", { _other: id });
			if (error || !conversationId) return toast(error?.message || "Personal messages are unavailable.");
			closeModal();
			await loadConversations();
			await openConversation(conversationId);
		};
		const run = async () => {
			const q = input.value.trim();
			if (q.length < 2) return;
			const box = $("neighbourResults");
			const [byName, byUsername] = await Promise.all([supabase.rpc("search_neighbours", { _query: q }), db.rpc("find_by_username", { _username: q })]);
			if (byName.error) {
				box.innerHTML = "<p class=\"tiny-note\">Search failed. Try again.</p>";
				return;
			}
			const rows = /* @__PURE__ */ new Map();
			(byName.data ?? []).forEach((row) => rows.set(row.id, row));
			(byUsername.data ?? []).forEach((row) => rows.set(row.id, row));
			box.innerHTML = rows.size ? [...rows.values()].map((p) => `<div class="community-row"><span><strong>${esc(p.display_name || "Neighbour")}</strong><small>@${esc(p.username ?? "username")} · shares your community</small></span><button class="connect-button" data-neighbour="${p.id}">Message</button></div>`).join("") : "<p class=\"tiny-note\">No neighbours match this search.</p>";
			box.querySelectorAll("[data-neighbour]").forEach((b) => b.onclick = () => void startChat(b.dataset["neighbour"]));
		};
		input.oninput = () => {
			clearTimeout(timer);
			timer = setTimeout(run, 250);
		};
	});
}
async function openConversation(id) {
	let c = st.conversations.find((x) => x.id === id);
	if (!c) return;
	if (!joinedChat(c)) {
		const { data, error } = await supabase.rpc("join_community_conversation", { _conversation: id });
		if (error) return toast(error.message);
		if (data === "pending") toast("Request sent. A group admin will approve it.");
		await loadConversations();
		c = st.conversations.find((x) => x.id === id);
		if (!c || !joinedChat(c)) return;
	}
	st.activeConversation = id;
	st.replyTo = null;
	st.messageSearch = "";
	st.typing = [];
	$("messageSearch").value = "";
	$("replyPreview").classList.add("hidden");
	$("chatScreen").classList.remove("hidden");
	renderChatHeader();
	subscribeToMessages(id);
	subscribeToTyping(id);
	await loadMessages();
	await supabase.from("conversation_members").update({ last_read_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("conversation_id", id).eq("user_id", st.userId);
}
function renderChatHeader() {
	const c = activeChat();
	if (!c) return;
	const title = chatTitle(c);
	$("chatTitle").textContent = title;
	const typing = st.typing.filter((id) => id !== st.userId).map((id) => nameOf(id));
	$("chatSubtitle").textContent = typing.length ? typing.length === 1 ? `${typing[0]} is typing…` : `${typing.length} people are typing…` : chatSubtitle(c);
	$("chatHeadAvatar").textContent = initials(title);
	renderCallButtons(c);
}
function closeChat() {
	if (messageChannel) {
		supabase.removeChannel(messageChannel);
		messageChannel = null;
	}
	if (typingChannel) {
		supabase.removeChannel(typingChannel);
		typingChannel = null;
	}
	clearTimeout(typingClear);
	st.activeConversation = null;
	st.messages = [];
	st.replyTo = null;
	st.typing = [];
	st.messagesHasMore = false;
	$("chatScreen").classList.add("hidden");
	loadConversations();
}
function subscribeToMessages(id) {
	if (messageChannel) supabase.removeChannel(messageChannel);
	let timer, subscribed = false;
	const refresh = () => {
		clearTimeout(timer);
		timer = setTimeout(() => {
			if (st.activeConversation === id) loadMessages(false);
		}, 120);
	};
	messageChannel = supabase.channel(`messages-${id}-${crypto.randomUUID()}`).on("postgres_changes", {
		event: "*",
		schema: "public",
		table: "messages",
		filter: `conversation_id=eq.${id}`
	}, refresh).subscribe((status) => {
		if (status === "SUBSCRIBED") {
			if (subscribed) refresh();
			subscribed = true;
		}
	});
}
function mapMessageRow(m) {
	return {
		...m,
		attachment_kind: m.attachment_kind,
		reactions: m.message_reactions ?? []
	};
}
async function signMessageMedia(rows) {
	const paths = rows.map((m) => m.attachment_path).filter((path) => typeof path === "string" && path.length > 0 && !path.startsWith("http"));
	if (!paths.length) return;
	const urls = await mediaUrls("chat-media", paths, 3600);
	rows.forEach((m) => {
		if (m.attachment_path) m.mediaUrl = urls.get(m.attachment_path) ?? void 0;
	});
}
async function loadMessages(scroll = true) {
	const id = st.activeConversation;
	if (!id) return;
	const { data, error } = await supabase.from("messages").select("*, message_reactions(user_id,reaction)").eq("conversation_id", id).order("created_at", { ascending: false }).limit(MESSAGE_PAGE);
	if (error) {
		toast("Couldn't load messages.");
		return;
	}
	const rows = (data ?? []).slice().reverse().map(mapMessageRow);
	st.messagesHasMore = (data ?? []).length === MESSAGE_PAGE;
	await loadNames(rows.map((m) => m.sender_id));
	await signMessageMedia(rows);
	st.messages = rows;
	renderMessages(scroll);
	await supabase.from("conversation_members").update({ last_read_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("conversation_id", id).eq("user_id", st.userId);
}
async function loadOlderMessages() {
	const id = st.activeConversation;
	const oldest = st.messages[0];
	if (!id || !oldest || st.messagesLoadingOlder) return;
	st.messagesLoadingOlder = true;
	const box = $("chatMessages");
	const previousHeight = box.scrollHeight, previousTop = box.scrollTop;
	renderMessages(false);
	const { data, error } = await supabase.from("messages").select("*, message_reactions(user_id,reaction)").eq("conversation_id", id).order("created_at", { ascending: false }).lt("created_at", oldest.created_at).limit(MESSAGE_PAGE);
	st.messagesLoadingOlder = false;
	if (error) {
		renderMessages(false);
		return toast("Couldn't load older messages.");
	}
	const rows = (data ?? []).slice().reverse().map(mapMessageRow);
	st.messagesHasMore = rows.length === MESSAGE_PAGE;
	if (!rows.length) {
		renderMessages(false);
		return toast("That's the beginning of this conversation.");
	}
	await loadNames(rows.map((m) => m.sender_id));
	await signMessageMedia(rows);
	st.messages = [...rows, ...st.messages];
	renderMessages(false);
	box.scrollTop = box.scrollHeight - previousHeight + previousTop;
}
function showEditMessage(message) {
	openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">EDIT MESSAGE</p><h2>Update your message</h2>
  <form id="editMessageForm"><div class="modal-field"><label for="editMessageBody">MESSAGE</label><textarea id="editMessageBody" maxlength="4000" required>${esc(message.body)}</textarea></div>
  <div class="modal-actions"><button class="button-primary" type="submit">Save</button></div></form>`, () => {
		$("editMessageForm").onsubmit = async (event) => {
			event.preventDefault();
			const body = $("editMessageBody").value.trim();
			if (!body) return;
			const first = await db.from("messages").update({
				body,
				edited_at: (/* @__PURE__ */ new Date()).toISOString()
			}).eq("id", message.id);
			const result = first.error ? await db.from("messages").update({ body }).eq("id", message.id) : first;
			if (result.error) return toast(result.error.message);
			closeModal();
			await loadMessages(false);
			toast("Message updated.");
		};
	});
}
function subscribeToTyping(id) {
	if (typingChannel) {
		supabase.removeChannel(typingChannel);
		typingChannel = null;
	}
	typingChannel = supabase.channel(`typing-${id}`, { config: { broadcast: { self: false } } }).on("broadcast", { event: "typing" }, (payload) => {
		const user = payload.payload?.user;
		if (!user || user === st.userId) return;
		if (!st.typing.includes(user)) st.typing = [...st.typing, user];
		renderChatHeader();
		clearTimeout(typingClear);
		typingClear = setTimeout(() => {
			st.typing = [];
			renderChatHeader();
		}, 3500);
	}).subscribe();
}
async function announceTyping() {
	if (!typingChannel || Date.now() - typingSentAt < 1800) return;
	typingSentAt = Date.now();
	try {
		await typingChannel.send({
			type: "broadcast",
			event: "typing",
			payload: { user: st.userId }
		});
	} catch {}
}
function renderMessages(scroll = false) {
	const q = st.messageSearch.trim().toLowerCase();
	const byId = new Map(st.messages.map((m) => [m.id, m]));
	const rows = st.messages.filter((m) => !q || `${m.body} ${nameOf(m.sender_id)}`.toLowerCase().includes(q));
	const chat = activeChat();
	const pinned = chat?.pinned_message_id ? byId.get(chat.pinned_message_id) : null;
	const pinnedNotice = pinned ? `<div class="system-notice">📌 Pinned: ${esc(pinned.body.slice(0, 120) || "Attachment")}</div>` : "";
	const readTimes = (chat ? chat.conversation_members.filter((m) => m.user_id !== st.userId && (m.status ?? "active") === "active" && m.last_read_at) : []).map((m) => m.last_read_at).sort();
	const lastRead = readTimes.length ? readTimes[readTimes.length - 1] : "";
	const lastOwnId = [...st.messages].reverse().find((m) => m.sender_id === st.userId)?.id ?? "";
	const older = st.messagesHasMore ? `<div class="load-older"><button type="button" class="button-secondary full-width" data-load-older="1">${st.messagesLoadingOlder ? "Loading…" : "Load older messages"}</button></div>` : "";
	$("chatMessages").innerHTML = older + pinnedNotice + (rows.length ? rows.map((m) => {
		const mine = m.sender_id === st.userId, reply = m.reply_to ? byId.get(m.reply_to) : null;
		const canModerate = chat ? isGroupAdmin(chat) : false;
		const reactions = [...new Set(m.reactions.map((r) => r.reaction))].map((reaction) => {
			const all = m.reactions.filter((r) => r.reaction === reaction);
			return `<button class="message-reaction ${all.some((r) => r.user_id === st.userId) ? "mine" : ""}" data-message-react="${esc(reaction)}" data-message="${m.id}">${esc(reaction)} ${all.length}</button>`;
		}).join("");
		const seen = mine && m.id === lastOwnId && lastRead && lastRead > m.created_at ? chat?.kind === "community" ? ` · seen by ${readTimes.filter((t) => t > m.created_at).length}` : " · seen" : "";
		return `<div class="message-wrap ${mine ? "mine" : ""}"><div class="message-bubble">${!mine && chat?.kind === "community" ? `<div class="message-sender" data-person="${m.sender_id}">${esc(nameOf(m.sender_id))}</div>` : ""}${reply ? `<div class="message-reply-quote">${esc(nameOf(reply.sender_id))}: ${esc(reply.body || "Attachment")}</div>` : ""}${m.body ? esc(m.body) : ""}${m.mediaUrl && m.attachment_kind === "image" ? `<img class="message-image" src="${esc(m.mediaUrl)}" alt="Shared by ${esc(nameOf(m.sender_id))}" />` : ""}${m.mediaUrl && m.attachment_kind === "voice" ? `<audio class="message-audio" controls preload="metadata" src="${esc(m.mediaUrl)}"></audio>` : ""}</div><div class="message-reactions">${reactions}</div><div class="message-actions"><button data-message-action="reply" data-message="${m.id}">Reply</button><button data-message-action="react" data-message="${m.id}">React</button>${canModerate ? `<button data-message-action="pin" data-message="${m.id}">Pin</button>` : ""}${mine ? `<button data-message-action="edit" data-message="${m.id}">Edit</button>` : ""}<button data-message-action="${mine ? "delete" : "report"}" data-message="${m.id}">${mine ? "Delete" : "Report"}</button>${canModerate && !mine ? `<button data-message-action="moderate" data-message="${m.id}">Remove</button>` : ""}</div><span class="message-meta">${fmt(m.created_at)}${m.edited_at ? " · edited" : ""}${seen}</span></div>`;
	}).join("") : `<div class="empty-chat-hint">${q ? "No messages match your search." : "No messages yet. Write the first message."}</div>`);
	if (scroll) {
		const box = $("chatMessages");
		box.scrollTop = box.scrollHeight;
	}
}
async function uploadChatFile(file, kind) {
	const c = activeChat();
	if (!c) throw new Error("Open a conversation first");
	if (file.size > 10485760) throw new Error("Files must be 10 MB or smaller");
	const mime = file.type || (kind === "voice" ? "audio/webm" : "image/jpeg");
	const ext = mime.split("/")[1]?.split(";")[0] ?? (kind === "voice" ? "webm" : "jpg");
	const path = `${c.id}/${st.userId}/${crypto.randomUUID()}.${ext}`;
	const upload = await uploadMedia("chat-media", path, file, { contentType: mime });
	if (upload.error || !upload.url) throw new Error(upload.error?.message ?? "The file could not be uploaded.");
	return upload.url;
}
async function sendChatAttachment(file, kind) {
	if (st.sending || !activeChat()) return;
	st.sending = true;
	toast(kind === "image" ? "Uploading image…" : "Sending voice message…");
	let path = null;
	try {
		path = await uploadChatFile(file, kind);
		const { error } = await supabase.from("messages").insert({
			conversation_id: activeChat().id,
			body: "",
			attachment_path: path,
			attachment_kind: kind,
			reply_to: st.replyTo
		});
		if (error) {
			await removeMedia("chat-media", [path]);
			throw new Error(error.message);
		}
		st.replyTo = null;
		$("replyPreview").classList.add("hidden");
		await loadMessages();
	} catch (err) {
		toast(err instanceof Error ? err.message : "Couldn't send attachment.");
	} finally {
		st.sending = false;
	}
}
async function toggleRecording() {
	if (recorder) {
		recorder.stop();
		return;
	}
	if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") return toast("Voice recording isn't supported on this device.");
	try {
		const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
		const chunks = [];
		recorder = new MediaRecorder(stream);
		recorder.ondataavailable = (e) => {
			if (e.data.size) chunks.push(e.data);
		};
		recorder.onstop = () => {
			const blob = new Blob(chunks, { type: recorder?.mimeType || "audio/webm" });
			stream.getTracks().forEach((t) => t.stop());
			recorder = null;
			$("voiceButton").classList.remove("recording");
			$("voiceButton").setAttribute("aria-label", "Record a voice message");
			sendChatAttachment(blob, "voice");
		};
		recorder.start();
		$("voiceButton").classList.add("recording");
		$("voiceButton").setAttribute("aria-label", "Stop and send voice message");
		toast("Recording… tap again to send.");
	} catch {
		recorder = null;
		toast("Microphone access is needed for voice messages.");
	}
}
function showReactionPicker(messageId) {
	openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">REACT</p><h2>Choose a reaction</h2><div class="modal-actions">${[
		"👍",
		"❤️",
		"😂",
		"😮",
		"🙏"
	].map((r) => `<button class="button-secondary" data-pick-reaction="${r}">${r}</button>`).join("")}</div>`, () => {
		$("modalCard").querySelectorAll("[data-pick-reaction]").forEach((b) => b.onclick = async () => {
			closeModalPublic();
			await reactToMessage(messageId, b.dataset["pickReaction"]);
		});
	});
}
var closeModalPublic = () => $("modalBackdrop").classList.add("hidden");
async function reactToMessage(messageId, reaction) {
	const m = st.messages.find((x) => x.id === messageId);
	if (!m) return;
	const { error } = m.reactions.some((r) => r.user_id === st.userId && r.reaction === reaction) ? await supabase.from("message_reactions").delete().eq("message_id", messageId).eq("user_id", st.userId).eq("reaction", reaction) : await supabase.from("message_reactions").insert({
		message_id: messageId,
		reaction
	});
	if (!error) await loadMessages(false);
}
async function onMessageAction(e) {
	if (e.target.closest("[data-load-older]")) {
		await loadOlderMessages();
		return;
	}
	const person = e.target.closest("[data-person]");
	if (person?.dataset["person"] && person.dataset["person"] !== st.userId) {
		showPublicProfile(person.dataset["person"]);
		return;
	}
	const b = e.target.closest("[data-message-action],[data-message-react]");
	if (!b) return;
	const id = b.dataset["message"];
	if (b.dataset["messageReact"]) return reactToMessage(id, b.dataset["messageReact"]);
	const action = b.dataset["messageAction"];
	const chat = activeChat();
	if (action === "reply") {
		const m = st.messages.find((x) => x.id === id);
		if (!m) return;
		st.replyTo = id;
		$("replyPreviewText").textContent = `Replying to ${nameOf(m.sender_id)}: ${m.body.slice(0, 100) || "Attachment"}`;
		$("replyPreview").classList.remove("hidden");
		$("messageInput").focus();
	} else if (action === "edit") {
		const m = st.messages.find((x) => x.id === id);
		if (m) showEditMessage(m);
	} else if (action === "react") showReactionPicker(id);
	else if (action === "report") showReport({
		kind: "message",
		id,
		label: "message"
	});
	else if (action === "pin" && chat) {
		const { error } = await db.from("conversations").update({ pinned_message_id: id }).eq("id", chat.id);
		if (error) return toast(error.message);
		await loadConversations();
		await loadMessages(false);
		toast("Message pinned.");
	} else if (action === "moderate") {
		if (!await confirmAction("Remove message", "This deletes the message for everyone in the group.", "Remove")) return;
		const { error } = await db.rpc("moderate_message", { _message: id });
		if (error) return toast(error.message);
		await loadMessages(false);
		toast("Message removed.");
	} else if (action === "delete") {
		if (!await confirmAction("Delete message", "This removes the message for everyone.", "Delete")) return;
		const { error } = await supabase.from("messages").delete().eq("id", id);
		if (!error) await loadMessages(false);
		else toast("Couldn't delete the message.");
	}
}
function showChatOptions() {
	const c = activeChat();
	if (!c) return;
	const other = otherMember(c);
	const admin = isGroupAdmin(c);
	const groupActions = c.kind === "community" ? `<div class="modal-actions"><button class="button-secondary" id="groupMembersButton">Members${admin ? " & requests" : ""}</button><button class="button-secondary" id="groupSettingsButton">${admin ? "Group settings" : "Group info"}</button></div>
       ${admin ? "<button class=\"button-secondary full-width\" id=\"groupInviteButton\" type=\"button\" style=\"margin-top:8px\">Invite a neighbour</button>" : ""}
       <button class="button-secondary full-width danger-action" id="leaveGroupButton" type="button" style="margin-top:8px">Leave group</button>
       <button class="button-secondary full-width danger-action" id="reportGroupButton" type="button" style="margin-top:8px">Report group</button>` : `<div class="modal-actions"><button class="button-secondary danger-action" id="blockUserButton">Block this account</button><button class="button-secondary danger-action" id="reportUserButton">Report</button></div>`;
	openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">CONVERSATION</p><h2>${esc(chatTitle(c))}</h2><p>${esc(chatSubtitle(c))}</p>
    ${c.kind === "community" && c.description ? `<p class="map-detail-text">${esc(c.description)}</p>` : ""}
    <p class="chat-safety">Only conversation members can read messages and media. Don't share home addresses or private details.${c.kind === "community" ? " Group admins can remove messages in this group, but never read personal messages." : ""}</p>
    ${groupActions}`, () => {
		$("groupMembersButton")?.addEventListener("click", () => showGroupMembers(c));
		$("groupSettingsButton")?.addEventListener("click", () => showGroupSettings(c));
		$("groupInviteButton")?.addEventListener("click", () => showGroupInvite(c));
		$("leaveGroupButton")?.addEventListener("click", async () => {
			if (!await confirmAction("Leave group", "You will stop receiving this group's messages.", "Leave")) return;
			const { error } = await supabase.from("conversation_members").delete().eq("conversation_id", c.id).eq("user_id", st.userId);
			if (error) return toast(error.message);
			closeModalPublic();
			closeChat();
			await loadConversations();
			toast("You left the group.");
		});
		$("reportGroupButton")?.addEventListener("click", () => showReport({
			kind: "group",
			id: c.id,
			label: "group"
		}));
		$("blockUserButton")?.addEventListener("click", async () => {
			if (!other) return;
			if (!await confirmAction("Block account", "You won't be able to send personal messages to each other.", "Block")) return;
			const { error } = await supabase.from("user_blocks").insert({ blocked_id: other });
			if (error) return toast("Couldn't block this account.");
			closeModalPublic();
			closeChat();
			await loadBlocked();
			toast("Account blocked.");
		});
		$("reportUserButton")?.addEventListener("click", () => other && showReport({
			kind: "user",
			id: other,
			label: "account"
		}));
	});
}
function showGroupSettings(c) {
	const admin = isGroupAdmin(c);
	openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">GROUP</p><h2>${esc(c.title)}</h2>
  <form id="groupSettingsForm">
    <div class="modal-field"><label for="gsName">NAME</label><input id="gsName" maxlength="100" value="${esc(c.title)}" ${admin ? "" : "disabled"} /></div>
    <div class="modal-field"><label for="gsDescription">DESCRIPTION</label><textarea id="gsDescription" maxlength="500" ${admin ? "" : "disabled"}>${esc(c.description ?? "")}</textarea></div>
    <div class="modal-field"><label for="gsJoin">WHO CAN JOIN</label><select id="gsJoin" ${admin ? "" : "disabled"}><option value="open" ${c.join_mode === "open" ? "selected" : ""}>Any community member</option><option value="approval" ${c.join_mode === "approval" ? "selected" : ""}>Admin approval</option></select></div>
    ${admin ? "<div class=\"modal-actions\"><button class=\"button-primary\" type=\"submit\">Save group</button></div>" : "<p class=\"modal-note\">Only group admins can change these settings.</p>"}
  </form>`, () => {
		$("groupSettingsForm").onsubmit = async (e) => {
			e.preventDefault();
			if (!admin) return;
			const { error } = await db.from("conversations").update({
				title: $("gsName").value.trim(),
				description: $("gsDescription").value.trim(),
				join_mode: $("gsJoin").value
			}).eq("id", c.id);
			if (error) return toast(error.message);
			closeModalPublic();
			await loadConversations();
			renderChatHeader();
			toast("Group updated.");
		};
	});
}
async function showGroupMembers(c) {
	const admin = isGroupAdmin(c);
	const creator = isGroupCreator(c);
	await loadNames(c.conversation_members.map((m) => m.user_id));
	const active = c.conversation_members.filter((m) => (m.status ?? "active") === "active");
	const pending = c.conversation_members.filter((m) => m.status === "pending");
	openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">MEMBERS</p><h2>${esc(c.title)}</h2>
    <div class="settings-card" style="margin-bottom:10px">
      <div class="settings-title">Members (${active.length})</div>
      ${active.map((m) => `<div class="community-row"><span><strong>${esc(nameOf(m.user_id))}${m.user_id === st.userId ? " (you)" : ""}</strong><small>${esc(m.role ?? "member")}</small></span>
        ${creator && m.user_id !== st.userId ? `<button class="connect-button" data-promote="${m.user_id}" data-role="${m.role === "moderator" ? "member" : "moderator"}">${m.role === "moderator" ? "Demote" : "Make moderator"}</button>` : ""}
        ${admin && m.user_id !== st.userId ? `<button class="connect-button" data-remove-member="${m.user_id}">Remove</button>` : ""}
      </div>`).join("")}
    </div>
    ${admin && pending.length ? `<div class="settings-card"><div class="settings-title">Requests (${pending.length})</div>
      ${pending.map((m) => `<div class="community-row"><span><strong>${esc(nameOf(m.user_id))}</strong><small>Wants to join</small></span><button class="connect-button" data-approve-member="${m.user_id}">Approve</button><button class="connect-button" data-decline-member="${m.user_id}">Decline</button></div>`).join("")}
    </div>` : ""}
    <p class="modal-note">Group admins can moderate this group only. Personal messages stay private.</p>`, () => {
		$("modalCard").querySelectorAll("[data-approve-member],[data-decline-member],[data-remove-member]").forEach((button) => {
			button.onclick = async () => {
				const member = button.dataset["approveMember"] ?? button.dataset["declineMember"] ?? button.dataset["removeMember"];
				const approve = Boolean(button.dataset["approveMember"]);
				const { error } = await db.rpc("decide_group_membership", {
					_conversation: c.id,
					_member: member,
					_approve: approve
				});
				if (error) return toast(error.message);
				await loadConversations();
				toast(approve ? "Member approved." : "Request cleared.");
				const next = st.conversations.find((row) => row.id === c.id);
				if (next) await showGroupMembers(next);
			};
		});
		$("modalCard").querySelectorAll("[data-promote]").forEach((button) => {
			button.onclick = async () => {
				const { error } = await db.rpc("set_group_role", {
					_conversation: c.id,
					_member: button.dataset["promote"],
					_role: button.dataset["role"]
				});
				if (error) return toast(error.message);
				await loadConversations();
				toast("Role updated.");
				const next = st.conversations.find((row) => row.id === c.id);
				if (next) await showGroupMembers(next);
			};
		});
	});
}
function showGroupInvite(c) {
	openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">INVITE</p><h2>Add a neighbour</h2><p>Only people in this community can be added to the group.</p>
  <div class="modal-field"><label for="inviteSearch">SEARCH BY NAME</label><input id="inviteSearch" minlength="2" autocomplete="off" /></div><div id="inviteResults"><p class="tiny-note">Type at least 2 letters.</p></div>`, () => {
		const input = $("inviteSearch");
		let timer;
		const run = async () => {
			const q = input.value.trim();
			if (q.length < 2) return;
			const { data, error } = await supabase.rpc("search_neighbours", { _query: q });
			const box = $("inviteResults");
			if (error) {
				box.innerHTML = "<p class=\"tiny-note\">Search failed. Try again.</p>";
				return;
			}
			const rows = data ?? [];
			box.innerHTML = rows.length ? rows.map((p) => `<div class="community-row"><span><strong>${esc(p.display_name || "Neighbour")}</strong><small>@${esc(p.username ?? "")}</small></span><button class="connect-button" data-invite="${p.id}">Add</button></div>`).join("") : "<p class=\"tiny-note\">No neighbours match.</p>";
			box.querySelectorAll("[data-invite]").forEach((button) => {
				button.onclick = async () => {
					const { error: inviteError } = await db.rpc("add_group_member", {
						_conversation: c.id,
						_member: button.dataset["invite"]
					});
					if (inviteError) return toast(inviteError.message);
					toast("Neighbour added.");
					await loadConversations();
				};
			});
		};
		input.oninput = () => {
			clearTimeout(timer);
			timer = setTimeout(run, 250);
		};
	});
}
async function loadBlocked() {
	if (!st.userId) return;
	const { data } = await supabase.from("user_blocks").select("blocked_id");
	st.blocked = (data ?? []).map((b) => b.blocked_id);
	await loadNames(st.blocked);
	$("blockedList").innerHTML = st.blocked.length ? st.blocked.map((id) => `<div class="community-row"><span><strong>${esc(nameOf(id))}</strong><small>Personal messages blocked</small></span><button class="connect-button" data-unblock="${id}">Unblock</button></div>`).join("") : "<p class=\"tiny-note\">No blocked accounts.</p>";
}
function openAdministration() {
	if (st.isAdmin) {
		window.location.assign("/admin");
		return;
	}
	openAdmin();
}
async function loadPlatformAnnouncements() {
	const box = document.getElementById("platformNotice");
	if (!box) return;
	const { data } = await db.from("platform_announcements").select("id,kind,severity,title,body,audience,community_id,created_at,expires_at").order("created_at", { ascending: false }).limit(4);
	const rows = data ?? [];
	if (!rows.length) {
		box.classList.add("hidden");
		box.innerHTML = "";
		return;
	}
	box.classList.remove("hidden");
	box.innerHTML = rows.map((row) => `<div class="platform-notice-row ${esc(row.severity)}"><div><strong>${esc(row.title)}</strong><span>${esc(row.body)}</span><small>Official · ${esc(row.kind.replace(/_/g, " "))}${row.audience === "street" ? ` · ${esc(communityNameOf(row.community_id ?? ""))}` : " · everyone"}</small></div></div>`).join("");
}
async function loadAccountStanding() {
	const card = document.getElementById("accountStanding");
	const body = document.getElementById("accountStandingBody");
	if (!card || !body || !st.userId) return;
	const { data } = await db.from("account_enforcements").select("id,action,reason,created_at,expires_at,appeal_status,revoked_at").order("created_at", { ascending: false }).limit(10);
	const rows = (data ?? []).filter((row) => !row.revoked_at);
	if (!rows.length) {
		card.classList.add("hidden");
		body.innerHTML = "";
		return;
	}
	card.classList.remove("hidden");
	body.innerHTML = rows.map((row) => {
		const appeal = row.appeal_status === "none" ? `<button class="connect-button" type="button" data-appeal="${esc(row.id)}">Appeal</button>` : row.appeal_status === "open" ? `<span class="tiny-note">Appeal received and waiting for review.</span>` : `<span class="tiny-note">Appeal ${esc(row.appeal_status)}.</span>`;
		return `<div class="account-standing-row"><strong>${esc(row.action.replace(/_/g, " "))}</strong><span>${esc(row.reason)} · ${esc(fmt(row.created_at))}${row.expires_at ? ` · until ${esc(new Date(row.expires_at).toLocaleDateString())}` : " · permanent"}</span>${appeal}</div>`;
	}).join("");
}
function showAppeal(id) {
	if (!id) return;
	openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">APPEAL</p><h2>Ask for a review</h2>
     <p>Explain why the restriction should be lifted. A reviewer reads this, not the whole street.</p>
     <form id="appealForm"><div class="modal-field"><label for="appealText">Your appeal</label><textarea id="appealText" name="text" required minlength="20" maxlength="2000" placeholder="At least twenty characters"></textarea></div>
     <div class="modal-actions"><button class="button-secondary" type="button" id="appealCancel">Cancel</button><button class="button-primary" type="submit">Send appeal</button></div></form>`, () => {
		$("appealCancel").onclick = closeModal;
		$("appealForm").onsubmit = async (event) => {
			event.preventDefault();
			const text = $("appealText").value.trim();
			if (text.length < 20) return toast("Explain your appeal in at least twenty characters.");
			const { error } = await db.rpc("admin_appeal", {
				_enforcement: id,
				_text: text
			});
			if (error) return toast(error.message);
			closeModal();
			toast("Your appeal was sent.");
			await loadAccountStanding();
		};
	});
}
function renderTop() {
	$("topbarCommunityName").textContent = current()?.name.toUpperCase() ?? "PICK COMMUNITY";
	const drawer = document.getElementById("drawerCommunity");
	if (drawer) drawer.textContent = current()?.name ?? "None yet";
}
function renderProfile() {
	const profile = st.profile;
	$("profileName").textContent = st.name || "Neighbour";
	$("profileEmail").textContent = st.email;
	$("profileUsername").textContent = st.username ? `@${st.username}` : "Set a username below";
	const avatar = $("profileAvatar");
	const avatarUrl = profile?.avatar_url ?? null;
	if (avatarUrl) {
		avatar.style.backgroundImage = `url(${avatarUrl})`;
		avatar.style.backgroundSize = "cover";
		avatar.style.backgroundPosition = "center";
		avatar.textContent = "";
	} else {
		avatar.style.backgroundImage = "";
		avatar.textContent = initials(st.name || st.email);
	}
	$("displayNameInput").value = st.name;
	$("usernameInput").value = st.username;
	$("bioInput").value = profile?.bio ?? "";
	$("toggleAllowDm").checked = profile?.allow_dm ?? true;
	$("toggleNearby").checked = profile?.nearby_opt_in ?? false;
	$("togglePhonePublic").checked = profile?.phone_public ?? false;
	const state = [
		profile?.phone_verified ? "Phone" : "",
		profile?.address_verified ? "Address" : "",
		profile?.identity_verified ? "Identity" : ""
	].filter(Boolean);
	$("verificationSummary").textContent = state.length ? `${state.join(" · ")} verified` : "Phone, address and identity checks are optional.";
	$("membershipList").innerHTML = st.communities.length ? st.communities.map((c) => `<div class="community-row"><span><strong>${esc(c.name)}</strong><small>${esc(c.kind)} · ${c.status === "verified" ? "Verified" : "Not yet verified"}</small></span>${c.id === st.communityId ? "<span class=\"check-mark\">✓</span>" : `<button class="connect-button" data-use="${c.id}">Open</button>`}</div>`).join("") : "<p class=\"tiny-note\">You haven't joined a community yet.</p>";
	$("businessState").textContent = st.businessState || "Private";
	$("businessSummary").textContent = st.businessState && st.businessState !== "No business yet" ? st.businessState : "Products, stock, POS, invoices and catalogues";
	$("adminCard").classList.toggle("hidden", !st.isMod && !st.isAdmin);
	renderVerification$1();
}
var communityNameOf = (id) => st.communities.find((c) => c.id === id)?.name ?? st.follows.find((c) => c.id === id)?.name ?? "Community";
function renderSaved() {
	const saved = st.savedPosts;
	$("savedList").innerHTML = saved.length ? saved.map((p) => `<div class="community-row"><span><strong>${esc(categoryLabel(p.category))}</strong><small>${esc(p.body.slice(0, 80))}</small></span><small class="tiny-note">${esc(communityNameOf(p.community_id))} · ${esc(fmt(p.created_at))}</small></div>`).join("") : "<p class=\"tiny-note\">Posts you save anywhere appear here.</p>";
}
function renderNotifications() {
	const list = $("notificationList");
	if (!st.notifications.length) {
		list.innerHTML = "<p class=\"tiny-note\">Nothing new.</p>";
		return;
	}
	list.innerHTML = st.notifications.slice(0, 8).map((n) => `<div class="notification-row ${n.read_at ? "read" : ""}"><span class="dot"></span><div><strong>${esc(n.title)}</strong><span>${esc(n.body)}</span><span>${fmt(n.created_at)}</span></div>${n.link.startsWith("chat:") ? `<button class="connect-button" data-notification-chat="${esc(n.link.slice(5))}">Open</button>` : ""}</div>`).join("");
}
async function loadNotifications() {
	if (!st.userId) return;
	const { data } = await db.from("notifications").select("id,kind,title,body,link,read_at,created_at").order("created_at", { ascending: false }).limit(30);
	st.notifications = data ?? [];
	renderNotifications();
}
async function refreshProfileExtras() {
	await Promise.all([
		loadVerification(),
		loadNotifications(),
		loadBusinessSummary()
	]);
	renderProfile();
}
async function loadBusinessSummary() {
	if (!st.userId) return;
	const { data } = await db.from("businesses").select("id,name,verification_status,catalogue_published").eq("owner_id", st.userId).maybeSingle();
	const business = data;
	st.businessId = business?.id ?? null;
	st.businessState = business ? `${business.name} · ${business.verification_status === "verified" ? "verified" : business.verification_status}` : "No business yet";
	let details = "";
	if (business) {
		const [products, sales] = await Promise.all([db.from("business_products").select("id", {
			count: "exact",
			head: true
		}).eq("business_id", business.id), db.from("sales").select("id", {
			count: "exact",
			head: true
		}).eq("business_id", business.id)]);
		const productCount = products.count ?? 0;
		const salesCount = sales.count ?? 0;
		details = ` · ${productCount} ${productCount === 1 ? "product" : "products"} · ${salesCount} ${salesCount === 1 ? "sale" : "sales"}`;
	}
	const node = $("businessState");
	if (node) node.textContent = business ? business.verification_status === "verified" ? "Verified" : "In review" : "Private";
	const summary = $("businessSummary");
	if (summary) summary.textContent = business ? `${business.name}${details} · ${business.catalogue_published ? "catalogue live" : "catalogue private"}` : "Products, stock, POS, invoices and catalogues";
	$("openBusinessButton").textContent = business ? "Open My Business" : "Create my business";
}
async function showPublicProfile(userId) {
	if (!userId) return;
	const { data, error } = await db.rpc("public_profile", { _user: userId });
	const row = Array.isArray(data) ? data[0] : data;
	if (error || !row) return toast("This profile isn't available to you.");
	const name = row.display_name || row.username || "Neighbour";
	const badges = [
		row.phone_verified ? "Phone" : "",
		row.address_verified ? "Address" : "",
		row.identity_verified ? "Identity" : ""
	].filter(Boolean);
	openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">NEIGHBOUR</p><h2>${esc(name)}</h2>
    <p>@${esc(row.username ?? "username")}${row.community_name ? ` · ${esc(row.community_name)}` : ""}</p>
    ${row.bio ? `<p class="map-detail-text">${esc(row.bio)}</p>` : ""}
    ${badges.length ? `<p class="tiny-note">${esc(badges.join(" · "))} verified</p>` : ""}
    ${row.phone ? `<p class="tiny-note">Phone: ${esc(row.phone)}</p>` : ""}
    <p class="modal-note">Only what this neighbour chose to share is shown. Home addresses are never published.</p>
    <div class="modal-actions">${row.id === st.userId ? "<button class=\"button-secondary\" type=\"button\" id=\"profileClose\">Close</button>" : "<button class=\"button-secondary danger-action\" type=\"button\" id=\"profileReport\">Report</button><button class=\"button-primary\" type=\"button\" id=\"profileMessage\">Message</button>"}</div>`, () => {
		$("profileClose")?.addEventListener("click", closeModal);
		$("profileMessage")?.addEventListener("click", () => void startConversationWith(row.id));
		$("profileReport")?.addEventListener("click", () => showReport({
			kind: "user",
			id: row.id,
			label: "account"
		}));
	});
}
async function startConversationWith(userId) {
	const { data, error } = await supabase.rpc("create_direct_conversation", { _other: userId });
	if (error || !data) return toast(error?.message ?? "Personal messages are unavailable.");
	closeModal();
	switchTab("chat");
	await loadConversations();
	await openConversation(data);
}
async function loadNearbyNeighbours() {
	if (!st.userId) return;
	const { data, error } = await db.rpc("nearby_neighbours");
	st.neighbours = error ? [] : data ?? [];
	renderNearby();
}
function renderNearby() {
	const node = document.getElementById("nearbyList");
	if (!node) return;
	node.innerHTML = st.neighbours.length ? st.neighbours.map((n) => `<div class="community-row"><span><strong>${esc(n.display_name || n.username || "Neighbour")}</strong><small>@${esc(n.username ?? "username")}${n.community_name ? ` · ${esc(n.community_name)}` : ""}</small></span><button class="connect-button" data-neighbour-view="${n.id}">View</button><button class="connect-button" data-neighbour-message="${n.id}">Message</button></div>`).join("") : "<p class=\"tiny-note\">No neighbours have opted in yet. Turn on Nearby discovery in your privacy settings to appear here too.</p>";
}
async function loadBusinessFollows() {
	if (!st.userId) return;
	const { data } = await db.from("business_follows").select("business_id");
	const ids = (data ?? []).map((row) => row.business_id);
	if (!ids.length) {
		st.businessFollows = [];
		renderFollowedBusinesses();
		return;
	}
	const { data: rows } = await db.from("businesses").select("id,name,owner_id").in("id", ids);
	st.businessFollows = (rows ?? []).map((row) => ({
		business_id: row.id,
		name: row.name,
		owner_id: row.owner_id
	}));
	renderFollowedBusinesses();
}
function renderFollowedBusinesses() {
	const node = document.getElementById("followedBusinessList");
	if (!node) return;
	node.innerHTML = st.businessFollows.length ? st.businessFollows.map((b) => `<div class="community-row"><span><strong>${esc(b.name)}</strong><small>Their posts also appear under "Communities I follow"</small></span><button class="connect-button" data-catalogue="${b.business_id}">Catalogue</button><button class="connect-button" data-unfollow-business="${b.business_id}">Unfollow</button></div>`).join("") : "<p class=\"tiny-note\">Follow a business from its catalogue to see its owner's posts.</p>";
}
async function toggleCommentReaction(commentId, reaction) {
	const { error } = (st.commentReactions.get(commentId) ?? []).some((r) => r.user_id === st.userId && r.reaction === reaction) ? await db.from("comment_reactions").delete().eq("comment_id", commentId).eq("user_id", st.userId).eq("reaction", reaction) : await db.from("comment_reactions").insert({
		comment_id: commentId,
		reaction
	});
	if (error) toast("Couldn't save that reaction.");
}
function showEditComment(comment, postId) {
	openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">EDIT COMMENT</p><h2>Update your comment</h2>
  <form id="editCommentForm"><div class="modal-field"><label for="editCommentBody">COMMENT</label><textarea id="editCommentBody" maxlength="1000" required>${esc(comment.body)}</textarea></div>
  <div class="modal-actions"><button class="button-primary" type="submit">Save</button></div></form>`, () => {
		$("editCommentForm").onsubmit = async (event) => {
			event.preventDefault();
			const body = $("editCommentBody").value.trim();
			if (!body) return;
			const first = await db.from("comments").update({
				body,
				edited_at: (/* @__PURE__ */ new Date()).toISOString()
			}).eq("id", comment.id);
			const result = first.error ? await db.from("comments").update({ body }).eq("id", comment.id) : first;
			if (result.error) return toast(result.error.message);
			closeModal();
			await loadComments(postId);
			renderFeed();
			toast("Comment updated.");
		};
	});
}
function registerOfflineMap() {
	if (!("serviceWorker" in navigator)) return;
	if (["localhost", "127.0.0.1"].includes(window.location.hostname)) return;
	navigator.serviceWorker.register("/sw.js").catch(() => void 0);
}
var ensuredProfileFor = "";
async function onSignedIn(userId, email) {
	if (ensuredProfileFor !== userId) {
		ensuredProfileFor = userId;
		await ensureProfileForOAuthUser();
	}
	if (st.userId === userId) return;
	st.userId = userId;
	st.email = email;
	closeModalPublic();
	const { data: prof } = await db.from("profiles").select("*").eq("id", userId).maybeSingle();
	const profile = prof ?? null;
	st.profile = profile;
	st.name = profile?.display_name ?? "";
	st.username = profile?.username ?? "";
	const modResult = await db.rpc("is_mod");
	st.isMod = Boolean(modResult.data);
	const adminMe = (await db.rpc("admin_me")).data;
	st.isAdmin = Array.isArray(adminMe?.roles) && adminMe.roles.length > 0;
	await loadCommunities();
	if (profile?.community_id && st.communities.some((c) => c.id === profile.community_id)) st.communityId = profile.community_id;
	else if (st.communities.length) st.communityId = st.communities[0].id;
	else if (st.follows.length) st.communityId = st.follows[0].id;
	else st.communityId = null;
	renderTop();
	renderProfile();
	renderFilters();
	hydrateWallet();
	await Promise.all([
		refreshProfileExtras(),
		loadSavedPosts(),
		loadBusinessFollows(),
		loadNearbyNeighbours()
	]);
	refreshCommunityStrip({
		userId: st.userId,
		communityId: st.communityId,
		communityName: current()?.name ?? "",
		isMod: st.isMod
	});
	try {
		st.groups = await listFollowedGroups();
	} catch {
		st.groups = [];
	}
	suggestedGroups = null;
	if (st.groups.length) st.scope = "following";
	window.dispatchEvent(new CustomEvent("my-street:signed-in"));
	await Promise.all([loadPlatformAnnouncements(), loadAccountStanding()]);
	await loadFeed(true);
	subscribeToFeed();
	loadConversations();
	loadBlocked();
	subscribeToCalls();
}
function onSignedOut() {
	ensuredProfileFor = "";
	if (messageChannel) {
		supabase.removeChannel(messageChannel);
		messageChannel = null;
	}
	if (typingChannel) {
		supabase.removeChannel(typingChannel);
		typingChannel = null;
	}
	if (feedChannel) {
		supabase.removeChannel(feedChannel);
		feedChannel = null;
	}
	if (callChannel) {
		supabase.removeChannel(callChannel);
		callChannel = null;
	}
	closeJitsiCall();
	activeCallId = null;
	renderCallButtons(null);
	Object.assign(st, {
		userId: "",
		email: "",
		name: "",
		username: "",
		profile: null,
		communityId: null,
		communities: [],
		follows: [],
		groups: [],
		posts: [],
		conversations: [],
		activeConversation: null,
		messages: [],
		blocked: [],
		notifications: [],
		savedPosts: [],
		neighbours: [],
		businessFollows: [],
		typing: [],
		messagesHasMore: false,
		messagesLoadingOlder: false,
		isMod: false,
		isAdmin: false,
		businessId: null,
		businessState: "",
		scope: "street",
		page: 20,
		hasMore: false
	});
	document.getElementById("platformNotice")?.classList.add("hidden");
	document.getElementById("accountStanding")?.classList.add("hidden");
	suggestedGroups = null;
	st.saved.clear();
	st.names.clear();
	st.comments.clear();
	st.openComments.clear();
	st.media.clear();
	st.commentReactions.clear();
	$("chatScreen").classList.add("hidden");
	renderTop();
	renderFeed();
	renderChat();
	renderProfile();
	renderNotifications();
	showAuth();
}
function start() {
	renderFilters();
	renderFeed();
	renderProfile();
	document.querySelectorAll(".nav-item").forEach((b) => b.onclick = () => switchTab(b.dataset["tab"]));
	document.querySelectorAll("[data-drawer-tab]").forEach((b) => b.onclick = () => switchTab(b.dataset["drawerTab"]));
	$("drawerDesk").onclick = () => document.querySelector("#communityStrip [data-desk='notices']")?.click();
	$("drawerBusiness").onclick = () => void openBusiness();
	$("drawerGroups").onclick = () => {
		closeModalPublic();
		openGroups();
	};
	$("drawerVerification").onclick = () => {
		switchTab("profile");
		window.setTimeout(() => document.getElementById("verificationList")?.scrollIntoView({
			behavior: "smooth",
			block: "center"
		}), 140);
	};
	$("drawerAdmin").onclick = () => openAdministration();
	$("drawerChangeCommunity").onclick = () => showCommunityPicker();
	$("newPostButton").onclick = () => void showNewPost();
	$("emptyFeedAction").onclick = () => st.groups.length ? void showNewPost() : void openGroups("discover");
	$("emptyFeedGroups").onclick = async (event) => {
		const button = event.target.closest("[data-suggest-follow]");
		if (!button) return;
		const id = button.dataset["suggestFollow"];
		if (!id) return;
		const result = await followGroup(id);
		if (result.error) return toast(result.error);
		suggestedGroups = null;
		st.groups = await listFollowedGroups();
		st.scope = "following";
		toast("Following. Its posts are now on your feed.");
		await loadFeed(true);
	};
	$("topbarCommunity").onclick = () => showCommunityPicker();
	$("findCommunityButton").onclick = () => showCommunityPicker();
	$("feedFilters").onclick = (e) => {
		const b = e.target.closest("[data-filter]");
		if (b) {
			st.filter = b.dataset["filter"];
			renderFilters();
			renderFeed();
		}
	};
	$("feedScope").onclick = (e) => {
		const button = e.target.closest("[data-scope]");
		if (!button) return;
		st.scope = button.dataset["scope"];
		renderFeed();
		loadFeed(true);
	};
	$("feedMore").onclick = () => void loadFeed(false);
	$("feedList").addEventListener("click", onFeedClick);
	$("feedList").addEventListener("submit", onFeedSubmit);
	$("newChatButton").onclick = showNewChat;
	$("emptyChatAction").onclick = showNewChat;
	$("chatFilters").onclick = (e) => {
		const b = e.target.closest("[data-chat-filter]");
		if (b) {
			st.chatFilter = b.dataset["chatFilter"];
			$("chatFilters").querySelectorAll("button").forEach((x) => x.classList.toggle("selected", x === b));
			loadConversations();
		}
	};
	$("chatSearch").oninput = (e) => {
		st.chatSearch = e.target.value;
		loadConversations();
	};
	$("chatList").onclick = (e) => {
		const b = e.target.closest("[data-open-chat],[data-join-chat]");
		if (b) openConversation(b.dataset["openChat"] ?? b.dataset["joinChat"]);
	};
	$("chatTitle").onclick = () => {
		const c = activeChat();
		if (c && c.kind === "direct") showPublicProfile(otherMember(c));
	};
	$("nearbyList").onclick = (e) => {
		const button = e.target.closest("[data-neighbour-view],[data-neighbour-message]");
		if (!button) return;
		const view = button.dataset["neighbourView"];
		if (view) return void showPublicProfile(view);
		const message = button.dataset["neighbourMessage"];
		if (message) startConversationWith(message);
	};
	$("followedBusinessList").onclick = async (e) => {
		const button = e.target.closest("[data-catalogue],[data-unfollow-business]");
		if (!button) return;
		const catalogue = button.dataset["catalogue"];
		if (catalogue) return void showPublicCatalogue(catalogue);
		const business = button.dataset["unfollowBusiness"];
		if (!business) return;
		const { error } = await db.from("business_follows").delete().eq("business_id", business);
		if (error) return toast(error.message);
		await loadBusinessFollows();
		await loadFeed(true);
		toast("Stopped following this business.");
	};
	$("messageInput").addEventListener("input", () => void announceTyping());
	let feedSearchTimer;
	$("feedSearch").addEventListener("input", (e) => {
		st.search = e.target.value;
		clearTimeout(feedSearchTimer);
		feedSearchTimer = setTimeout(() => void loadFeed(true), 300);
	});
	window.addEventListener("my-street:business-follow-changed", () => {
		loadBusinessFollows();
		loadFeed(true);
	});
	window.addEventListener("my-street:groups-changed", () => {
		listFollowedGroups().then((groups) => {
			st.groups = groups;
			if (groups.length) st.scope = "following";
			loadFeed(true);
		});
	});
	window.addEventListener("my-street:new-post", (event) => {
		const groupId = event.detail?.groupId;
		closeGroups();
		showNewPost(groupId);
	});
	$("closeChatButton").onclick = closeChat;
	$("chatMessages").addEventListener("click", onMessageAction);
	$("chatMenuButton").onclick = showChatOptions;
	$("callAudioButton").onclick = () => void startCall("audio");
	$("callVideoButton").onclick = () => void startCall("video");
	$("messageSearch").oninput = (e) => {
		st.messageSearch = e.target.value;
		renderMessages();
	};
	$("cancelReplyButton").onclick = () => {
		st.replyTo = null;
		$("replyPreview").classList.add("hidden");
	};
	$("attachImageButton").onclick = () => $("chatImageInput").click();
	$("chatImageInput").onchange = async (e) => {
		const input = e.target, file = input.files?.[0];
		if (file) await sendChatAttachment(file, "image");
		input.value = "";
	};
	$("voiceButton").onclick = toggleRecording;
	$("messageForm").onsubmit = async (e) => {
		e.preventDefault();
		if (st.sending || !activeChat()) return;
		const input = $("messageInput"), body = input.value.trim();
		if (!body) return;
		st.sending = true;
		const { error } = await supabase.from("messages").insert({
			conversation_id: activeChat().id,
			body,
			reply_to: st.replyTo
		});
		st.sending = false;
		if (error) return toast(error.message);
		input.value = "";
		st.replyTo = null;
		$("replyPreview").classList.add("hidden");
		await loadMessages();
	};
	$("blockedList").onclick = async (e) => {
		const b = e.target.closest("[data-unblock]");
		if (!b) return;
		const { error } = await supabase.from("user_blocks").delete().eq("blocked_id", b.dataset["unblock"]);
		if (!error) {
			await loadBlocked();
			toast("Account unblocked.");
		}
	};
	$("membershipList").onclick = (e) => {
		const b = e.target.closest("[data-use]");
		if (b) setCurrent(b.dataset["use"]).then(() => switchTab("home"));
	};
	$("followList").onclick = (e) => {
		const b = e.target.closest("[data-unfollow]");
		if (!b) return;
		const community = st.follows.find((c) => c.id === b.dataset["unfollow"]);
		if (community) followCommunity(community, false);
	};
	$("saveNameButton").onclick = async () => {
		const name = $("displayNameInput").value.trim();
		const { error } = await supabase.from("profiles").update({ display_name: name }).eq("id", st.userId);
		if (error) return toast("Couldn't save your name.");
		st.name = name;
		if (st.profile) st.profile.display_name = name;
		renderProfile();
		renderFeed();
		toast("Name saved.");
	};
	$("claimUsernameButton").onclick = async () => {
		const username = $("usernameInput").value.trim().toLowerCase();
		if (!/^[a-z0-9_]{3,20}$/.test(username)) return toast("Use 3-20 letters, numbers or underscores.");
		const { error } = await db.rpc("claim_username", { _username: username });
		if (error) return toast(error.message);
		st.username = username;
		if (st.profile) st.profile.username = username;
		renderProfile();
		toast("Username saved.");
	};
	$("saveBioButton").onclick = async () => {
		const bio = $("bioInput").value.trim();
		const { error } = await db.from("profiles").update({ bio }).eq("id", st.userId);
		if (error) return toast(error.message);
		if (st.profile) st.profile.bio = bio;
		toast("About you saved.");
	};
	$("changeAvatarButton").onclick = () => $("avatarInput").click();
	$("avatarInput").onchange = async (e) => {
		const input = e.target;
		const file = input.files?.[0];
		input.value = "";
		if (!file) return;
		try {
			const photo = await prepareProfilePhoto(file);
			const url = await uploadToCloudinary(photo, st.userId, "avatars");
			const { error } = await db.from("profiles").update({ avatar_url: url }).eq("id", st.userId);
			if (error) return toast(error.message);
			if (st.profile) st.profile.avatar_url = url;
			renderProfile();
			toast("Profile photo updated.");
		} catch (uploadError) {
			toast(uploadError instanceof Error ? uploadError.message : "The photo could not be uploaded.");
		}
	};
	for (const [id, field] of [
		["toggleAllowDm", "allow_dm"],
		["toggleNearby", "nearby_opt_in"],
		["togglePhonePublic", "phone_public"]
	]) $(id).onchange = async () => {
		const input = $(id);
		if (field === "phone_public" && input.checked && !st.profile?.phone_verified) {
			input.checked = false;
			return toast("Verify your phone before showing it.");
		}
		const { error } = await db.from("profiles").update({ [field]: input.checked }).eq("id", st.userId);
		if (error) return toast(error.message);
		if (st.profile) st.profile[field] = input.checked;
		toast("Privacy setting saved.");
	};
	$("markNotificationsRead").onclick = async () => {
		const { error } = await db.from("notifications").update({ read_at: (/* @__PURE__ */ new Date()).toISOString() }).is("read_at", null);
		if (error) return toast(error.message);
		await loadNotifications();
	};
	$("notificationList").onclick = async (e) => {
		const b = e.target.closest("[data-notification-chat]");
		if (!b) return;
		const id = b.dataset["notificationChat"];
		await loadConversations();
		await openConversation(id);
	};
	$("openBusinessButton").onclick = () => void openBusiness();
	$("openAdminButton").onclick = () => openAdministration();
	$("accountStanding").onclick = (event) => {
		const button = event.target.closest("[data-appeal]");
		if (!button) return;
		showAppeal(button.dataset["appeal"] ?? "");
	};
	registerOfflineMap();
	$("adminClose").onclick = closeAdmin;
	mountCommunityDesk();
	$("communityClose").onclick = closeCommunityDesk;
	$("signOutAllButton").onclick = async () => {
		if (!await confirmAction("Sign out everywhere", "Every device signed in to this account will be signed out.", "Sign out all")) return;
		await supabase.auth.signOut({ scope: "global" });
	};
	$("signOutButton").onclick = () => supabase.auth.signOut();
	mountBusiness();
	initGroups();
	initWallet();
	supabase.auth.onAuthStateChange((_e, session) => {
		if (session?.user) setTimeout(() => onSignedIn(session.user.id, session.user.email ?? ""), 0);
		else if (st.userId || !$("modalCard").innerHTML) onSignedOut();
	});
	supabase.auth.getUser().then(({ data }) => {
		if (data.user) onSignedIn(data.user.id, data.user.email ?? "");
		else onSignedOut();
	});
}
//#endregion
export { start };
