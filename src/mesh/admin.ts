import { supabase } from "@/integrations/supabase/client";
import { db } from "@/integrations/supabase/db";
import { $, esc, openModal, toast, timeAgo, confirmAction } from "@/mesh/ui";
import { mediaUrls } from "@/mesh/storage";

type PostReport = { id: string; post_id: string; reason: string; created_at: string; reporter_id: string; posts: { body: string; hidden: boolean; category: string; author_id: string } | null };
type MessageReport = { id: string; message_id: string; reason: string; created_at: string; reporter_id: string; messages: { body: string; conversation_id: string; sender_id: string } | null };
type VerificationRow = {
  id: string;
  kind: string;
  status: string;
  reference: string;
  document_path: string | null;
  created_at: string;
  user_id: string;
  business_id: string | null;
  profiles: { display_name: string; username: string } | null;
};
type PendingBusiness = { id: string; name: string; category: string; address_label: string; owner_id: string; verification_status: string; created_at: string };
type AuditRow = { id: string; action: string; entity: string; entity_id: string | null; detail: Record<string, unknown>; created_at: string; actor_id: string };
type FlagRow = { id: string; action: string; entity: string; entity_id: string | null; detail: { reason?: string }; created_at: string; actor_id: string };

type Tab = "reports" | "verification" | "businesses" | "audit";

const state = {
  tab: "reports" as Tab,
  reports: [] as PostReport[],
  messageReports: [] as MessageReport[],
  flags: [] as FlagRow[],
  verifications: [] as VerificationRow[],
  businesses: [] as PendingBusiness[],
  audit: [] as AuditRow[],
  loading: false,
};

const TABS: { id: Tab; label: string }[] = [
  { id: "reports", label: "Reports" },
  { id: "verification", label: "Verification" },
  { id: "businesses", label: "Businesses" },
  { id: "audit", label: "Audit log" },
];

export async function openAdmin() {
  const { data: mod } = await db.rpc("is_mod");
  if (!mod) return toast("Moderator access is required.");
  $("adminScreen")?.classList.remove("hidden");
  await loadAdmin();
}

export function closeAdmin() {
  $("adminScreen")?.classList.add("hidden");
}

async function loadAdmin() {
  state.loading = true;
  renderAdmin();
  const [reports, messageReports, flags, verifications, businesses, audit] = await Promise.all([
    db.from("reports").select("id,post_id,reason,created_at,reporter_id,posts(body,hidden,category,author_id)").order("created_at", { ascending: false }).limit(80),
    db.from("message_reports").select("id,message_id,reason,created_at,reporter_id,messages(body,conversation_id,sender_id)").order("created_at", { ascending: false }).limit(50),
    db.from("moderation_actions").select("id,action,entity,entity_id,detail,created_at,actor_id").eq("action", "report.filed").order("created_at", { ascending: false }).limit(60),
    db
      .from("verification_requests")
      .select("id,kind,status,reference,document_path,created_at,user_id,business_id,profiles(display_name,username)")
      .eq("status", "pending")
      .order("created_at"),
    db.from("businesses").select("id,name,category,address_label,owner_id,verification_status,created_at").neq("verification_status", "verified").order("created_at"),
    db.from("moderation_actions").select("id,action,entity,entity_id,detail,created_at,actor_id").order("created_at", { ascending: false }).limit(60),
  ]);
  state.reports = (reports.data ?? []) as unknown as PostReport[];
  state.messageReports = (messageReports.data ?? []) as unknown as MessageReport[];
  state.flags = (flags.data ?? []) as unknown as FlagRow[];
  state.verifications = (verifications.data ?? []) as unknown as VerificationRow[];
  state.businesses = (businesses.data ?? []) as unknown as PendingBusiness[];
  state.audit = (audit.data ?? []) as unknown as AuditRow[];
  state.loading = false;
  renderAdmin();
}

function renderAdmin() {
  $("adminTabs").innerHTML = TABS.map(
    (tab) => `<button type="button" class="workspace-tab ${state.tab === tab.id ? "selected" : ""}" data-admin-tab="${tab.id}">${tab.label}</button>`,
  ).join("");
  $("adminTabs").querySelectorAll<HTMLElement>("[data-admin-tab]").forEach((button) => {
    button.onclick = () => {
      state.tab = button.dataset["adminTab"] as Tab;
      renderAdmin();
    };
  });
  const body = $("adminBody");
  const renderers: Record<Tab, () => string> = {
    reports: renderReports,
    verification: renderVerification,
    businesses: renderBusinesses,
    audit: renderAudit,
  };
  body.innerHTML = state.loading ? '<p class="tiny-note">Loading the moderation queue…</p>' : renderers[state.tab]();
  wireAdmin();
}

function renderReports() {
  const total = state.reports.length + state.messageReports.length + state.flags.length;
  if (!total) return `<div class="biz-empty"><strong>Nothing reported</strong><p>Reported posts, messages and content appear here for review.</p></div>`;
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
  return state.verifications
    .map(
      (row) => `<div class="settings-card">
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
    </div>`,
    )
    .join("");
}

function renderBusinesses() {
  if (!state.businesses.length) return `<div class="biz-empty"><strong>No businesses waiting</strong><p>Businesses applying for map listings appear here.</p></div>`;
  return state.businesses
    .map(
      (business) => `<div class="settings-card">
      <div class="biz-row"><div class="biz-row-main"><strong>${esc(business.name)}</strong><small>${esc(business.category)} · ${esc(business.address_label || "No area given")} · ${timeAgo(business.created_at)}</small></div><span class="biz-badge ${business.verification_status === "pending" ? "warn" : ""}">${esc(business.verification_status)}</span></div>
      <div class="biz-toolbar">
        <button type="button" class="button-secondary" data-admin-action="reject-business" data-id="${business.id}">Reject</button>
        <button type="button" class="button-primary" data-admin-action="verify-business" data-id="${business.id}">Mark verified</button>
      </div>
      <p class="tiny-note">Verifying a business confirms the documents were reviewed. It does not guarantee the products sold there.</p>
    </div>`,
    )
    .join("");
}

function renderAudit() {
  if (!state.audit.length) return `<div class="biz-empty"><strong>No moderation activity yet</strong><p>Every moderation action is written here.</p></div>`;
  return `<div class="settings-card"><div class="settings-title">Recent actions</div>
    ${state.audit.map((row) => `<div class="biz-row"><div class="biz-row-main"><strong>${esc(row.action)} · ${esc(row.entity)}</strong><small>${timeAgo(row.created_at)} · ${esc(String(row.detail?.["note"] ?? row.detail?.["reason"] ?? ""))}</small></div></div>`).join("")}
  </div>`;
}

async function logAction(action: string, entity: string, entityId: string | null, detail: Record<string, unknown> = {}) {
  await db.from("moderation_actions").insert({ action, entity, entity_id: entityId, detail });
}

function wireAdmin() {
  const body = $("adminBody");
  body.querySelectorAll<HTMLElement>("[data-admin-action]").forEach((button) => {
    button.onclick = async () => {
      const action = button.dataset["adminAction"]!;
      const id = button.dataset["id"] ?? "";
      if (action === "hide-post") {
        if (!(await confirmAction("Hide post", "This hides the post from the community feed for review.", "Hide"))) return;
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
        if (!(await confirmAction("Remove message", "The message is deleted for everyone. Only this reported message is opened.", "Remove"))) return;
        const { data, error } = await db.rpc("moderate_message", { _message: id });
        if (error) return toast(error.message);
        void data;
        await logAction("message.removed", "message", id, { conversation: button.dataset["conversation"] ?? "" });
        toast("Message removed.");
      } else if (action === "dismiss-flag") {
        const { error } = await db.from("moderation_actions").delete().eq("id", id);
        if (error) return toast(error.message);
        toast("Report dismissed.");
      } else if (action === "approve-verification" || action === "reject-verification") {
        const approve = action === "approve-verification";
        const note = approve ? "Documents reviewed" : "Document did not match the request";
        const { error } = await db.rpc("review_verification", { _request: id, _approve: approve, _note: note });
        if (error) return toast(error.message);
        toast(approve ? "Verification approved." : "Verification rejected.");
      } else if (action === "verify-business") {
        const { error } = await db.from("businesses").update({ verification_status: "verified", verified_at: new Date().toISOString() }).eq("id", id);
        if (error) return toast(error.message);
        await logAction("business.verified", "business", id);
        toast("Business verified.");
      } else if (action === "reject-business") {
        const { error } = await db.from("businesses").update({ verification_status: "rejected" }).eq("id", id);
        if (error) return toast(error.message);
        await logAction("business.rejected", "business", id);
        toast("Business rejected.");
      } else if (action === "view-document") {
        const path = button.dataset["path"]!;
        const urls = await mediaUrls("verification", [path], 120);
        const signedUrl = urls.get(path);
        if (!signedUrl) return toast("The document could not be opened.");
        openModal(
          `<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">PRIVATE DOCUMENT</p><h2>Verification document</h2>
           <p>This signed link expires in two minutes. Opening it is recorded in the audit log.</p>
           <img class="admin-evidence" src="${esc(signedUrl)}" alt="Verification document" />
           <div class="modal-actions"><a class="button-secondary" href="${esc(signedUrl)}" target="_blank" rel="noreferrer">Open full size</a></div>`,
        );
        await logAction("verification.document_viewed", "verification_request", id, { path });
      }
      await loadAdmin();
    };
  });
}
