import { supabase } from "@/integrations/supabase/client";
import { db } from "@/integrations/supabase/db";
import { $, closeModal, confirmAction, esc, openModal, toast, timeAgo } from "@/mesh/ui";
import { removeMedia, uploadMedia } from "@/mesh/storage";

type Profile = {
  id: string;
  username: string;
  display_name: string;
  community_id: string | null;
  phone: string | null;
  phone_verified: boolean;
  address_verified: boolean;
  identity_verified: boolean;
};

type VerificationRequest = {
  id: string;
  kind: string;
  status: string;
  reference: string;
  document_path: string | null;
  review_note: string;
  created_at: string;
};

type Business = { id: string; name: string; verification_status: string };

type ResidencyClaim = {
  id: string;
  community_id: string;
  method: string;
  status: "collecting" | "ready" | "confirmed" | "rejected" | "cancelled";
  reference: string;
  days_confirmed: number;
  started_at: string;
  confirm_after: string;
  confirmed_at: string | null;
};

const state = {
  profile: null as Profile | null,
  requests: [] as VerificationRequest[],
  business: null as Business | null,
  residency: null as ResidencyClaim | null,
};

const LEVELS = [
  {
    kind: "phone",
    icon: "mint",
    title: "Level 1 · Phone",
    body: "Confirms you can receive messages on this number. It does not prove your name or address.",
    svg: '<path d="M7 3h3l2 5-2 1.5a11 11 0 0 0 4.5 4.5L16 12l5 2v3a2 2 0 0 1-2 2A15 15 0 0 1 4 6a2 2 0 0 1 2-2Z"/>',
  },
  {
    kind: "address",
    icon: "blue",
    title: "Level 2 · Address",
    body: "Reviewed privately by moderators. Your exact address is never shown to other people.",
    svg: '<path d="M3 11 12 4l9 7"/><path d="M5 10v10h14V10"/>',
  },
  {
    kind: "identity",
    icon: "amber",
    title: "Level 3 · Identity",
    body: "For a personal identity check. Identity verification does not make a business verified.",
    svg: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="11" r="2"/><path d="M6 16a3 3 0 0 1 6 0M15 10h4m-4 3h4"/>',
  },
] as const;

function badge(verified: boolean, pending: boolean) {
  if (verified) return '<span class="biz-badge ok">Verified</span>';
  if (pending) return '<span class="biz-badge warn">In review</span>';
  return '<span class="biz-badge">Not verified</span>';
}

const pendingOf = (kind: string) => state.requests.some((request) => request.kind === kind && request.status === "pending");
const latestOf = (kind: string) => state.requests.find((request) => request.kind === kind);

export async function loadVerification() {
  const { data: session } = await supabase.auth.getUser();
  if (!session.user) return null;
  const [profile, requests, business] = await Promise.all([
    db.from("profiles").select("id,username,display_name,phone,phone_verified,address_verified,identity_verified").eq("id", session.user.id).maybeSingle(),
    db
      .from("verification_requests")
      .select("id,kind,status,reference,document_path,review_note,created_at")
      .eq("user_id", session.user.id)
      .order("created_at", { ascending: false }),
    db.from("businesses").select("id,name,verification_status").eq("owner_id", session.user.id).maybeSingle(),
  ]);
  state.profile = (profile.data as Profile | null) ?? null;
  state.requests = (requests.data ?? []) as VerificationRequest[];
  state.business = (business.data as Business | null) ?? null;
  state.residency = null;
  if (state.profile?.community_id) {
    const { data } = await db
      .from("residency_checks")
      .select("id,community_id,method,status,reference,days_confirmed,started_at,confirm_after,confirmed_at")
      .eq("user_id", session.user.id)
      .eq("community_id", state.profile.community_id)
      .in("status", ["collecting", "ready"])
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    state.residency = (data as ResidencyClaim | null) ?? null;
  }
  renderVerification();
  return state.profile;
}

export function renderVerification() {
  const list = $("verificationList");
  if (!list) return;
  const profile = state.profile;
  if (!profile) {
    list.innerHTML = '<p class="tiny-note">Sign in to see verification.</p>';
    return;
  }
  const rows = LEVELS.map((level) => {
    const verified = level.kind === "phone" ? profile.phone_verified : level.kind === "address" ? profile.address_verified : profile.identity_verified;
    const pending = pendingOf(level.kind);
    const latest = latestOf(level.kind);
    const claim = level.kind === "address" ? state.residency : null;
    const progress = claim
      ? ` Location check: day ${Math.min(claim.days_confirmed, 3)} of 3${claim.status === "ready" ? " — ready to confirm." : " — check in once a day."}`
      : "";
    const label = verified ? "Done" : claim ? (claim.status === "ready" ? "Confirm" : "Check in") : pending ? "In review" : "Start";
    return `<div class="verify-level">
      <div class="setting-icon ${level.icon}"><svg viewBox="0 0 24 24">${level.svg}</svg></div>
      <div><strong>${level.title}</strong><span>${level.body}${progress}${latest && latest.status === "rejected" ? ` Last review: ${esc(latest.review_note || "not accepted")}.` : ""}</span></div>
      ${badge(verified, pending || Boolean(claim && claim.status === "ready"))}
      <button type="button" class="connect-button" data-verify="${level.kind}" ${verified ? "disabled" : ""}>${label}</button>
    </div>`;
  }).join("");
  const business = state.business;
  const businessRow = `<div class="verify-level">
    <div class="setting-icon mint"><svg viewBox="0 0 24 24"><path d="M4 9h16l-1.5-4h-13L4 9Z"/><path d="M5 9v10h14V9"/><path d="M9 19v-5h6v5"/></svg></div>
    <div><strong>Business verification</strong><span>${business ? "Separate from your personal identity. A verified business is not a guarantee that products are genuine." : "Create My Business first, then apply for verification to appear on the map."}</span></div>
    ${business ? badge(business.verification_status === "verified", business.verification_status === "pending") : '<span class="biz-badge">No business</span>'}
    <button type="button" class="connect-button" data-verify="business" ${!business || business.verification_status === "verified" ? "disabled" : ""}>${business && business.verification_status === "pending" ? "In review" : business && business.verification_status === "verified" ? "Done" : "Start"}</button>
  </div>`;
  list.innerHTML = rows + businessRow;
  list.querySelectorAll<HTMLElement>("[data-verify]").forEach((button) => {
    button.onclick = () => {
      const kind = button.dataset["verify"]!;
      if (kind === "phone") openPhoneVerification();
      else if (kind === "business") void startBusinessVerification();
      else if (kind === "address") void openAddressVerification();
      else openDocumentVerification("identity");
    };
  });
  if (profile.phone_verified) $("profilePhoneBadge")?.classList.remove("hidden");
}

/* ------------------------------------------------------------------ */
/* Level 1 — phone                                                     */
/* ------------------------------------------------------------------ */
function openPhoneVerification() {
  const profile = state.profile;
  openModal(
    `<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">LEVEL 1</p><h2>Verify your phone</h2>
     <p>We send a one-time code by SMS. Your number stays private unless you choose to show it on your profile.</p>
     <form id="phoneForm"><div class="modal-field"><label for="phoneInput">PHONE NUMBER</label><input id="phoneInput" type="tel" maxlength="20" inputmode="tel" required placeholder="+234 800 000 0000" value="${esc(profile?.phone ?? "")}" /></div>
     <p class="modal-note">Use the international format, starting with + and your country code.</p>
     <div class="modal-actions"><button class="button-secondary" type="button" id="phoneManual">Request manual review</button><button class="button-primary" type="submit">Send code</button></div></form>`,
    () => {
      const manual = () => {
        $("modalBackdrop").classList.add("hidden");
        void submitPhoneReview($<HTMLInputElement>("phoneInput").value.trim());
      };
      $("phoneManual").onclick = manual;
      $<HTMLFormElement>("phoneForm").onsubmit = async (event) => {
        event.preventDefault();
        const phone = $<HTMLInputElement>("phoneInput").value.trim();
        if (!/^\+\d{8,15}$/.test(phone)) return toast("Enter the number with its country code, e.g. +2348000000000.");
        const { error } = await supabase.auth.updateUser({ phone });
        if (error) {
          $("modalBackdrop").classList.add("hidden");
          toast(error.message.includes("provider") || error.message.includes("not enabled")
            ? "SMS is not enabled on this deployment. Request a manual review instead."
            : error.message);
          if (error.message.includes("provider") || error.message.includes("not enabled")) void submitPhoneReview(phone);
          return;
        }
        openCodeEntry(phone);
      };
    },
  );
}

function openCodeEntry(phone: string) {
  openModal(
    `<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">LEVEL 1</p><h2>Enter the code</h2>
     <p>We sent a code to ${esc(phone)}. It usually arrives within a minute.</p>
     <form id="codeForm"><div class="modal-field"><label for="otpInput">CODE</label><input id="otpInput" inputmode="numeric" maxlength="8" required autocomplete="one-time-code" /></div>
     <div class="modal-actions"><button class="button-secondary" type="button" id="codeManual">Use manual review</button><button class="button-primary" type="submit">Confirm</button></div></form>`,
    () => {
      $("codeManual").onclick = () => {
        $("modalBackdrop").classList.add("hidden");
        void submitPhoneReview(phone);
      };
      $<HTMLFormElement>("codeForm").onsubmit = async (event) => {
        event.preventDefault();
        const token = $<HTMLInputElement>("otpInput").value.trim();
        const { error } = await supabase.auth.verifyOtp({ phone, token, type: "phone_change" });
        if (error) return toast("That code did not work. Check it and try again.");
        const { data, error: syncError } = await db.rpc("sync_phone_verification");
        if (syncError) return toast(syncError.message);
        if (!data) return toast("Supabase has not confirmed this number yet. Try again in a moment.");
        $("modalBackdrop").classList.add("hidden");
        toast("Phone verified.");
        await loadVerification();
      };
    },
  );
}

/* ------------------------------------------------------------------ */
/* Level 2 — residency: three days of location, or another method      */
/* ------------------------------------------------------------------ */
function readPosition(): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      return reject(new Error("This browser cannot read a location. Upload proof of address instead."));
    }
    navigator.geolocation.getCurrentPosition(
      resolve,
      (error) => {
        if (error.code === error.PERMISSION_DENIED) {
          reject(new Error("Location permission was denied. Allow it for this site, or use another method."));
        } else if (error.code === error.TIMEOUT) {
          reject(new Error("Reading your location timed out. Try again somewhere with a clearer signal."));
        } else {
          reject(new Error("Your location is unavailable. Upload proof of address or ask a moderator instead."));
        }
      },
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 60_000 },
    );
  });
}

async function openAddressVerification() {
  await loadVerification();
  const profile = state.profile;
  if (!profile) return toast("Sign in to verify your address.");
  if (profile.address_verified) {
    openModal(
      `<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">LEVEL 2</p><h2>Address verified</h2>
       <p>Your residency is confirmed. Your exact address and coordinates are not shown to neighbours.</p>`,
    );
    return;
  }
  if (!profile.community_id) return toast("Join your street first — residency is checked against your community.");
  if (state.residency) return showResidencyProgress(state.residency);

  openModal(
    `<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">LEVEL 2</p><h2>Confirm where you live</h2>
     <p>Choose one method. Your exact address and coordinates stay private and are never shown on your profile.</p>
     <div class="biz-toolbar" style="flex-direction:column">
       <button type="button" class="button-primary" id="residencyLocation">Use my location for 3 days</button>
       <button type="button" class="button-secondary" id="residencyDocument">Upload proof of address</button>
       <button type="button" class="button-secondary" id="residencyNeighbour">Ask a neighbour or moderator</button>
     </div>
     <p class="modal-note">The location check records one check-in a day for three days while you are near your street. It works in every country and uses metres from the street centre. If you prefer, a document or a person can confirm you instead.</p>`,
    () => {
      $("residencyLocation").onclick = () => void startLocationCheck(profile.community_id!);
      $("residencyDocument").onclick = () => {
        closeModal();
        openDocumentVerification("address");
      };
      $("residencyNeighbour").onclick = () => showResidencyReviewForm(profile.community_id!);
    },
  );
}

async function startLocationCheck(communityId: string) {
  toast("Reading your location…");
  try {
    const position = await readPosition();
    const { error } = await db.rpc("start_residency_check", {
      _community: communityId,
      _lat: position.coords.latitude,
      _lng: position.coords.longitude,
      _accuracy: position.coords.accuracy ?? null,
    });
    if (error) return toast(error.message);
    closeModal();
    toast("Day 1 recorded. Check in once a day for three days.");
    await refreshVerificationCard();
    if (state.residency) showResidencyProgress(state.residency);
  } catch (error) {
    toast(error instanceof Error ? error.message : "Could not read your location.");
  }
}

function showResidencyProgress(claim: ResidencyClaim) {
  const days = Math.min(claim.days_confirmed, 3);
  const ready = claim.status === "ready";
  openModal(
    `<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">LEVEL 2 · ${esc(claim.reference)}</p><h2>Residency check</h2>
     <div class="biz-stats">
       <div class="biz-stat"><span>DAYS</span><strong>${days} / 3</strong><small>One check-in per day</small></div>
       <div class="biz-stat"><span>${ready ? "STATUS" : "CONFIRM FROM"}</span><strong>${ready ? "Ready" : esc(new Date(claim.confirm_after).toLocaleDateString())}</strong><small>${ready ? "Confirm now" : "Keep checking in"}</small></div>
     </div>
     <p class="tiny-note">Your location is used only to confirm you are near your street. It is stored privately, never shown on your profile, and each day counts once. Check-ins outside the street radius are refused.</p>
     <div class="biz-toolbar" style="flex-direction:column">
       <button type="button" class="button-primary" id="residencyPing">Check in today</button>
       <button type="button" class="button-primary" id="residencyConfirm" ${ready ? "" : "disabled"}>${ready ? "Confirm residency" : "Confirm after three days"}</button>
       <button type="button" class="button-secondary" id="residencyCancel">Cancel this check</button>
     </div>`,
    () => {
      $("residencyPing").onclick = () => void checkInResidency(claim);
      if (ready) $("residencyConfirm").onclick = () => void confirmResidency(claim);
      $("residencyCancel").onclick = async () => {
        if (!(await confirmAction("Cancel residency check", "The days recorded so far are discarded. You can start again at any time.", "Cancel check"))) return;
        const { error } = await db.rpc("cancel_residency_check", { _check: claim.id });
        if (error) return toast(error.message);
        closeModal();
        toast("Residency check cancelled.");
        await refreshVerificationCard();
      };
    },
  );
}

async function checkInResidency(claim: ResidencyClaim) {
  toast("Reading your location…");
  try {
    const position = await readPosition();
    const { data, error } = await db.rpc("record_residency_ping", {
      _check: claim.id,
      _lat: position.coords.latitude,
      _lng: position.coords.longitude,
      _accuracy: position.coords.accuracy ?? null,
    });
    if (error) return toast(error.message);
    const days = Math.min(Number(data) || claim.days_confirmed, 3);
    toast(`Check-in recorded: day ${days} of 3.`);
    await refreshVerificationCard();
    if (state.residency) showResidencyProgress(state.residency);
  } catch (error) {
    toast(error instanceof Error ? error.message : "Could not read your location.");
  }
}

async function confirmResidency(claim: ResidencyClaim) {
  const { error } = await db.rpc("confirm_residency", { _check: claim.id });
  if (error) return toast(error.message);
  closeModal();
  toast("Address verified.");
  await refreshVerificationCard();
}

function showResidencyReviewForm(communityId: string) {
  openModal(
    `<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">LEVEL 2</p><h2>Ask for a review</h2>
     <p>If the location check is not possible, a neighbour who knows you or a moderator who visits can confirm your residency instead.</p>
     <form id="residencyReviewForm">
       <div class="modal-field"><label for="residencyMethod">WHO CAN CONFIRM YOU?</label><select id="residencyMethod"><option value="neighbour">A neighbour</option><option value="moderator">A moderator visit</option></select></div>
       <div class="modal-field"><label for="residencyNote">NOTE (OPTIONAL)</label><textarea id="residencyNote" maxlength="200" placeholder="e.g. I have lived on this street for six years and attend the residents' meetings"></textarea></div>
       <p class="modal-note">Do not write anyone's home address or phone number here. A moderator reviews the request privately.</p>
       <div class="modal-actions"><button class="button-primary" type="submit">Send for review</button></div>
     </form>`,
    () => {
      $<HTMLFormElement>("residencyReviewForm").onsubmit = async (event) => {
        event.preventDefault();
        const { error } = await db.rpc("request_residency_review", {
          _community: communityId,
          _method: $<HTMLSelectElement>("residencyMethod").value,
          _note: $<HTMLTextAreaElement>("residencyNote").value.trim(),
        });
        if (error) return toast(error.message);
        closeModal();
        toast("Sent for review. A moderator will check it.");
        await refreshVerificationCard();
      };
    },
  );
}

async function submitPhoneReview(phone: string) {
  if (!phone) return toast("Enter the number you want reviewed.");
  const { error } = await db.from("verification_requests").insert({ kind: "phone", reference: phone, status: "pending" });
  if (error) return toast(error.message);
  toast("Sent for manual review. A moderator will check the number.");
  await loadVerification();
}

/* ------------------------------------------------------------------ */
/* Levels 2 and 3 — documents                                          */
/* ------------------------------------------------------------------ */
const DOC_TYPES: Record<string, { label: string; options: string[] }> = {
  address: { label: "Proof of address", options: ["Utility bill", "Tenancy agreement", "Bank statement", "Community attestation"] },
  identity: { label: "Identity document", options: ["National ID (NIN)", "Passport", "Driver licence", "Voter card"] },
  business: { label: "Business document", options: ["CAC registration", "Business permit", "Tax document", "Local association letter"] },
};

function openDocumentVerification(kind: "address" | "identity" | "business") {
  const config = DOC_TYPES[kind]!;
  openModal(
    `<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">${kind === "business" ? "BUSINESS VERIFICATION" : kind === "address" ? "LEVEL 2" : "LEVEL 3"}</p><h2>${config.label}</h2>
     <p>Upload a document and describe it. Only you and authorised moderators can open it; it is never shown on your profile or in the community feed.</p>
     <form id="docForm">
       <div class="modal-field"><label for="docType">DOCUMENT TYPE</label><select id="docType">${config.options.map((option) => `<option>${option}</option>`).join("")}</select></div>
       <div class="modal-field"><label for="docReference">REFERENCE OR ISSUER (OPTIONAL)</label><input id="docReference" maxlength="200" placeholder="e.g. issued by Calabar South LGA" /></div>
       <div class="modal-field"><label for="docFile">DOCUMENT (IMAGE OR PDF, MAX 8 MB)</label><input id="docFile" type="file" accept="image/*,application/pdf" /></div>
       <div class="radio-row"><label class="radio-choice"><input type="checkbox" id="docConsent" /> I confirm this document is mine and may be reviewed.</label></div>
       <p class="modal-note">Never upload someone else's document. Address proof is used for review only — your exact address is not published.</p>
       <div class="modal-actions"><button class="button-primary" type="submit">Submit for review</button></div>
     </form>`,
    () => {
      $<HTMLFormElement>("docForm").onsubmit = async (event) => {
        event.preventDefault();
        if (!$<HTMLInputElement>("docConsent").checked) return toast("Tick the confirmation first.");
        const file = $<HTMLInputElement>("docFile").files?.[0] ?? null;
        if (!file) return toast("Choose a document to upload.");
        if (file.size > 8 * 1024 * 1024) return toast("Documents must be 8 MB or smaller.");
        const { data: session } = await supabase.auth.getUser();
        if (!session.user) return toast("Sign in again to continue.");
        const extension = file.name.split(".").pop()?.toLowerCase() ?? "jpg";
        const path = `${session.user.id}/${kind}-${crypto.randomUUID()}.${extension}`;
        const upload = await uploadMedia("verification", path, file, { contentType: file.type });
        if (upload.error || !upload.url) return toast(`Upload failed: ${upload.error?.message ?? "try again"}`);
        const reference = `${$<HTMLSelectElement>("docType").value}${$<HTMLInputElement>("docReference").value.trim() ? ` · ${$<HTMLInputElement>("docReference").value.trim()}` : ""}`;
        const { error } = await db.from("verification_requests").insert({
          kind,
          reference,
          document_path: upload.url,
          business_id: kind === "business" ? state.business?.id ?? null : null,
          status: "pending",
        });
        if (error) {
          await removeMedia("verification", [upload.url]);
          return toast(error.message);
        }
        $("modalBackdrop").classList.add("hidden");
        toast("Submitted. A moderator will review it.");
        await loadVerification();
      };
    },
  );
}

export async function startBusinessVerification() {
  if (!state.business) {
    await loadVerification();
    if (!state.business) return toast("Create My Business first, then apply for verification.");
  }
  const latest = state.requests.find((request) => request.kind === "business" && request.status === "pending");
  if (latest) {
    openModal(
      `<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">BUSINESS VERIFICATION</p><h2>In review</h2>
       <p>Your business documents were submitted ${timeAgo(latest.created_at)} and a moderator will review them.</p>
       <p class="tiny-note">Submitting ${esc(latest.reference || "documents")}. Documents stay private.</p>`,
    );
    return;
  }
  openDocumentVerification("business");
}

/** Called after the profile section renders so the badge reflects the flags. */
export async function refreshVerificationCard() {
  await loadVerification();
  const profile = state.profile;
  const card = $("verificationSummary");
  if (card) {
    if (!profile) card.textContent = "Sign in to verify your account.";
    else {
      const done = [profile.phone_verified, profile.address_verified, profile.identity_verified].filter(Boolean).length;
      card.textContent = `${done} of 3 personal checks complete${state.business ? ` · business: ${state.business.verification_status}` : ""}`;
    }
  }
}
