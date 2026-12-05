/**
 * MY STREET — Super Admin Control Centre.
 *
 * This module only renders what the database allows. Every button calls a
 * SECURITY DEFINER function that re-checks the administrator's role, so hiding
 * a control or editing the page in the browser changes nothing.
 *
 * It is mounted by src/routes/admin.tsx at /admin. It is never linked from the
 * public navigation; the profile card and the desktop drawer open it only for
 * accounts that hold an administrative role.
 */
import { supabase } from "@/integrations/supabase/client";
import { db } from "@/integrations/supabase/db";
import { closeModal, esc, openModal, timeAgo, toast } from "@/mesh/ui";
import { mediaUrls } from "@/mesh/storage";
import {
  adminDeposits,
  adminWithdrawals,
  markWithdrawalPaid,
  paymentOverview,
  reviewDeposit,
  reviewWithdrawal,
  type AdminDeposit,
  type AdminWithdrawal,
  type PaymentOverview,
} from "@/lib/payments";

type AdminRole = {
  id: string;
  role: string;
  community_id: string | null;
  community_name: string | null;
  permissions: string[];
};
type AdminMe = {
  user_id: string;
  display_name: string;
  is_owner: boolean;
  roles: AdminRole[];
  permissions: string[];
  scopes: string[];
  all_streets: boolean;
};
type Row = Record<string, unknown>;
type Section =
  | "overview"
  | "users"
  | "content"
  | "streets"
  | "groups"
  | "verification"
  | "businesses"
  | "map"
  | "reports"
  | "announcements"
  | "settings"
  | "roles"
  | "payments"
  | "audit";

type PaymentTab =
  | "deposits_pending"
  | "withdrawals_pending"
  | "approved"
  | "rejected"
  | "completed";

const SECTIONS: { id: Section; label: string; permission: string }[] = [
  { id: "overview", label: "Overview", permission: "overview" },
  { id: "users", label: "Users", permission: "users" },
  { id: "content", label: "Posts & comments", permission: "content" },
  { id: "streets", label: "Streets", permission: "streets" },
  { id: "groups", label: "Groups", permission: "chat" },
  { id: "verification", label: "Verification", permission: "verification" },
  { id: "businesses", label: "Businesses", permission: "businesses" },
  { id: "map", label: "Map", permission: "map" },
  { id: "reports", label: "Reports", permission: "reports" },
  { id: "announcements", label: "Announcements", permission: "publish" },
  { id: "settings", label: "Settings", permission: "settings" },
  { id: "roles", label: "Administrators", permission: "roles" },
  { id: "payments", label: "Payments", permission: "payments" },
  { id: "audit", label: "Audit trail", permission: "audit" },
];

const state = {
  root: null as HTMLElement | null,
  me: null as AdminMe | null,
  section: "overview" as Section,
  q: "",
  status: "all",
  offset: 0,
  limit: 25,
  rows: [] as Row[],
  total: 0,
  overview: null as Row | null,
  detail: null as Row | null,
  contentTab: "posts" as "posts" | "comments" | "issues",
  verifyKind: "resident",
  reportSource: "all",
  streets: [] as Row[],
  paymentTab: "deposits_pending" as PaymentTab,
  payments: null as {
    overview: PaymentOverview | null;
    deposits: AdminDeposit[];
    withdrawals: AdminWithdrawal[];
  } | null,
  receipts: new Map<string, string>(),
  loading: false,
  mounted: false,
};

const str = (value: unknown, fallback = "") => (typeof value === "string" ? value : fallback);
const num = (value: unknown, fallback = 0) =>
  typeof value === "number" ? value : Number.isFinite(Number(value)) ? Number(value) : fallback;
const bool = (value: unknown) => value === true;
const can = (permission: string) => (state.me?.permissions ?? []).includes(permission);

/** Payments move real money, so the section is reserved for the platform owner. */
const canSee = (section: { id: Section; permission: string }) =>
  section.id === "payments" ? state.me?.is_owner === true : can(section.permission);

async function rpc<T = unknown>(name: string, args: Record<string, unknown> = {}): Promise<T | null> {
  const { data, error } = await db.rpc(name, args);
  if (error) {
    toast(error.message);
    return null;
  }
  return (data ?? null) as T | null;
}

type Field = {
  name: string;
  label: string;
  type?: "text" | "textarea" | "number" | "date" | "select";
  value?: string;
  placeholder?: string;
  options?: { value: string; label: string }[];
  required?: boolean;
};

function ask(title: string, note: string, fields: Field[], submit = "Save"): Promise<Record<string, string> | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: Record<string, string> | null) => {
      if (settled) return;
      settled = true;
      closeModal();
      resolve(value);
    };
    openModal(
      `<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">ADMIN ACTION</p><h2>${esc(title)}</h2>
       <p>${esc(note)}</p>
       <form id="adminPromptForm">
         ${fields
           .map((field) => {
             const common = `id="f_${field.name}" name="${field.name}" ${field.required ? "required" : ""}`;
             if (field.type === "textarea") {
               return `<div class="modal-field"><label for="f_${field.name}">${esc(field.label)}</label><textarea ${common} maxlength="2000" placeholder="${esc(field.placeholder ?? "")}">${esc(field.value ?? "")}</textarea></div>`;
             }
             if (field.type === "select") {
               return `<div class="modal-field"><label for="f_${field.name}">${esc(field.label)}</label><select ${common}>${(field.options ?? [])
                 .map((option) => `<option value="${esc(option.value)}" ${option.value === field.value ? "selected" : ""}>${esc(option.label)}</option>`)
                 .join("")}</select></div>`;
             }
             return `<div class="modal-field"><label for="f_${field.name}">${esc(field.label)}</label><input ${common} type="${field.type ?? "text"}" value="${esc(field.value ?? "")}" placeholder="${esc(field.placeholder ?? "")}" /></div>`;
           })
           .join("")}
         <div class="modal-actions"><button class="button-secondary" type="button" id="adminPromptCancel">Cancel</button><button class="button-primary" type="submit">${esc(submit)}</button></div>
       </form>`,
      () => {
        const form = document.getElementById("adminPromptForm") as HTMLFormElement | null;
        const close = document.querySelector("#modalCard .modal-close");
        close?.addEventListener("click", () => finish(null));
        /* The shell closes the card on a backdrop click; settle the promise too so callers never hang. */
        const backdrop = document.getElementById("modalBackdrop");
        backdrop?.addEventListener("click", (event) => {
          if (event.target === backdrop) finish(null);
        });
        document.getElementById("adminPromptCancel")?.addEventListener("click", () => finish(null));
        if (!form) return finish(null);
        form.onsubmit = (event) => {
          event.preventDefault();
          const values: Record<string, string> = {};
          new FormData(form).forEach((value, key) => {
            values[key] = String(value);
          });
          finish(values);
        };
      },
    );
  });
}

const streetOptions = () =>
  state.streets
    .filter((row) => !row["archived_at"])
    .map((row) => ({ value: str(row["id"]), label: `${str(row["name"])}${str(row["area"]) ? ` · ${str(row["area"])}` : ""}` }));

async function loadStreets() {
  if (!can("streets")) return;
  const rows = await rpc<Row[]>("admin_streets", { _q: "" });
  if (rows) state.streets = rows;
}

/* ------------------------------------------------------------------ */
/* Shell                                                              */
/* ------------------------------------------------------------------ */

export async function mountAdminCentre(root: HTMLElement): Promise<void> {
  state.root = root;
  if (state.mounted) return;
  state.mounted = true;
  root.innerHTML = `<div class="admin-loading"><p class="eyebrow">MY STREET</p><h1>Control centre</h1><p>Checking your administrative access…</p></div>`;

  const { data: session } = await supabase.auth.getSession();
  if (!session.session) {
    root.innerHTML = gate(
      "Sign in first",
      "The control centre uses your My Street session. Sign in on the app, then open /admin again.",
    );
    return;
  }

  const me = await rpc<AdminMe>("admin_me");
  if (!me || !me.roles?.length) {
    root.innerHTML = gate("No administrative access", "This account does not hold an administrative role on My Street.");
    return;
  }
  state.me = me;
  const first = SECTIONS.find((section) => canSee(section));
  state.section = first?.id ?? "overview";
  root.innerHTML = shell();
  bindShell();
  await loadStreets();
  await load();
}

function gate(title: string, body: string) {
  return `<div class="admin-gate"><div class="admin-gate-card"><p class="eyebrow">MY STREET · CONTROL CENTRE</p>
    <h1>${esc(title)}</h1><p>${esc(body)}</p>
    <div class="biz-toolbar"><a class="button-primary" href="/">Back to My Street</a></div>
    <p class="tiny-note">Administrative access is checked by the database on every request, not by this page.</p>
  </div></div>`;
}

function shell() {
  const nav = SECTIONS.filter((section) => canSee(section))
    .map(
      (section) =>
        `<button type="button" class="admin-nav-item" data-section="${section.id}"><span>${esc(section.label)}</span></button>`,
    )
    .join("");
  const roles = (state.me?.roles ?? []).map((role) => role.role.replace(/_/g, " ")).join(" · ");
  return `<div class="admin-app">
    <aside class="admin-rail">
      <div class="admin-brand"><div class="brand-mark"><span></span><span></span><span></span></div><div><div class="brand-name">MY STREET</div><div class="brand-tagline">Control centre</div></div></div>
      <nav class="admin-nav" aria-label="Administration">${nav}</nav>
      <div class="admin-rail-footer">
        <span class="drawer-label">SIGNED IN AS</span>
        <strong>${esc(state.me?.display_name || "Administrator")}</strong>
        <small>${esc(roles || "administrator")}${state.me?.all_streets ? "" : " · assigned streets only"}</small>
        <a href="/">← Back to My Street</a>
      </div>
    </aside>
    <main class="admin-main">
      <header class="admin-top">
        <div><p class="eyebrow">ADMINISTRATION</p><h1 id="adminTitle">Overview</h1><p id="adminSubtitle" class="tiny-note"></p></div>
        <div class="admin-top-actions"><button type="button" class="button-secondary" data-act="refresh">Refresh</button></div>
      </header>
      <div class="admin-content" id="adminContent"></div>
    </main>
  </div>`;
}

function bindShell() {
  state.root?.querySelectorAll<HTMLElement>("[data-section]").forEach((button) => {
    button.onclick = () => {
      const section = button.dataset["section"] as Section;
      if (!section || section === state.section) return;
      state.section = section;
      state.q = "";
      state.status = "all";
      state.offset = 0;
      state.detail = null;
      void load();
    };
  });
  state.root?.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLElement>("[data-act]");
    if (!button || !state.root?.contains(button)) return;
    void handleAction(button);
  });
}

/* ------------------------------------------------------------------ */
/* Loading                                                            */
/* ------------------------------------------------------------------ */

async function load() {
  if (!state.root) return;
  state.loading = true;
  state.detail = null;
  renderNav();
  render();
  const args = { _limit: state.limit, _offset: state.offset };
  let data: unknown = null;

  if (state.section === "overview") {
    data = await rpc<Row>("admin_overview");
    state.overview = data as Row | null;
    state.rows = [];
  } else if (state.section === "users") {
    data = await rpc<Row[]>("admin_users", { _q: state.q, _status: state.status, ...args });
  } else if (state.section === "content" && state.contentTab === "posts") {
    data = await rpc<Row[]>("admin_posts", {
      _q: state.q,
      _community: null,
      _author: null,
      _reported: state.status === "reported",
      _from: null,
      _to: null,
      ...args,
    });
  } else if (state.section === "content" && state.contentTab === "comments") {
    data = await rpc<Row[]>("admin_comments", { _q: state.q, _post: null, ...args });
  } else if (state.section === "content") {
    data = await rpc<Row[]>("admin_issues", { _status: state.status === "reported" ? "all" : state.status, ...args });
  } else if (state.section === "streets") {
    data = await rpc<Row[]>("admin_streets", { _q: state.q });
  } else if (state.section === "groups") {
    data = await rpc<Row[]>("admin_conversations", { _q: state.q, _community: null, ...args });
  } else if (state.section === "verification") {
    data = await rpc<Row[]>("admin_verification_queue", { _kind: state.verifyKind, _status: state.status, ...args });
  } else if (state.section === "businesses") {
    data = await rpc<Row[]>("admin_businesses", { _q: state.q, _status: state.status, ...args });
  } else if (state.section === "map") {
    const [places, streets] = await Promise.all([
      rpc<Row[]>("admin_map_places", { _q: state.q, ...args }),
      rpc<Row[]>("admin_streets", { _q: "" }),
    ]);
    if (streets) state.streets = streets;
    data = places;
  } else if (state.section === "reports") {
    data = await rpc<Row[]>("admin_reports", { _source: state.reportSource, _status: state.status, ...args });
  } else if (state.section === "announcements") {
    data = await rpc<Row[]>("admin_announcements");
  } else if (state.section === "settings") {
    data = await rpc<Row[]>("admin_settings");
  } else if (state.section === "roles") {
    data = await rpc<Row[]>("admin_roles_all");
  } else if (state.section === "payments") {
    const tab = state.paymentTab;
    const depositStatus =
      tab === "deposits_pending" ? "pending" : tab === "approved" ? "approved" : tab === "rejected" ? "rejected" : null;
    const withdrawalStatus =
      tab === "withdrawals_pending"
        ? "requested"
        : tab === "approved"
          ? "approved"
          : tab === "rejected"
            ? "rejected"
            : tab === "completed"
              ? "paid"
              : null;
    const [overview, deposits, withdrawals] = await Promise.all([
      paymentOverview(),
      depositStatus ? adminDeposits(depositStatus) : Promise.resolve({ rows: [], total: 0 }),
      withdrawalStatus ? adminWithdrawals(withdrawalStatus) : Promise.resolve({ rows: [], total: 0 }),
    ]);
    state.payments = { overview, deposits: deposits.rows, withdrawals: withdrawals.rows };
    const paths = deposits.rows.map((row) => row.receipt_path).filter(Boolean);
    state.receipts = paths.length ? await mediaUrls("payment-receipts", paths, 900) : new Map<string, string>();
    state.rows = [];
    state.total = 0;
  } else if (state.section === "audit") {
    data = await rpc<Row[]>("admin_audit_log", { _q: state.q, ...args });
  }

  if (Array.isArray(data)) {
    state.rows = data as Row[];
    state.total = num(state.rows[0]?.["total_count"], state.rows.length);
  } else if (data && typeof data === "object") {
    state.rows = [];
    state.total = 0;
  }
  state.loading = false;
  render();
}

function renderNav() {
  state.root?.querySelectorAll<HTMLElement>("[data-section]").forEach((button) => {
    button.classList.toggle("active", button.dataset["section"] === state.section);
  });
  const title = SECTIONS.find((section) => section.id === state.section)?.label ?? "Overview";
  const heading = document.getElementById("adminTitle");
  if (heading) heading.textContent = title;
  const subtitle = document.getElementById("adminSubtitle");
  if (subtitle) {
    subtitle.textContent =
      state.me && !state.me.all_streets
        ? "You administer assigned streets only. Platform-wide actions are unavailable."
        : "Platform-wide administration. Every action is written to the audit trail.";
  }
}

function render() {
  const content = document.getElementById("adminContent");
  if (!content) return;
  if (state.loading) {
    content.innerHTML = `<div class="admin-empty"><strong>Loading…</strong><p>Reading from the live database.</p></div>`;
    return;
  }
  content.innerHTML = state.detail ? renderDetail() : renderSection();
  bindTools();
}

/* ------------------------------------------------------------------ */
/* Rendering helpers                                                  */
/* ------------------------------------------------------------------ */

function searchBar(placeholder: string, filters?: { key: string; value: string; label: string }[]) {
  return `<div class="admin-tools">
    <div class="admin-search"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m16 16 4 4"/></svg><input type="search" data-admin-search placeholder="${esc(placeholder)}" value="${esc(state.q)}" autocomplete="off" /></div>
    ${
      filters?.length
        ? `<div class="admin-filters">${filters
            .map(
              (filter) =>
                `<button type="button" class="desk-chip ${state.status === filter.value ? "selected" : ""}" data-admin-status="${esc(filter.value)}">${esc(filter.label)}</button>`,
            )
            .join("")}</div>`
        : ""
    }
  </div>`;
}

function pager() {
  if (state.total <= state.limit) return "";
  const from = state.offset + 1;
  const to = Math.min(state.offset + state.limit, state.total);
  return `<div class="admin-pager"><button type="button" class="button-secondary" data-act="prev" ${state.offset === 0 ? "disabled" : ""}>Previous</button>
    <span>${from}–${to} of ${state.total}</span>
    <button type="button" class="button-secondary" data-act="next" ${to >= state.total ? "disabled" : ""}>Next</button></div>`;
}

function badge(label: string, tone = "") {
  return `<span class="biz-badge ${tone}">${esc(label)}</span>`;
}

function rowShell(main: string, side: string, actions = "") {
  return `<div class="admin-row"><div class="admin-row-main">${main}</div><div class="admin-row-side">${side}</div>${actions ? `<div class="admin-row-actions">${actions}</div>` : ""}</div>`;
}

function empty(title: string, body: string) {
  return `<div class="admin-empty"><strong>${esc(title)}</strong><p>${esc(body)}</p></div>`;
}

function bindTools() {
  state.root?.querySelectorAll<HTMLInputElement>("[data-admin-search]").forEach((input) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    input.oninput = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        state.q = input.value;
        state.offset = 0;
        void load();
      }, 320);
    };
  });
  state.root?.querySelectorAll<HTMLElement>("[data-admin-status]").forEach((button) => {
    button.onclick = () => {
      state.status = button.dataset["adminStatus"] ?? "all";
      state.offset = 0;
      void load();
    };
  });
  state.root?.querySelectorAll<HTMLElement>("[data-content-tab]").forEach((button) => {
    button.onclick = () => {
      state.contentTab = (button.dataset["contentTab"] as typeof state.contentTab) ?? "posts";
      state.q = "";
      state.status = "all";
      state.offset = 0;
      void load();
    };
  });
  state.root?.querySelectorAll<HTMLElement>("[data-verify-kind]").forEach((button) => {
    button.onclick = () => {
      state.verifyKind = button.dataset["verifyKind"] ?? "resident";
      state.offset = 0;
      void load();
    };
  });
  state.root?.querySelectorAll<HTMLElement>("[data-report-source]").forEach((button) => {
    button.onclick = () => {
      state.reportSource = button.dataset["reportSource"] ?? "all";
      state.offset = 0;
      void load();
    };
  });
  state.root?.querySelectorAll<HTMLElement>("[data-payment-tab]").forEach((button) => {
    button.onclick = () => {
      state.paymentTab = (button.dataset["paymentTab"] as PaymentTab) ?? "deposits_pending";
      void load();
    };
  });
}

/* ------------------------------------------------------------------ */
/* Sections                                                           */
/* ------------------------------------------------------------------ */

function renderSection(): string {
  switch (state.section) {
    case "overview":
      return renderOverview();
    case "users":
      return renderUsers();
    case "content":
      return renderContent();
    case "streets":
      return renderStreets();
    case "groups":
      return renderGroups();
    case "verification":
      return renderVerification();
    case "businesses":
      return renderBusinesses();
    case "map":
      return renderMap();
    case "reports":
      return renderReports();
    case "announcements":
      return renderAnnouncements();
    case "settings":
      return renderSettings();
    case "roles":
      return renderRoles();
    case "payments":
      return renderPayments();
    case "audit":
      return renderAudit();
    default:
      return empty("Nothing here", "Choose a section.");
  }
}

/* ---------------- payments ---------------- */

const PAYMENT_TABS: { id: PaymentTab; label: string }[] = [
  { id: "deposits_pending", label: "Pending deposits" },
  { id: "withdrawals_pending", label: "Pending withdrawals" },
  { id: "approved", label: "Approved payments" },
  { id: "rejected", label: "Rejected payments" },
  { id: "completed", label: "Completed withdrawals" },
];

const coinText = (value: number) => `${value.toLocaleString(undefined, { maximumFractionDigits: 2 })} coins`;
const nairaText = (value: number) => `₦${value.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;

function renderPaymentDeposit(row: AdminDeposit): string {
  const receipt = state.receipts.get(row.receipt_path);
  const actions: string[] = [];
  if (row.status === "pending") {
    actions.push('<button type="button" class="button-primary" data-act="deposit-approve" data-id="' + esc(row.id) + '">Approve</button>');
    actions.push('<button type="button" class="button-secondary" data-act="deposit-reject" data-id="' + esc(row.id) + '">Reject</button>');
  }
  return rowShell(
    `<strong>${esc(row.display_name || row.username || "Neighbour")}</strong>
     <small>@${esc(row.username ?? "unknown")} · ${esc(row.user_id)} · ${esc(timeAgo(row.created_at))}</small>
     <small>Transferred ${esc(nairaText(row.amount))} · requested ${esc(coinText(row.coins))}${row.narration ? ` · narration “${esc(row.narration)}”` : ""}</small>
     ${row.review_note ? `<small>Note: ${esc(row.review_note)}</small>` : ""}
     ${receipt ? `<a class="connect-button" href="${esc(receipt)}" target="_blank" rel="noopener noreferrer">View receipt</a>` : '<small>Receipt could not be signed.</small>'}`,
    `${badge(row.status, row.status === "approved" ? "ok" : row.status === "rejected" ? "bad" : "warn")}
     ${row.verified_resident ? badge("Verified resident", "ok") : badge("Unverified")}`,
    actions.join(""),
  );
}

function renderPaymentWithdrawal(row: AdminWithdrawal): string {
  const actions: string[] = [];
  if (row.status === "requested" || row.status === "under_review") {
    actions.push('<button type="button" class="button-primary" data-act="withdrawal-approve" data-id="' + esc(row.id) + '">Approve</button>');
    actions.push('<button type="button" class="button-secondary" data-act="withdrawal-reject" data-id="' + esc(row.id) + '">Reject</button>');
  }
  if (row.status === "approved" || row.status === "processing") {
    actions.push('<button type="button" class="button-primary" data-act="withdrawal-paid" data-id="' + esc(row.id) + '">Mark as paid</button>');
    actions.push('<button type="button" class="button-secondary" data-act="withdrawal-reject" data-id="' + esc(row.id) + '">Reject</button>');
  }
  return rowShell(
    `<strong>${esc(row.display_name || row.username || "Neighbour")}</strong>
     <small>@${esc(row.username ?? "unknown")} · ${esc(timeAgo(row.created_at))} · ${esc(row.verification)}</small>
     <small>${esc(row.bank_name)} · ${esc(row.account_number)} · ${esc(row.account_name)}${row.phone ? ` · ${esc(row.phone)}` : ""}</small>
     <small>${esc(coinText(row.amount))} requested · fee ${esc(coinText(row.fee))} · pays ${esc(nairaText(row.net))}${row.reference ? ` · ref ${esc(row.reference)}` : ""}</small>
     ${row.review_note ? `<small>Note: ${esc(row.review_note)}</small>` : ""}`,
    `${badge(row.status.replace(/_/g, " "), row.status === "paid" ? "ok" : row.status === "rejected" ? "bad" : "warn")}`,
    actions.join(""),
  );
}

function renderPayments(): string {
  const data = state.payments;
  if (!data) return empty("Payments unavailable", "The payment queues did not load. Refresh to try again.");
  const overview = data.overview;
  const kpis = overview
    ? [
        { label: "PENDING DEPOSITS", value: overview.pending_deposits, note: `${coinText(overview.pending_deposit_coins)} declared` },
        { label: "PENDING WITHDRAWALS", value: overview.pending_withdrawals, note: `${coinText(overview.pending_withdrawal_coins)} reserved` },
        { label: "APPROVED DEPOSITS", value: overview.approved_deposits, note: `${coinText(overview.approved_deposit_coins)} credited` },
        { label: "WITHDRAWALS PAID", value: overview.paid_withdrawals, note: `${coinText(overview.paid_withdrawal_coins)} sent` },
      ]
    : [];

  const tabs = PAYMENT_TABS.map(
    (tab) =>
      `<button type="button" class="desk-chip ${state.paymentTab === tab.id ? "selected" : ""}" data-payment-tab="${tab.id}">${esc(tab.label)}</button>`,
  ).join("");

  const deposits = data.deposits.length
    ? `<div class="settings-card"><div class="settings-title">Coin purchases</div><div class="admin-list">${data.deposits
        .map(renderPaymentDeposit)
        .join("")}</div></div>`
    : "";

  const withdrawals = data.withdrawals.length
    ? `<div class="settings-card"><div class="settings-title">Cash out requests</div><div class="admin-list">${data.withdrawals
        .map(renderPaymentWithdrawal)
        .join("")}</div></div>`
    : "";

  return `<div class="admin-kpis">${kpis
    .map(
      (kpi) =>
        `<div class="admin-kpi"><span>${esc(kpi.label)}</span><strong>${kpi.value.toLocaleString()}</strong><small>${esc(kpi.note)}</small></div>`,
    )
    .join("")}</div>
    <div class="admin-tools"><div class="admin-filters">${tabs}</div></div>
    <p class="tiny-note">Approving a withdrawal does not send money. Transfer it from your own bank app, then mark it paid with the bank reference. Approving a deposit credits coins immediately and permanently.</p>
    ${deposits}
    ${withdrawals}
    ${!data.deposits.length && !data.withdrawals.length ? empty("Nothing waiting here", "This queue is empty. Choose another tab to see settled payments.") : ""}`;
}

function renderOverview() {
  const overview = state.overview;
  if (!overview) return empty("Dashboard unavailable", "The overview did not load. Refresh to try again.");
  const kpis: { label: string; value: number; note: string }[] = [
    { label: "REGISTERED USERS", value: num(overview["users_total"]), note: "Accounts on the platform" },
    { label: "VERIFIED RESIDENTS", value: num(overview["verified_residents"]), note: "Address or residency confirmed" },
    { label: "PENDING VERIFICATIONS", value: num(overview["pending_verifications"]), note: "Waiting for a reviewer" },
    { label: "SUSPENDED OR BANNED", value: num(overview["suspended"]), note: "Live enforcement actions" },
    { label: "ACTIVE STREETS", value: num(overview["streets_total"]), note: `${num(overview["streets_requested"])} awaiting approval` },
    { label: "POSTS", value: num(overview["posts_total"]), note: `${num(overview["posts_reported"])} with open reports` },
    { label: "COMMENTS", value: num(overview["comments_total"]), note: "Across every street" },
    { label: "ACTIVE CONVERSATIONS", value: num(overview["active_conversations"]), note: "A message in the last 30 days" },
    { label: "BUSINESSES", value: num(overview["businesses_total"]), note: `${num(overview["businesses_pending"])} pending verification` },
    { label: "MAP CONTRIBUTIONS", value: num(overview["map_pending"]), note: "Street records awaiting review" },
    { label: "OPEN REPORTS", value: num(overview["open_reports"]), note: "Posts, messages and accounts" },
    { label: "OPEN COMMUNITY ISSUES", value: num(overview["open_issues"]), note: "Road, water, waste and power" },
  ];
  const activity = Array.isArray(overview["recent_activity"]) ? (overview["recent_activity"] as Row[]) : [];
  return `<div class="admin-kpis">${kpis
    .map(
      (kpi) =>
        `<div class="admin-kpi"><span>${esc(kpi.label)}</span><strong>${kpi.value.toLocaleString()}</strong><small>${esc(kpi.note)}</small></div>`,
    )
    .join("")}</div>
    <div class="settings-card"><div class="settings-title">Recent administrative activity</div>
      ${activity.length
        ? activity
            .map(
              (entry) =>
                `<div class="admin-row"><div class="admin-row-main"><strong>${esc(str(entry["action"]).replace(/\./g, " · "))}</strong><small>${esc(str(entry["actor"], "System"))} · ${esc(str(entry["entity"]))}${str(entry["reason"]) ? ` · ${esc(str(entry["reason"]).slice(0, 120))}` : ""}</small></div><div class="admin-row-side">${badge(timeAgo(str(entry["created_at"])))}</div></div>`,
            )
            .join("")
        : '<p class="tiny-note">No administrative actions recorded yet.</p>'}
    </div>
    <div class="settings-card"><div class="settings-title">Where to start</div>
      <p class="tiny-note">Queues update from the live database. Reports and verification show the evidence, never a fabricated status.</p>
      <div class="admin-quick">
        ${can("reports") ? '<button type="button" class="button-secondary" data-act="go" data-target="reports">Open reports</button>' : ""}
        ${can("verification") ? '<button type="button" class="button-secondary" data-act="go" data-target="verification">Verification queue</button>' : ""}
        ${can("users") ? '<button type="button" class="button-secondary" data-act="go" data-target="users">Find a member</button>' : ""}
      </div>
    </div>`;
}

/* ---------------- users ---------------- */

function renderUsers(): string {
  if (state.detail) return renderUserDetail(state.detail);
  const rows = state.rows;
  return `${searchBar("Search by username or display name", [
    { key: "status", value: "all", label: "All" },
    { key: "status", value: "verified", label: "Verified" },
    { key: "status", value: "unverified", label: "Unverified" },
    { key: "status", value: "suspended", label: "Suspended" },
    { key: "status", value: "banned", label: "Banned" },
    { key: "status", value: "restricted", label: "Restricted" },
  ])}
  ${rows.length ? `<div class="admin-list">${rows
    .map((row) => {
      const enforcement = str(row["enforcement"]);
      return rowShell(
        `<strong>${esc(str(row["display_name"], "Neighbour"))}</strong><small>${row["username"] ? `@${esc(str(row["username"]))} · ` : ""}${esc(str(row["community_name"], "No street"))} · joined ${esc(timeAgo(str(row["created_at"])))}</small>`,
        `${bool(row["address_verified"]) ? badge("Verified resident", "ok") : badge("Unverified")}
         ${enforcement ? badge(enforcement.replace(/_/g, " "), enforcement === "ban" ? "warn" : "") : ""}
         ${num(row["open_reports"]) > 0 ? badge(`${num(row["open_reports"])} report(s)`, "warn") : ""}`,
        `<button type="button" class="button-secondary" data-act="user-open" data-id="${esc(str(row["user_id"]))}">Open</button>`,
      );
    })
    .join("")}</div>${pager()}`
    : empty("No accounts found", "Try a different search or filter.")}`;
}

function renderUserDetail(detail: Row): string {
  const profile = (detail["profile"] ?? {}) as Row;
  const counts = (detail["counts"] ?? {}) as Row;
  const enforcements = (detail["enforcements"] as Row[] | undefined) ?? [];
  const notes = (detail["notes"] as Row[] | undefined) ?? [];
  const verification = (detail["verification"] as Row[] | undefined) ?? [];
  const roles = (detail["roles"] as Row[] | undefined) ?? [];
  const active = enforcements.filter((entry) => !entry["revoked_at"]);
  return `<button type="button" class="button-secondary" data-act="back">← Back to users</button>
    <div class="settings-card">
      <div class="biz-row"><div class="biz-row-main"><strong>${esc(str(profile["display_name"], "Neighbour"))}</strong><small>${profile["username"] ? `@${esc(str(profile["username"]))} · ` : ""}${esc(str(profile["community_name"], "No street"))} · joined ${esc(timeAgo(str(profile["created_at"])))}</small></div>
        ${bool(detail["is_owner"]) ? badge("Platform owner", "ok") : ""}</div>
      <div class="admin-detail-grid">
        <div><span>RESIDENT VERIFICATION</span><strong>${bool(profile["address_verified"]) ? "Confirmed" : "Not confirmed"}</strong></div>
        <div><span>IDENTITY</span><strong>${bool(profile["identity_verified"]) ? "Confirmed" : "Not confirmed"}</strong></div>
        <div><span>PHONE</span><strong>${bool(profile["phone_verified"]) ? "Confirmed" : "Not confirmed"}</strong></div>
        <div><span>POSTS / COMMENTS</span><strong>${num(counts["posts"])} / ${num(counts["comments"])}</strong></div>
        <div><span>MESSAGES SENT</span><strong>${num(counts["messages"])}</strong></div>
        <div><span>REPORTS AGAINST</span><strong>${num(counts["reports_against"])}</strong></div>
      </div>
      ${roles.length ? `<p class="tiny-note">Roles: ${roles.map((role) => esc(str(role["role"]).replace(/_/g, " "))).join(" · ")}</p>` : ""}
      <div class="admin-quick">
        <button type="button" class="button-secondary" data-act="user-edit" data-id="${esc(str(profile["id"]))}">Edit profile details</button>
        <button type="button" class="button-secondary" data-act="user-note" data-id="${esc(str(profile["id"]))}">Add private note</button>
        ${can("users") && !bool(detail["is_owner"]) ? `
          <button type="button" class="button-secondary" data-act="enforce" data-id="${esc(str(profile["id"]))}" data-mode="suspend">Suspend</button>
          <button type="button" class="button-secondary" data-act="enforce" data-id="${esc(str(profile["id"]))}" data-mode="restrict_posting">Restrict posting</button>
          <button type="button" class="button-secondary" data-act="enforce" data-id="${esc(str(profile["id"]))}" data-mode="restrict_messaging">Restrict messaging</button>
          <button type="button" class="button-secondary danger-action" data-act="enforce" data-id="${esc(str(profile["id"]))}" data-mode="ban">Ban</button>` : ""}
      </div>
    </div>
    ${active.length ? `<div class="settings-card"><div class="settings-title">Live restrictions</div>
      ${active
        .map(
          (entry) => `<div class="admin-row"><div class="admin-row-main"><strong>${esc(str(entry["action"]).replace(/_/g, " "))}</strong><small>${esc(str(entry["reason"]))} · ${esc(timeAgo(str(entry["created_at"])))}${entry["expires_at"] ? ` · until ${esc(new Date(str(entry["expires_at"])).toLocaleDateString())}` : " · permanent"}</small>
          ${entry["appeal_status"] === "open" ? `<p class="tiny-note">Appeal: ${esc(str(entry["appeal_text"]))}</p>` : ""}</div>
          <div class="admin-row-actions">
            ${entry["appeal_status"] === "open" ? `<button type="button" class="button-secondary" data-act="appeal-decide" data-id="${esc(str(entry["id"]))}" data-uphold="true">Uphold</button><button type="button" class="button-secondary" data-act="appeal-decide" data-id="${esc(str(entry["id"]))}" data-uphold="false">Overturn</button>` : ""}
            <button type="button" class="button-secondary" data-act="lift" data-id="${esc(str(entry["id"]))}">Lift</button>
          </div></div>`,
        )
        .join("")}</div>` : ""}
    ${verification.length ? `<div class="settings-card"><div class="settings-title">Verification history</div>
      ${verification
        .map(
          (entry) => `<div class="admin-row"><div class="admin-row-main"><strong>${esc(str(entry["kind"]))} · ${esc(str(entry["status"]).replace(/_/g, " "))}</strong><small>${esc(str(entry["method"]))} · ${esc(str(entry["reference"]))} · ${esc(timeAgo(str(entry["created_at"])))}</small></div>
          ${entry["document_path"] ? `<div class="admin-row-actions"><button type="button" class="button-secondary" data-act="document" data-id="${esc(str(entry["id"]))}">Open document</button></div>` : ""}</div>`,
        )
        .join("")}</div>` : ""}
    <div class="settings-card"><div class="settings-title">Private notes</div>
      ${notes.length
        ? notes
            .map(
              (note) => `<div class="admin-row"><div class="admin-row-main"><strong>${esc(str(note["author"]))}</strong><small>${esc(timeAgo(str(note["created_at"])))}</small><p class="tiny-note">${esc(str(note["body"]))}</p></div></div>`,
            )
            .join("")
        : '<p class="tiny-note">No notes yet. Notes are visible to administrators with user permission only.</p>'}
    </div>`;
}

/* ---------------- content ---------------- */

function renderContent(): string {
  const tabs = `<div class="admin-tabs">
    ${(["posts", "comments", "issues"] as const)
      .map(
        (tab) =>
          `<button type="button" class="workspace-tab ${state.contentTab === tab ? "selected" : ""}" data-content-tab="${tab}">${tab === "issues" ? "Community issues" : tab === "posts" ? "Posts" : "Comments"}</button>`,
      )
      .join("")}
  </div>`;
  if (state.contentTab === "posts") {
    return `${tabs}${searchBar("Search post text", [
      { key: "status", value: "all", label: "All posts" },
      { key: "status", value: "reported", label: "Reported only" },
    ])}
    ${state.rows.length
      ? `<div class="admin-list">${state.rows
          .map((row) =>
            rowShell(
              `<strong>${esc(str(row["author_name"]))} · ${esc(str(row["community_name"]))}</strong><small>${esc(str(row["category"]))} · ${esc(timeAgo(str(row["created_at"])))}${bool(row["hidden"]) ? " · hidden" : ""}${bool(row["comments_locked"]) ? " · comments locked" : ""}</small><p class="map-detail-text">${esc(str(row["body"]).slice(0, 320))}</p>`,
              `${num(row["report_count"]) > 0 ? badge(`${num(row["report_count"])} report(s)`, "warn") : ""}
               ${bool(row["hidden"]) ? badge("Hidden") : badge("Visible", "ok")}
               ${row["pinned_at"] ? badge("Pinned") : ""}`,
              `<button type="button" class="button-secondary" data-act="post" data-id="${esc(str(row["id"]))}" data-mode="${bool(row["hidden"]) ? "restore" : "hide"}">${bool(row["hidden"]) ? "Restore" : "Hide"}</button>
               <button type="button" class="button-secondary" data-act="post" data-id="${esc(str(row["id"]))}" data-mode="${bool(row["comments_locked"]) ? "unlock" : "lock"}">${bool(row["comments_locked"]) ? "Unlock comments" : "Lock comments"}</button>
               <button type="button" class="button-secondary" data-act="post" data-id="${esc(str(row["id"]))}" data-mode="${row["pinned_at"] ? "unpin" : "pin"}">${row["pinned_at"] ? "Unpin" : "Pin"}</button>
               <button type="button" class="button-secondary danger-action" data-act="post" data-id="${esc(str(row["id"]))}" data-mode="delete">Remove</button>`,
            ),
          )
          .join("")}</div>${pager()}`
      : empty("No posts found", "Try another search.")}`;
  }
  if (state.contentTab === "comments") {
    return `${tabs}${searchBar("Search comment text")}
    ${state.rows.length
      ? `<div class="admin-list">${state.rows
          .map((row) =>
            rowShell(
              `<strong>${esc(str(row["author_name"]))} on a post</strong><small>${esc(timeAgo(str(row["created_at"])))}${bool(row["hidden"]) ? " · hidden" : ""}</small><p class="map-detail-text">${esc(str(row["body"]).slice(0, 300))}</p>`,
              bool(row["hidden"]) ? badge("Hidden") : badge("Visible", "ok"),
              `<button type="button" class="button-secondary" data-act="comment" data-id="${esc(str(row["id"]))}" data-mode="${bool(row["hidden"]) ? "restore" : "hide"}">${bool(row["hidden"]) ? "Restore" : "Hide"}</button>
               <button type="button" class="button-secondary danger-action" data-act="comment" data-id="${esc(str(row["id"]))}" data-mode="delete">Remove</button>`,
            ),
          )
          .join("")}</div>${pager()}`
      : empty("No comments found", "Try another search.")}`;
  }
  return `${tabs}${searchBar("Community issues", [
    { key: "status", value: "all", label: "All" },
    { key: "status", value: "submitted", label: "Submitted" },
    { key: "status", value: "acknowledged", label: "Acknowledged" },
    { key: "status", value: "in_progress", label: "In progress" },
    { key: "status", value: "resolved", label: "Resolved" },
  ])}
  ${state.rows.length
    ? `<div class="admin-list">${state.rows
        .map((row) =>
          rowShell(
            `<strong>${esc(str(row["issue_type"]).replace(/_/g, " "))} · ${esc(str(row["issue_reference"]))}</strong><small>${esc(str(row["author_name"]))} · ${esc(str(row["community_name"]))} · ${esc(str(row["location_label"]))} · ${esc(timeAgo(str(row["created_at"])))}</small><p class="map-detail-text">${esc(str(row["body"]).slice(0, 300))}</p>`,
            badge(str(row["issue_status"]).replace(/_/g, " "), str(row["issue_status"]) === "resolved" ? "ok" : "warn"),
            `<button type="button" class="button-secondary" data-act="issue" data-id="${esc(str(row["id"]))}">Update status</button>`,
          ),
        )
        .join("")}</div>${pager()}`
    : empty("No issue reports", "Road, water, waste and power reports appear here.")}`;
}

/* ---------------- streets ---------------- */

function renderStreets(): string {
  const create = can("streets") && state.me?.all_streets
    ? `<div class="biz-toolbar"><button type="button" class="button-primary" data-act="street-create">Create a street</button></div>`
    : "";
  return `${searchBar("Search streets by name or area")}${create}
  ${state.rows.length
    ? `<div class="admin-list">${state.rows
        .map((row) =>
          rowShell(
            `<strong>${esc(str(row["name"]))}${row["archived_at"] ? " · archived" : ""}</strong><small>${esc(str(row["area"], "No area"))} · ${esc(str(row["kind"]))} · ${num(row["members"])} members · ${num(row["verified_residents"])} verified · ${num(row["posts"])} posts</small>${row["archived_at"] ? `<p class="tiny-note">Archived street. Its records were kept.</p>` : ""}`,
            `${str(row["status"]) === "requested" ? badge("Requested", "warn") : badge("Verified", "ok")}${row["archived_at"] ? badge("Archived") : ""}`,
            `<button type="button" class="button-secondary" data-act="street-edit" data-id="${esc(str(row["id"]))}">Edit</button>
             <button type="button" class="button-secondary" data-act="street-notice" data-id="${esc(str(row["id"]))}">Publish notice</button>
             <button type="button" class="button-secondary" data-act="street-admin" data-id="${esc(str(row["id"]))}">Assign admin</button>
             ${str(row["status"]) === "requested" && can("map") ? `<button type="button" class="button-secondary" data-act="street-request" data-id="${esc(str(row["id"]))}" data-approve="true">Approve request</button><button type="button" class="button-secondary danger-action" data-act="street-request" data-id="${esc(str(row["id"]))}" data-approve="false">Decline</button>` : ""}
             ${row["archived_at"] ? `<button type="button" class="button-secondary" data-act="street-restore" data-id="${esc(str(row["id"]))}">Restore</button>` : `<button type="button" class="button-secondary" data-act="street-merge" data-id="${esc(str(row["id"]))}">Merge duplicate</button><button type="button" class="button-secondary danger-action" data-act="street-archive" data-id="${esc(str(row["id"]))}">Archive</button>`}`,
          ),
        )
        .join("")}</div>`
    : empty("No streets found", "Street records appear here.")}`;
}

/* ---------------- groups ---------------- */

function renderGroups(): string {
  return `${searchBar("Search group names")}
  <div class="biz-toolbar"><button type="button" class="button-primary" data-act="group-create">Create an official group</button></div>
  ${state.rows.length
    ? `<div class="admin-list">${state.rows
        .map((row) =>
          rowShell(
            `<strong>${esc(str(row["title"]))}${bool(row["official"]) ? " · official" : ""}</strong><small>${esc(str(row["community_name"], "No street"))} · ${num(row["members"])} members · ${num(row["messages"])} messages${row["last_message_at"] ? ` · last ${esc(timeAgo(str(row["last_message_at"])))}` : ""}</small>${row["suspended_at"] ? `<p class="tiny-note">Suspended group. History is preserved; no new messages are accepted.</p>` : ""}`,
            `${row["suspended_at"] ? badge("Suspended", "warn") : badge("Active", "ok")}${num(row["reported"]) > 0 ? badge(`${num(row["reported"])} reported`, "warn") : ""}`,
            `<button type="button" class="button-secondary" data-act="group-open" data-id="${esc(str(row["id"]))}">Open</button>
             <button type="button" class="button-secondary" data-act="group-edit" data-id="${esc(str(row["id"]))}">Edit</button>
             <button type="button" class="button-secondary" data-act="group" data-id="${esc(str(row["id"]))}" data-mode="${row["suspended_at"] ? "restore" : "suspend"}">${row["suspended_at"] ? "Restore" : "Suspend"}</button>`,
          ),
        )
        .join("")}</div>${pager()}`
    : empty("No groups found", "Street groups appear here.")}`;
}

/* ---------------- verification ---------------- */

function renderVerification(): string {
  const kinds = [
    { value: "resident", label: "Residents" },
    { value: "street_change", label: "Street changes" },
    { value: "neighbour", label: "Neighbour recommendations" },
    { value: "business", label: "Businesses" },
    { value: "map_contributor", label: "Map contributors" },
    { value: "all", label: "All queues" },
  ];
  const statuses = [
    { value: "pending", label: "Waiting" },
    { value: "info_requested", label: "Info requested" },
    { value: "approved", label: "Approved" },
    { value: "rejected", label: "Rejected" },
    { value: "all", label: "All" },
  ];
  return `<div class="admin-tabs">${kinds
    .map(
      (kind) =>
        `<button type="button" class="workspace-tab ${state.verifyKind === kind.value ? "selected" : ""}" data-verify-kind="${kind.value}">${esc(kind.label)}</button>`,
    )
    .join("")}</div>
  <div class="admin-filters">${statuses
    .map(
      (status) =>
        `<button type="button" class="desk-chip ${state.status === status.value ? "selected" : ""}" data-admin-status="${status.value}">${esc(status.label)}</button>`,
    )
    .join("")}</div>
  ${state.rows.length
    ? `<div class="admin-list">${state.rows
        .map((row) => {
          const source = str(row["source"]);
          const id = str(row["id"]);
          const decision =
            source === "recommendation"
              ? `<button type="button" class="button-secondary" data-act="recommendation" data-id="${id}" data-accept="true">Accept evidence</button><button type="button" class="button-secondary" data-act="recommendation" data-id="${id}" data-accept="false">Reject</button>`
              : source === "street_change"
                ? `<button type="button" class="button-secondary" data-act="street-change" data-id="${id}" data-approve="true">Approve move</button><button type="button" class="button-secondary" data-act="street-change" data-id="${id}" data-approve="false">Reject</button>`
                : source === "map_contributor"
                  ? `<button type="button" class="button-secondary" data-act="contributor" data-id="${id}" data-mode="approve">Approve</button><button type="button" class="button-secondary" data-act="contributor" data-id="${id}" data-mode="suspend">Suspend</button>`
                  : `<button type="button" class="button-secondary" data-act="verification" data-id="${id}" data-mode="approve">Approve</button>
                     <button type="button" class="button-secondary" data-act="verification" data-id="${id}" data-mode="info">Request information</button>
                     <button type="button" class="button-secondary" data-act="verification" data-id="${id}" data-mode="reject">Reject</button>
                     <button type="button" class="button-secondary" data-act="verification" data-id="${id}" data-mode="reopen">Reopen</button>
                     <button type="button" class="button-secondary danger-action" data-act="verification" data-id="${id}" data-mode="revoke">Revoke</button>`;
          return rowShell(
            `<strong>${esc(str(row["user_name"]))} · ${esc(str(row["kind"]).replace(/_/g, " "))}</strong><small>${row["username"] ? `@${esc(str(row["username"]))} · ` : ""}${esc(str(row["method"]).replace(/_/g, " "))} · ${esc(timeAgo(str(row["created_at"])))}${row["business_name"] ? ` · ${esc(str(row["business_name"]))}` : ""}</small><p class="tiny-note">${esc(str(row["reference"], "No reference given"))}${str(row["review_note"]) ? ` · ${esc(str(row["review_note"]))}` : ""}</p>`,
            `${badge(str(row["status"]).replace(/_/g, " "), str(row["status"]) === "approved" ? "ok" : str(row["status"]) === "pending" ? "warn" : "")}${bool(row["has_document"]) ? badge("Document") : badge("No document")}`,
            `${bool(row["has_document"]) ? `<button type="button" class="button-secondary" data-act="document" data-id="${id}">Open document</button>` : ""}${decision}`,
          );
        })
        .join("")}</div>${pager()}`
    : empty("Nothing in this queue", "Applications and contributions appear here as residents submit them.")}`;
}

/* ---------------- businesses ---------------- */

function renderBusinesses(): string {
  return `${searchBar("Search businesses", [
    { key: "status", value: "all", label: "All" },
    { key: "status", value: "pending", label: "Pending" },
    { key: "status", value: "verified", label: "Verified" },
    { key: "status", value: "rejected", label: "Rejected" },
    { key: "status", value: "suspended", label: "Suspended" },
  ])}
  ${state.rows.length
    ? `<div class="admin-list">${state.rows
        .map((row) =>
          rowShell(
            `<strong>${esc(str(row["name"]))}</strong><small>${esc(str(row["category"]))} · ${esc(str(row["owner_name"]))} · ${esc(str(row["address_label"], "No area"))} · ${esc(timeAgo(str(row["created_at"])))}</small>${row["suspended_at"] ? '<p class="tiny-note">Suspended listing. The owner keeps their private records.</p>' : ""}`,
            `${badge(str(row["verification_status"]), str(row["verification_status"]) === "verified" ? "ok" : "warn")}${num(row["open_reports"]) > 0 ? badge(`${num(row["open_reports"])} report(s)`, "warn") : ""}`,
            `<button type="button" class="button-secondary" data-act="business" data-id="${esc(str(row["id"]))}" data-mode="verify">Verify</button>
             <button type="button" class="button-secondary" data-act="business" data-id="${esc(str(row["id"]))}" data-mode="reject">Reject</button>
             <button type="button" class="button-secondary" data-act="business" data-id="${esc(str(row["id"]))}" data-mode="${row["suspended_at"] ? "restore" : "suspend"}">${row["suspended_at"] ? "Restore" : "Suspend"}</button>`,
          ),
        )
        .join("")}</div>${pager()}`
    : empty("No businesses found", "Businesses appear here after their owner creates one.")}`;
}

/* ---------------- map ---------------- */

function renderMap(): string {
  const requests = state.streets.filter((street) => str(street["status"]) === "requested" && !street["archived_at"]);
  return `${searchBar("Search places and landmarks")}
  <div class="settings-card"><div class="settings-title">Missing street submissions</div>
    ${requests.length
      ? requests
          .map(
            (street) =>
              `<div class="admin-row"><div class="admin-row-main"><strong>${esc(str(street["name"]))}</strong><small>${esc(str(street["area"], "No area"))} · requested ${esc(timeAgo(str(street["created_at"])))}</small></div>
              <div class="admin-row-actions"><button type="button" class="button-secondary" data-act="street-request" data-id="${esc(str(street["id"]))}" data-approve="true">Add to map</button><button type="button" class="button-secondary danger-action" data-act="street-request" data-id="${esc(str(street["id"]))}" data-approve="false">Decline</button></div></div>`,
          )
          .join("")
      : '<p class="tiny-note">No street requests waiting.</p>'}
  </div>
  <div class="settings-card"><div class="settings-title">Places and landmarks</div>
    <p class="tiny-note">A resident's private home coordinates are never returned or published here.</p>
    ${state.rows.length
      ? state.rows
          .map((row) =>
            rowShell(
              `<strong>${esc(str(row["name"]))}</strong><small>${esc(str(row["category"]))} · ${esc(str(row["community_name"]))} · ${esc(str(row["location_label"]))} · ${esc(str(row["creator_name"]))}</small>`,
              `${row["archived_at"] ? badge("Archived") : badge(str(row["review_status"]), str(row["review_status"]) === "published" ? "ok" : "warn")}`,
              `<button type="button" class="button-secondary" data-act="place" data-id="${esc(str(row["id"]))}" data-mode="${row["archived_at"] ? "restore" : "archive"}">${row["archived_at"] ? "Restore" : "Archive"}</button>`,
            ),
          )
          .join("")
      : '<p class="tiny-note">No places contributed yet.</p>'}
    ${pager()}
  </div>`;
}

/* ---------------- reports ---------------- */

function renderReports(): string {
  const sources = [
    { value: "all", label: "All reports" },
    { value: "post", label: "Posts" },
    { value: "message", label: "Messages" },
    { value: "flag", label: "Accounts, groups, businesses" },
  ];
  return `<div class="admin-tabs">${sources
    .map(
      (source) =>
        `<button type="button" class="workspace-tab ${state.reportSource === source.value ? "selected" : ""}" data-report-source="${source.value}">${esc(source.label)}</button>`,
    )
    .join("")}</div>
  <div class="admin-filters">
    ${["open", "dismissed", "actioned", "all"]
      .map(
        (status) =>
          `<button type="button" class="desk-chip ${state.status === status ? "selected" : ""}" data-admin-status="${status}">${esc(status)}</button>`,
      )
      .join("")}
  </div>
  ${state.rows.length
    ? `<div class="admin-list">${state.rows
        .map((row) =>
          rowShell(
            `<strong>Reported ${esc(str(row["kind"]))}</strong><small>${esc(str(row["reporter_name"]))} · ${esc(timeAgo(str(row["created_at"])))} · ${esc(str(row["reason"]))}</small>${str(row["excerpt"]) ? `<p class="map-detail-text">${esc(str(row["excerpt"]))}</p>` : ""}`,
            badge(str(row["status"]), str(row["status"]) === "open" ? "warn" : "ok"),
            str(row["status"]) === "open"
              ? `<button type="button" class="button-secondary" data-act="report" data-id="${esc(str(row["id"]))}" data-source="${esc(str(row["source"]))}" data-mode="dismiss">Dismiss</button>
                 <button type="button" class="button-secondary danger-action" data-act="report" data-id="${esc(str(row["id"]))}" data-source="${esc(str(row["source"]))}" data-mode="action">Act on it</button>`
              : "",
          ),
        )
        .join("")}</div>${pager()}`
    : empty("No reports in this view", "Reports filed by residents appear here.")}`;
}

/* ---------------- announcements ---------------- */

function renderAnnouncements(): string {
  return `<div class="biz-toolbar"><button type="button" class="button-primary" data-act="announce">Publish an announcement</button></div>
  <div class="settings-card"><div class="settings-title">Published announcements</div>
    ${state.rows.length
      ? state.rows
          .map(
            (row) =>
              `<div class="admin-row"><div class="admin-row-main"><strong>${esc(str(row["title"]))}</strong><small>${esc(str(row["kind"]))} · ${esc(str(row["audience"]))}${row["community_name"] ? ` · ${esc(str(row["community_name"]))}` : ""} · ${esc(timeAgo(str(row["created_at"])))}</small><p class="tiny-note">${esc(str(row["body"]).slice(0, 200))}</p></div>
              <div class="admin-row-actions">${row["retracted_at"] ? badge("Retracted") : badge("Live", "ok")}${row["retracted_at"] ? "" : `<button type="button" class="button-secondary" data-act="announce-retract" data-id="${esc(str(row["id"]))}">Retract</button>`}</div></div>`,
          )
          .join("")
      : '<p class="tiny-note">No announcements yet. Official posts are labelled; they never appear to be written by a resident.</p>'}
  </div>
  <div class="settings-card"><div class="settings-title">Official street notices</div>
    <p class="tiny-note">A street notice is stored in that street's Community desk and marked official.</p>
    <div class="biz-toolbar"><button type="button" class="button-secondary" data-act="street-notice-pick">Choose a street</button></div>
  </div>`;
}

/* ---------------- settings ---------------- */

const CRITICAL_SETTINGS = ["moderation_thresholds", "verification_requirements", "resident_verification_methods", "street_membership_rules"];

function renderSettings(): string {
  return `<div class="settings-card"><div class="settings-title">Platform settings</div>
    <p class="tiny-note">Values are stored in the database. Critical settings are editable by the Super Admin only, and every change is audited.</p>
    ${state.rows
      .map((row) => {
        const key = str(row["key"]);
        const critical = CRITICAL_SETTINGS.includes(key);
        return `<div class="admin-setting">
          <div class="admin-setting-head"><strong>${esc(key.replace(/_/g, " "))}</strong>${critical ? badge("Super Admin", "warn") : badge("Editable")}</div>
          <textarea data-setting="${esc(key)}" rows="3" ${critical && !state.me?.is_owner ? "disabled" : ""}>${esc(JSON.stringify(row["value"], null, 2))}</textarea>
          <div class="biz-toolbar"><button type="button" class="button-secondary" data-act="setting-save" data-key="${esc(key)}" ${critical && !state.me?.is_owner ? "disabled" : ""}>Save</button><small class="tiny-note">Updated ${esc(timeAgo(str(row["updated_at"])))}</small></div>
        </div>`;
      })
      .join("")}
  </div>`;
}

/* ---------------- roles ---------------- */

function renderRoles(): string {
  return `<div class="biz-toolbar"><button type="button" class="button-primary" data-act="role-grant">Grant an administrative role</button></div>
  <div class="settings-card"><div class="settings-title">Current administrators</div>
    ${state.rows.length
      ? state.rows
          .map(
            (row) =>
              `<div class="admin-row"><div class="admin-row-main"><strong>${esc(str(row["user_name"]))}</strong><small>${row["username"] ? `@${esc(str(row["username"]))} · ` : ""}${esc(str(row["role"]).replace(/_/g, " "))}${row["community_name"] ? ` · ${esc(str(row["community_name"]))}` : " · platform-wide"} · since ${esc(timeAgo(str(row["granted_at"])))}</small>${Array.isArray(row["permissions"]) && (row["permissions"] as string[]).length ? `<p class="tiny-note">Permissions: ${(row["permissions"] as string[]).join(", ")}</p>` : ""}</div>
              <div class="admin-row-actions">${str(row["role"]) === "super_admin" ? badge("Platform owner", "ok") : `<button type="button" class="button-secondary danger-action" data-act="role-revoke" data-id="${esc(str(row["id"]))}">Revoke</button>`}</div></div>`,
          )
          .join("")
      : '<p class="tiny-note">No administrators yet.</p>'}
  </div>
  <div class="settings-card"><div class="settings-title">Owner provisioning</div>
    <p class="tiny-note">The platform owner is created by the server-side provisioning procedure, never from this page. If no owner exists, run <code>select public.provision_platform_owner('&lt;user-id&gt;', 'owner')</code> as the project owner in Supabase.</p>
  </div>`;
}

/* ---------------- audit ---------------- */

function renderAudit(): string {
  return `${searchBar("Search actions, entities or reasons")}
  ${state.rows.length
    ? `<div class="admin-list">${state.rows
        .map((row) => {
          const before = row["before_state"] ? JSON.stringify(row["before_state"]) : "";
          const after = row["after_state"] ? JSON.stringify(row["after_state"]) : "";
          return `<div class="admin-row"><div class="admin-row-main"><strong>${esc(str(row["action"]))} · ${esc(str(row["entity"]))}</strong><small>${esc(str(row["actor_name"]))} · ${esc(timeAgo(str(row["created_at"])))}${str(row["reason"]) ? ` · ${esc(str(row["reason"]))}` : ""}</small>
            ${before || after ? `<details class="admin-diff"><summary>Previous and new state</summary>${before ? `<p class="tiny-note">Before: <code>${esc(before.slice(0, 400))}</code></p>` : ""}${after ? `<p class="tiny-note">After: <code>${esc(after.slice(0, 400))}</code></p>` : ""}</details>` : ""}
          </div></div>`;
        })
        .join("")}</div>${pager()}`
    : empty("No audit entries", "Sensitive administrative actions are recorded here.")}`;
}

function renderDetail(): string {
  if (state.section === "users" && state.detail) return renderUserDetail(state.detail);
  if (state.section === "groups" && state.detail) return renderGroupDetail(state.detail);
  return empty("Nothing selected", "Go back and choose a record.");
}

function renderGroupDetail(detail: Row): string {
  const conversation = (detail["conversation"] ?? {}) as Row;
  const members = (detail["members"] as Row[] | undefined) ?? [];
  const reports = (detail["reported_messages"] as Row[] | undefined) ?? [];
  return `<button type="button" class="button-secondary" data-act="back">← Back to groups</button>
    <div class="settings-card"><div class="settings-title">${esc(str(conversation["title"]))}</div>
      <p class="tiny-note">${esc(str(conversation["description"], "No description"))} · ${num(detail["message_count"])} messages · ${esc(str(conversation["join_mode"]))}</p>
      ${members
        .map(
          (member) =>
            `<div class="admin-row"><div class="admin-row-main"><strong>${esc(str(member["name"]))}</strong><small>${esc(str(member["role"]))} · ${esc(str(member["status"]))}</small></div>
            <div class="admin-row-actions">
              ${str(member["role"]) === "admin" ? `<button type="button" class="button-secondary" data-act="group-member" data-id="${esc(str(conversation["id"]))}" data-member="${esc(str(member["user_id"]))}" data-mode="remove_admin">Remove admin</button>` : `<button type="button" class="button-secondary" data-act="group-member" data-id="${esc(str(conversation["id"]))}" data-member="${esc(str(member["user_id"]))}" data-mode="add_admin">Make admin</button>`}
              <button type="button" class="button-secondary danger-action" data-act="group-member" data-id="${esc(str(conversation["id"]))}" data-member="${esc(str(member["user_id"]))}" data-mode="remove_member">Remove</button>
            </div></div>`,
        )
        .join("")}
    </div>
    <div class="settings-card"><div class="settings-title">Reported messages only</div>
      <p class="tiny-note">Private messages are not browsable. Opening one requires a written reason and is recorded.</p>
      ${reports.length
        ? reports
            .map(
              (report) =>
                `<div class="admin-row"><div class="admin-row-main"><strong>Reported message</strong><small>${esc(str(report["reason"]))} · ${esc(timeAgo(str(report["created_at"])))} · ${esc(str(report["status"]))}</small><p class="map-detail-text">${esc(str(report["excerpt"]))}</p></div>
                <div class="admin-row-actions"><button type="button" class="button-secondary" data-act="message-read" data-id="${esc(str(report["message_id"]))}" data-report="${esc(str(report["report_id"]))}">Open reported message</button></div></div>`,
            )
            .join("")
        : '<p class="tiny-note">No reported messages in this group.</p>'}
    </div>`;
}

/* ------------------------------------------------------------------ */
/* Actions                                                            */
/* ------------------------------------------------------------------ */

async function handleAction(button: HTMLElement): Promise<void> {
  const act = button.dataset["act"] ?? "";
  const id = button.dataset["id"] ?? "";
  const mode = button.dataset["mode"] ?? "";
  let reload = true;

  if (act === "refresh") {
    await loadStreets();
    await load();
    return;
  }
  if (act === "go") {
    state.section = (button.dataset["target"] as Section) ?? "overview";
    state.q = "";
    state.status = "all";
    state.offset = 0;
    await load();
    return;
  }
  if (act === "prev" || act === "next") {
    state.offset = Math.max(0, state.offset + (act === "next" ? state.limit : -state.limit));
    await load();
    return;
  }
  if (act === "back") {
    state.detail = null;
    render();
    return;
  }

  if (act === "deposit-approve" || act === "deposit-reject") {
    const approve = act === "deposit-approve";
    const values = await ask(
      approve ? "Approve this deposit" : "Reject this deposit",
      approve
        ? "Only approve after the money has arrived in the official OPay account. Crediting coins is permanent and written to the ledger."
        : "No coins are credited. The member is told why the purchase was rejected.",
      [{ name: "note", label: "Note shown to the member", type: "textarea", required: !approve }],
      approve ? "Approve and credit" : "Reject",
    );
    if (!values) return;
    const result = await reviewDeposit(id, approve, values["note"] ?? "");
    toast(result.message);
    if (result.ok) await load();
    return;
  }

  if (act === "withdrawal-approve" || act === "withdrawal-reject") {
    const approve = act === "withdrawal-approve";
    const values = await ask(
      approve ? "Approve this withdrawal" : "Reject this withdrawal",
      approve
        ? "Approving only marks the request ready for payment. Send the naira amount from your own bank app, then use Mark as paid."
        : "The reserved coins are returned to the member's available balance.",
      [{ name: "note", label: approve ? "Note (optional)" : "Reason shown to the member", type: "textarea", required: !approve }],
      approve ? "Approve" : "Reject and refund",
    );
    if (!values) return;
    const result = await reviewWithdrawal(id, approve, values["note"] ?? "");
    toast(result.message);
    if (result.ok) await load();
    return;
  }

  if (act === "withdrawal-paid") {
    const values = await ask(
      "Mark as paid",
      "Do this only after the money has left your bank account. The member is notified and the coins move from reserved to withdrawn.",
      [{ name: "reference", label: "Bank transfer reference", required: true }],
      "Mark as paid",
    );
    const reference = values?.["reference"] ?? "";
    if (!reference) return;
    const result = await markWithdrawalPaid(id, reference);
    toast(result.message);
    if (result.ok) await load();
    return;
  }

  if (act === "user-open") {
    const detail = await rpc<Row>("admin_user_detail", { _user: id });
    if (detail) {
      state.detail = detail;
      render();
    }
    return;
  }

  if (act === "user-edit") {
    const profile = (state.detail?.["profile"] ?? {}) as Row;
    await loadStreets();
    const values = await ask(
      "Edit profile",
      "These changes are audited. The account holder is notified; you never write content as them.",
      [
        { name: "display_name", label: "Display name", value: str(profile["display_name"]) },
        { name: "username", label: "Username", value: str(profile["username"]) },
        { name: "bio", label: "About", type: "textarea", value: str(profile["bio"]) },
        { name: "community", label: "Street", type: "select", value: str(profile["community_id"]), options: streetOptions() },
        { name: "reason", label: "Reason (required)", type: "textarea", required: true },
      ],
      "Save changes",
    );
    if (!values) return;
    await rpc("admin_update_profile", {
      _user: id,
      _display_name: values["display_name"] || null,
      _username: values["username"] || null,
      _bio: values["bio"] ?? null,
      _community: values["community"] || null,
      _reason: values["reason"] ?? "",
    });
    await refreshUser(id);
    return;
  }

  if (act === "user-note") {
    const values = await ask("Private note", "Only administrators with user permission can read this note.", [
      { name: "body", label: "Note", type: "textarea", required: true },
    ]);
    if (!values) return;
    await rpc("admin_note_add", { _user: id, _body: values["body"] });
    await refreshUser(id);
    return;
  }

  if (act === "enforce") {
    const labels: Record<string, string> = {
      suspend: "Suspend account",
      ban: "Ban account",
      restrict_posting: "Restrict posting",
      restrict_commenting: "Restrict commenting",
      restrict_messaging: "Restrict messaging",
      restrict_group_participation: "Restrict group participation",
    };
    const values = await ask(labels[mode] ?? "Action account", "The restriction takes effect immediately, even in an existing session. The member can appeal.", [
      { name: "reason", label: "Reason (shown to the member)", type: "textarea", required: true },
      { name: "days", label: "Days (blank = permanent for bans, 7 days otherwise)", type: "number" },
    ]);
    if (!values) return;
    const days = values["days"] ? Number(values["days"]) : null;
    await rpc("admin_enforce", { _user: id, _action: mode, _reason: values["reason"], _days: days });
    await refreshUser(id);
    return;
  }

  if (act === "lift") {
    const values = await ask("Lift restriction", "The member is notified and the reason is recorded.", [
      { name: "reason", label: "Reason", type: "textarea", required: true },
    ]);
    if (!values) return;
    await rpc("admin_lift_enforcement", { _enforcement: id, _reason: values["reason"] });
    await refreshUser(state.detail ? str((state.detail["profile"] as Row)["id"]) : "");
    return;
  }

  if (act === "appeal-decide") {
    const uphold = button.dataset["uphold"] !== "false";
    const values = await ask(uphold ? "Uphold the restriction" : "Overturn the restriction", "The decision and note are sent to the member.", [
      { name: "note", label: "Decision note", type: "textarea", required: true },
    ]);
    if (!values) return;
    await rpc("admin_decide_appeal", { _enforcement: id, _uphold: uphold, _note: values["note"] });
    await refreshUser(state.detail ? str((state.detail["profile"] as Row)["id"]) : "");
    return;
  }

  if (act === "document") {
    const values = await ask("Open a private document", "The document is signed for two minutes. Opening it is recorded in the audit trail.", [
      { name: "reason", label: "Why is this document needed?", type: "textarea", required: true },
    ]);
    if (!values) return;
    const path = await rpc<string>("admin_document_path", { _request: id, _reason: values["reason"] });
    if (!path) return;
    const urls = await mediaUrls("verification", [path], 120);
    const url = urls.get(path);
    if (!url) return toast("The document could not be opened.");
    openModal(
      `<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">PRIVATE DOCUMENT</p><h2>Verification evidence</h2>
       <p>This signed link expires in two minutes. Your access was recorded.</p>
       <img class="admin-evidence" src="${esc(url)}" alt="Verification document" />
       <div class="modal-actions"><a class="button-secondary" href="${esc(url)}" target="_blank" rel="noreferrer">Open full size</a></div>`,
    );
    return;
  }

  if (act === "post" || act === "comment") {
    const call = act === "post" ? "admin_post_action" : "admin_comment_action";
    const arg = act === "post" ? "_post" : "_comment";
    if (mode === "delete") {
      const values = await ask("Remove content", "The original is kept in the restricted archive. The author's words are never rewritten.", [
        { name: "reason", label: "Reason", type: "textarea", required: true },
      ]);
      if (!values) return;
      await rpc(call, { [arg]: id, _action: mode, _reason: values["reason"] });
    } else {
      await rpc(call, { [arg]: id, _action: mode, _reason: "" });
    }
    await load();
    return;
  }

  if (act === "issue") {
    const values = await ask("Update community issue", "The resident who reported it is notified.", [
      {
        name: "status",
        label: "New status",
        type: "select",
        options: [
          { value: "acknowledged", label: "Acknowledged" },
          { value: "in_progress", label: "In progress" },
          { value: "resolved", label: "Resolved" },
          { value: "submitted", label: "Back to submitted" },
        ],
      },
      { name: "note", label: "Note (optional)", type: "textarea" },
    ]);
    if (!values) return;
    await rpc("admin_issue_status", { _post: id, _status: values["status"], _note: values["note"] ?? "" });
    await load();
    return;
  }

  if (act === "street-create") {
    const values = await ask("Create a street", "Use this for a street that is genuinely missing, not to duplicate an existing record.", [
      { name: "name", label: "Street name", required: true },
      {
        name: "kind",
        label: "Type",
        type: "select",
        options: ["street", "neighbourhood", "village", "estate", "layout", "area", "landmark"].map((value) => ({ value, label: value })),
      },
      { name: "area", label: "Area" },
      { name: "latitude", label: "Centre latitude", type: "number" },
      { name: "longitude", label: "Centre longitude", type: "number" },
      { name: "radius", label: "Radius in metres", type: "number", value: "1500" },
    ]);
    if (!values) return;
    await rpc("admin_street_create", {
      _name: values["name"],
      _kind: values["kind"],
      _area: values["area"] ?? "",
      _latitude: values["latitude"] ? Number(values["latitude"]) : null,
      _longitude: values["longitude"] ? Number(values["longitude"]) : null,
      _radius: values["radius"] ? Number(values["radius"]) : 1500,
    });
    await loadStreets();
    await load();
    return;
  }

  if (act === "street-edit") {
    const street = state.rows.find((row) => str(row["id"]) === id);
    const values = await ask("Edit street", "Geographical corrections are audited.", [
      { name: "name", label: "Name", value: str(street?.["name"]) },
      { name: "area", label: "Area", value: str(street?.["area"]) },
      { name: "description", label: "Description", type: "textarea", value: str(street?.["description"]) },
      { name: "rules", label: "Street rules", type: "textarea", value: str(street?.["rules"]) },
      { name: "reason", label: "Reason", type: "textarea", required: true },
    ]);
    if (!values) return;
    await rpc("admin_street_update", {
      _community: id,
      _name: values["name"],
      _area: values["area"],
      _description: values["description"] ?? "",
      _rules: values["rules"] ?? "",
      _reason: values["reason"],
    });
    await loadStreets();
    await load();
    return;
  }

  if (act === "street-archive") {
    const values = await ask("Archive street", "Nothing is deleted. Members, posts and history stay in the database, and the street leaves public view.", [
      { name: "reason", label: "Reason", type: "textarea", required: true },
    ]);
    if (!values) return;
    await rpc("admin_street_archive", { _community: id, _reason: values["reason"] });
    await loadStreets();
    await load();
    return;
  }

  if (act === "street-restore") {
    await rpc("admin_street_restore", { _community: id, _reason: "Restored from the control centre" });
    await loadStreets();
    await load();
    return;
  }

  if (act === "street-merge") {
    const target = (await ask("Merge duplicate street", "Every member, post, follower, notice, poll, place and conversation moves to the destination. The source is archived, not deleted.", [
      { name: "into", label: "Merge into", type: "select", options: streetOptions().filter((option) => option.value !== id) },
      { name: "reason", label: "Reason", type: "textarea", required: true },
    ]));
    if (!target?.["into"]) return;
    await rpc("admin_street_merge", { _from: id, _into: target["into"], _reason: target["reason"] });
    await loadStreets();
    await load();
    return;
  }

  if (act === "street-admin") {
    const values = await ask("Assign a street administrator", "Only the Super Admin can grant roles. This administrator can manage one street, not the platform.", [
      { name: "username", label: "Member's username", required: true },
      { name: "note", label: "Note" },
    ]);
    if (!values) return;
    const username = (values["username"] ?? "").replace(/^@/, "");
    const matches = await rpc<Row[]>("admin_users", { _q: username, _status: "all", _limit: 5, _offset: 0 });
    const match = matches?.find((row) => str(row["username"]).toLowerCase() === username.toLowerCase()) ?? matches?.[0];
    if (!match) return toast("No member with that username was found.");
    await rpc("admin_grant_role", {
      _user: str(match["user_id"]),
      _role: "street_admin",
      _community: id,
      _permissions: [],
      _note: values["note"] ?? "",
    });
    return;
  }

  if (act === "street-notice" || act === "street-notice-pick") {
    await loadStreets();
    const values = await ask("Official street notice", "Published to the Community desk and labelled official. It never looks like a resident wrote it.", [
      ...(act === "street-notice" ? [] : [{ name: "community", label: "Street", type: "select" as const, options: streetOptions() }]),
      { name: "title", label: "Title", required: true },
      { name: "body", label: "Notice", type: "textarea" as const, required: true },
      {
        name: "severity",
        label: "Severity",
        type: "select",
        options: [
          { value: "info", label: "Information" },
          { value: "warning", label: "Warning" },
          { value: "critical", label: "Critical" },
        ],
      },
    ]);
    if (!values) return;
    const community = act === "street-notice" ? id : values["community"];
    if (!community) return toast("Choose a street.");
    await rpc("admin_publish_street_notice", {
      _community: community,
      _title: values["title"],
      _body: values["body"],
      _severity: values["severity"],
    });
    toast("Street notice published.");
    return;
  }

  if (act === "street-request") {
    const approve = button.dataset["approve"] === "true";
    const values = await ask(approve ? "Approve street request" : "Decline street request", approve ? "The street becomes available on the map." : "The record is archived with your reason.", [
      { name: "note", label: "Note", type: "textarea", required: !approve },
    ]);
    if (!values) return;
    await rpc("admin_street_request_decide", { _community: id, _approve: approve, _note: values["note"] ?? "" });
    await load();
    return;
  }

  if (act === "group-open") {
    const detail = await rpc<Row>("admin_conversation_detail", { _conversation: id });
    if (detail) {
      state.detail = detail;
      render();
    }
    return;
  }

  if (act === "group") {
    const values: Record<string, string> | null =
      mode === "suspend"
        ? await ask("Suspend group", "Members keep reading the history; new messages are refused.", [{ name: "reason", label: "Reason", type: "textarea", required: true }])
        : {};
    if (mode === "suspend" && !values) return;
    await rpc("admin_group_action", { _conversation: id, _action: mode, _reason: values?.["reason"] ?? "" });
    await load();
    return;
  }

  if (act === "group-edit") {
    const row = state.rows.find((entry) => str(entry["id"]) === id);
    const values = await ask("Correct group information", "Only street groups can be edited.", [
      { name: "title", label: "Group name", value: str(row?.["title"]) },
      { name: "description", label: "Description", type: "textarea", value: str(row?.["description"]) },
      {
        name: "join_mode",
        label: "Joining",
        type: "select",
        value: str(row?.["join_mode"]),
        options: [
          { value: "open", label: "Open to the street" },
          { value: "approval", label: "Admin approval" },
        ],
      },
      { name: "reason", label: "Reason", type: "textarea" },
    ]);
    if (!values) return;
    await rpc("admin_group_action", {
      _conversation: id,
      _action: "update",
      _reason: values["reason"] ?? "",
      _title: values["title"],
      _description: values["description"] ?? "",
      _join_mode: values["join_mode"],
    });
    await load();
    return;
  }

  if (act === "group-member") {
    await rpc("admin_group_action", {
      _conversation: id,
      _action: mode,
      _reason: "Group administration",
      _member: button.dataset["member"] ?? null,
    });
    const detail = await rpc<Row>("admin_conversation_detail", { _conversation: id });
    state.detail = detail;
    render();
    return;
  }

  if (act === "group-create") {
    await loadStreets();
    const values = await ask("Create an official group", "Use this when a street has no group for an important purpose.", [
      { name: "community", label: "Street", type: "select", options: streetOptions() },
      { name: "title", label: "Group name", required: true },
      {
        name: "category",
        label: "Category",
        type: "select",
        options: ["general", "community", "help", "business", "events"].map((value) => ({ value, label: value })),
      },
      { name: "description", label: "Description", type: "textarea" },
    ]);
    if (!values?.["community"]) return;
    await rpc("admin_create_group", {
      _community: values["community"],
      _title: values["title"],
      _category: values["category"],
      _description: values["description"] ?? "",
      _join_mode: "open",
    });
    await load();
    return;
  }

  if (act === "message-read") {
    const values = await ask("Open a reported message", "Only this message is opened, and your reason is recorded.", [
      { name: "reason", label: "Reason", type: "textarea", required: true },
    ]);
    if (!values) return;
    const message = await rpc<Row>("admin_read_reported_message", { _message: id, _reason: values["reason"] });
    if (!message) return;
    openModal(
      `<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">REPORTED MESSAGE</p><h2>Evidence</h2>
       <p class="tiny-note">Sent ${esc(timeAgo(str(message["created_at"])))}. Your access was logged.</p>
       <p class="map-detail-text">${esc(str(message["body"]))}</p>`,
    );
    return;
  }

  if (act === "verification") {
    const notes: Record<string, string> = { approve: "Approve this verification", reject: "Reject this verification", info: "Request more information", reopen: "Reopen this application", revoke: "Revoke this verification" };
    const values = await ask(notes[mode] ?? "Decision", "The decision, reviewer and method are stored. The applicant is notified.", [
      { name: "note", label: mode === "approve" ? "Note (optional)" : "Reason (required)", type: "textarea", required: mode !== "approve" },
    ]);
    if (!values) return;
    await rpc("admin_decide_verification", { _request: id, _decision: mode, _note: values["note"] ?? "" });
    await load();
    return;
  }

  if (act === "recommendation") {
    const accept = button.dataset["accept"] !== "false";
    const values = await ask(accept ? "Accept this evidence" : "Reject this recommendation", "A recommendation is evidence, not an automatic approval. The decision belongs to a reviewer.", [{ name: "note", label: "Note", type: "textarea" }]);
    if (!values) return;
    await rpc("admin_recommendation_decide", { _id: id, _accept: accept, _note: values["note"] ?? "" });
    await load();
    return;
  }

  if (act === "street-change") {
    const approve = button.dataset["approve"] === "true";
    const values = await ask(approve ? "Approve street change" : "Reject street change", "The member's street and membership move together.", [{ name: "note", label: "Note", type: "textarea", required: !approve }]);
    if (!values) return;
    await rpc("admin_street_change_decide", { _id: id, _approve: approve, _note: values["note"] ?? "" });
    await load();
    return;
  }

  if (act === "contributor") {
    const values = await ask(mode === "approve" ? "Approve map contributor" : "Suspend map contributor", "Trusted contributors help keep map information accurate.", [{ name: "note", label: "Note", type: "textarea" }]);
    if (!values) return;
    await rpc("admin_map_contributor_decide", { _id: id, _action: mode, _note: values["note"] ?? "" });
    await load();
    return;
  }

  if (act === "business") {
    const values = await ask(
      mode === "verify" ? "Verify business" : mode === "reject" ? "Reject business" : mode === "suspend" ? "Suspend business" : "Restore business",
      "Verification confirms documents were reviewed; it does not guarantee products. Private financial records are never shown here.",
      [{ name: "reason", label: mode === "verify" ? "Note (optional)" : "Reason (required)", type: "textarea", required: mode !== "verify" }],
    );
    if (!values) return;
    await rpc("admin_business_action", { _business: id, _action: mode, _reason: values["reason"] ?? "" });
    await load();
    return;
  }

  if (act === "place") {
    const values: Record<string, string> | null =
      mode === "archive"
        ? await ask("Archive place", "The place leaves the public map. The record is kept.", [{ name: "reason", label: "Reason", type: "textarea", required: true }])
        : {};
    if (mode === "archive" && !values) return;
    await rpc("admin_map_place_action", { _place: id, _action: mode, _reason: values?.["reason"] ?? "" });
    await load();
    return;
  }

  if (act === "report") {
    const source = button.dataset["source"] ?? "";
    const values = await ask(mode === "dismiss" ? "Dismiss report" : "Act on report", mode === "dismiss" ? "The report is closed without action." : "The reported content is hidden or removed, and the original is archived.", [
      { name: "reason", label: "Reason", type: "textarea", required: mode !== "dismiss" },
    ]);
    if (!values) return;
    await rpc("admin_report_action", { _source: source, _id: id, _action: mode, _reason: values["reason"] ?? "" });
    await load();
    return;
  }

  if (act === "announce") {
    await loadStreets();
    const values = await ask("Publish an announcement", "Official posts are clearly labelled. They are never attributed to a resident.", [
      {
        name: "audience",
        label: "Audience",
        type: "select",
        options: [
          { value: "all", label: "Everyone on My Street" },
          { value: "street", label: "One street" },
        ],
      },
      { name: "community", label: "Street (only for one-street posts)", type: "select", options: [{ value: "", label: "Everyone" }, ...streetOptions()] },
      {
        name: "kind",
        label: "Type",
        type: "select",
        options: [
          { value: "announcement", label: "Platform announcement" },
          { value: "notice", label: "Official community notice" },
          { value: "service", label: "Service update" },
          { value: "maintenance", label: "Maintenance notice" },
          { value: "safety", label: "Safety information" },
          { value: "policy", label: "Policy update" },
          { value: "verification", label: "Verification announcement" },
        ],
      },
      {
        name: "severity",
        label: "Severity",
        type: "select",
        options: [
          { value: "info", label: "Information" },
          { value: "warning", label: "Warning" },
          { value: "critical", label: "Critical" },
        ],
      },
      { name: "title", label: "Title", required: true },
      { name: "body", label: "Message", type: "textarea", required: true },
      { name: "expires", label: "Hide after (optional)", type: "date" },
    ]);
    if (!values) return;
    await rpc("admin_publish_announcement", {
      _audience: values["audience"],
      _community: values["audience"] === "street" ? values["community"] || null : null,
      _kind: values["kind"],
      _severity: values["severity"],
      _title: values["title"],
      _body: values["body"],
      _expires: values["expires"] ? new Date(`${values["expires"]}T23:59:59`).toISOString() : null,
    });
    await load();
    return;
  }

  if (act === "announce-retract") {
    const values = await ask("Retract announcement", "It disappears from the app immediately. The record stays for the audit trail.", [{ name: "reason", label: "Reason", type: "textarea" }]);
    if (!values) return;
    await rpc("admin_retract_announcement", { _id: id, _reason: values["reason"] ?? "" });
    await load();
    return;
  }

  if (act === "setting-save") {
    const key = button.dataset["key"] ?? "";
    const area = document.querySelector<HTMLTextAreaElement>(`[data-setting="${key}"]`);
    if (!area) return;
    let value: unknown;
    try {
      value = JSON.parse(area.value);
    } catch {
      return toast("That setting is not valid JSON.");
    }
    const values = await ask("Save setting", `Change “${key.replace(/_/g, " ")}”? The previous and new values are audited.`, [
      { name: "reason", label: "Reason", type: "textarea", required: true },
    ]);
    if (!values) return;
    await rpc("admin_save_setting", { _key: key, _value: value, _reason: values["reason"] });
    await load();
    return;
  }

  if (act === "role-grant") {
    await loadStreets();
    const values = await ask("Grant an administrative role", "Only the Super Admin can grant roles. Super Admin itself is provisioned by the server.", [
      { name: "username", label: "Member's username", required: true },
      {
        name: "role",
        label: "Role",
        type: "select",
        options: [
          { value: "platform_admin", label: "Platform administrator" },
          { value: "moderator", label: "Moderator" },
          { value: "verification_reviewer", label: "Verification reviewer" },
          { value: "street_admin", label: "Street administrator" },
        ],
      },
      { name: "community", label: "Street (street administrators only)", type: "select", options: [{ value: "", label: "Not street-scoped" }, ...streetOptions()] },
      { name: "permissions", label: "Permissions for a platform administrator (comma separated)", placeholder: "users, content, reports" },
      { name: "note", label: "Note" },
    ]);
    if (!values) return;
    const username = (values["username"] ?? "").replace(/^@/, "");
    const matches = await rpc<Row[]>("admin_users", { _q: username, _status: "all", _limit: 5, _offset: 0 });
    const match = matches?.find((row) => str(row["username"]).toLowerCase() === username.toLowerCase()) ?? matches?.[0];
    if (!match) return toast("No member with that username was found.");
    const permissions = (values["permissions"] ?? "")
      .split(",")
      .map((permission) => permission.trim())
      .filter(Boolean);
    await rpc("admin_grant_role", {
      _user: str(match["user_id"]),
      _role: values["role"],
      _community: values["role"] === "street_admin" ? values["community"] || null : null,
      _permissions: permissions,
      _note: values["note"] ?? "",
    });
    await load();
    return;
  }

  if (act === "role-revoke") {
    const values = await ask("Revoke role", "The account loses administrative access immediately.", [{ name: "reason", label: "Reason", type: "textarea", required: true }]);
    if (!values) return;
    await rpc("admin_revoke_role", { _id: id, _reason: values["reason"] });
    await load();
    return;
  }

  if (reload) await load();
}

async function refreshUser(id: string) {
  if (!id) {
    state.detail = null;
    render();
    return;
  }
  const detail = await rpc<Row>("admin_user_detail", { _user: id });
  if (detail) {
    state.detail = detail;
    render();
  }
}
