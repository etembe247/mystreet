import { supabase } from "@/integrations/supabase/client";
import { db } from "@/integrations/supabase/db";
import { $, esc, openModal, toast, timeAgo, confirmAction } from "@/mesh/ui";
import { mediaUrls, uploadMedia } from "@/mesh/storage";

/**
 * The community desk: the street's noticeboard, problem reports, polls and
 * opportunity board. It lives inside Home and reuses the existing MESH card,
 * tab, badge and modal classes so the design does not change.
 */

type Tab = "notices" | "issues" | "polls" | "board";

type Context = { userId: string; communityId: string | null; communityName: string; isMod: boolean };

type Notice = {
  id: string;
  author_id: string;
  kind: "notice" | "alert";
  severity: "info" | "warning" | "critical";
  title: string;
  body: string;
  official: boolean;
  expires_at: string | null;
  retracted_at: string | null;
  created_at: string;
};

type Issue = {
  id: string;
  body: string;
  category: string;
  issue_reference: string;
  issue_status: "submitted" | "acknowledged" | "in_progress" | "resolved";
  location_label: string | null;
  media_path: string | null;
  created_at: string;
};

type PollOption = { id: string; label: string; position: number };
type Poll = {
  id: string;
  question: string;
  resident_only: boolean;
  closes_at: string | null;
  created_at: string;
  author_id: string;
  poll_options: PollOption[];
  poll_votes: { option_id: string; user_id: string }[];
};

type Opportunity = {
  id: string;
  category: string;
  title: string;
  body: string;
  location_label: string;
  contact_note: string;
  status: "open" | "closed";
  closes_at: string | null;
  created_at: string;
  author_id: string;
  profiles: { display_name: string | null; username: string | null } | null;
};

export const ISSUE_CATEGORIES = [
  { id: "road", label: "Damaged road" },
  { id: "flood", label: "Flooding" },
  { id: "water", label: "Water" },
  { id: "electricity", label: "Electricity" },
] as const;

export const ISSUE_STATUSES = [
  { id: "submitted", label: "Submitted" },
  { id: "acknowledged", label: "Acknowledged" },
  { id: "in_progress", label: "In progress" },
  { id: "resolved", label: "Resolved" },
] as const;

export const OPPORTUNITY_CATEGORIES = [
  { id: "job", label: "Job" },
  { id: "apprenticeship", label: "Apprenticeship" },
  { id: "scholarship", label: "Scholarship" },
  { id: "skill", label: "Skill" },
  { id: "service", label: "Service" },
  { id: "volunteer", label: "Volunteering" },
  { id: "request", label: "Request" },
] as const;

const TABS: { id: Tab; label: string }[] = [
  { id: "notices", label: "Notices" },
  { id: "issues", label: "Issues" },
  { id: "polls", label: "Polls" },
  { id: "board", label: "Board" },
];

const issueLabel = (id: string) => ISSUE_CATEGORIES.find((c) => c.id === id)?.label ?? "Community problem";
const issueStatusLabel = (id: string) => ISSUE_STATUSES.find((s) => s.id === id)?.label ?? "Submitted";
const opportunityLabel = (id: string) => OPPORTUNITY_CATEGORIES.find((c) => c.id === id)?.label ?? "Opportunity";

const st = {
  open: false,
  tab: "notices" as Tab,
  ctx: null as Context | null,
  loading: false,
  failed: false,
  notices: [] as Notice[],
  issues: [] as Issue[],
  polls: [] as Poll[],
  board: [] as Opportunity[],
  boardFilter: "all",
  media: new Map<string, string>(),
  names: new Map<string, string>(),
};

const live = (notice: Notice) => !notice.retracted_at && (!notice.expires_at || new Date(notice.expires_at).getTime() > Date.now());

/* One realtime channel per open street desk. Every insert or vote refreshes
   the list, so two neighbours see each other without reloading the app. */
let deskChannel: ReturnType<typeof supabase.channel> | null = null;
let deskTimer: ReturnType<typeof setTimeout> | undefined;

function scheduleDeskRefresh() {
  if (!st.open || !st.ctx?.communityId) return;
  clearTimeout(deskTimer);
  deskTimer = setTimeout(() => {
    void loadAll();
    if (st.ctx) void refreshCommunityStrip(st.ctx);
  }, 250);
}

function subscribeDesk() {
  const communityId = st.ctx?.communityId;
  if (!communityId || deskChannel) return;
  const filter = `community_id=eq.${communityId}`;
  deskChannel = supabase
    .channel(`community-desk-${communityId}-${crypto.randomUUID()}`)
    .on("postgres_changes", { event: "*", schema: "public", table: "community_notices", filter }, scheduleDeskRefresh)
    .on("postgres_changes", { event: "*", schema: "public", table: "posts", filter }, scheduleDeskRefresh)
    .on("postgres_changes", { event: "*", schema: "public", table: "community_polls", filter }, scheduleDeskRefresh)
    .on("postgres_changes", { event: "*", schema: "public", table: "opportunity_posts", filter }, scheduleDeskRefresh)
    .on("postgres_changes", { event: "*", schema: "public", table: "poll_votes" }, scheduleDeskRefresh)
    .subscribe();
}

function unsubscribeDesk() {
  clearTimeout(deskTimer);
  if (!deskChannel) return;
  void supabase.removeChannel(deskChannel);
  deskChannel = null;
}

function shell() {
  const body = $("communityBody");
  if (!body) return null;
  return body;
}

function stateCard(title: string, text: string) {
  return `<div class="biz-empty"><strong>${esc(title)}</strong><p>${esc(text)}</p></div>`;
}

async function loadNames(ids: string[]) {
  const missing = [...new Set(ids)].filter((id) => id && !st.names.has(id));
  if (!missing.length) return;
  const { data } = await db.from("profiles").select("id,display_name,username").in("id", missing);
  ((data ?? []) as { id: string; display_name: string | null; username: string | null }[]).forEach((row) => {
    st.names.set(row.id, row.display_name || row.username || "Neighbour");
  });
}

const nameOf = (id: string) => (id === st.ctx?.userId ? "You" : st.names.get(id) || "Neighbour");

async function loadAll() {
  const ctx = st.ctx;
  if (!ctx?.communityId) {
    /* Still draw the desk so the press always responds: the render below shows
       the "choose your street" card and the section tabs. */
    st.loading = false;
    st.failed = false;
    render();
    return;
  }
  st.loading = true;
  st.failed = false;
  render();
  const [notices, issues, polls, board] = await Promise.all([
    db.from("community_notices").select("*").eq("community_id", ctx.communityId).order("created_at", { ascending: false }).limit(30),
    db
      .from("posts")
      .select("id,body,category,issue_reference,issue_status,location_label,media_path,created_at")
      .eq("community_id", ctx.communityId)
      .not("issue_reference", "is", null)
      .order("created_at", { ascending: false })
      .limit(60),
    db
      .from("community_polls")
      .select("*, poll_options(id,label,position), poll_votes(option_id,user_id)")
      .eq("community_id", ctx.communityId)
      .order("created_at", { ascending: false })
      .limit(30),
    db
      .from("opportunity_posts")
      .select("*, profiles(display_name,username)")
      .eq("community_id", ctx.communityId)
      .order("created_at", { ascending: false })
      .limit(60),
  ]);
  st.failed = Boolean(notices.error || issues.error || polls.error || board.error);
  st.notices = ((notices.data ?? []) as Notice[]).filter(live);
  st.issues = (issues.data ?? []) as Issue[];
  st.polls = ((polls.data ?? []) as Poll[]).map((poll) => ({
    ...poll,
    poll_options: [...(poll.poll_options ?? [])].sort((a, b) => a.position - b.position),
    poll_votes: poll.poll_votes ?? [],
  }));
  st.board = (board.data ?? []) as Opportunity[];
  await loadNames([...st.board.map((row) => row.author_id), ...st.notices.map((row) => row.author_id)]);
  await signIssueMedia();
  st.loading = false;
  render();
}

async function signIssueMedia() {
  const paths = st.issues.map((row) => row.media_path).filter((path): path is string => Boolean(path) && !st.media.has(path as string));
  if (!paths.length) return;
  const urls = await mediaUrls("post-media", paths, 3600);
  urls.forEach((url, path) => st.media.set(path, url));
}

function render() {
  const body = shell();
  if (!body || !st.ctx) return;
  $("communityTitle").textContent = st.ctx.communityName || "Community desk";
  $("communitySubtitle").textContent = st.ctx.isMod ? "Moderator tools are available" : "Notices, reports, polls and opportunities";
  $("communityTabs").innerHTML = TABS.map(
    (tab) => `<button type="button" class="workspace-tab ${st.tab === tab.id ? "selected" : ""}" data-desk-tab="${tab.id}">${tab.label}</button>`,
  ).join("");
  $("communityTabs")
    .querySelectorAll<HTMLElement>("[data-desk-tab]")
    .forEach((button) => {
      button.onclick = () => {
        st.tab = button.dataset["deskTab"] as Tab;
        render();
      };
    });
  if (!st.ctx.communityId) {
    body.innerHTML = stateCard("Choose your street first", "Join a community to see its notices, reports and polls.");
    return;
  }
  if (st.loading) {
    body.innerHTML = '<p class="tiny-note">Loading the community desk…</p>';
    return;
  }
  if (st.failed) {
    body.innerHTML = stateCard(
      "The community desk is not available yet",
      "The database has not been updated with the community tables. Run supabase/install_full_backend.sql in the Supabase SQL editor, then reopen this screen.",
    );
    return;
  }
  const renderers: Record<Tab, () => string> = { notices: renderNotices, issues: renderIssues, polls: renderPolls, board: renderBoard };
  body.innerHTML = renderers[st.tab]();
  wire();
}

/* ---------- notices and alerts ---------- */
function renderNotices() {
  const ctx = st.ctx!;
  const rows = st.notices;
  const header = `<div class="biz-toolbar">
    <button type="button" class="button-primary" data-desk-action="new-notice">Share an update</button>
    ${ctx.isMod ? '<button type="button" class="button-secondary" data-desk-action="new-alert">Send alert</button>' : ""}
  </div>`;
  if (!rows.length) {
    return `${header}${stateCard(
      "No updates yet",
      "Share street information — water schedules, meetings, road works or a warning — and it stays on the board instead of scrolling away with the feed.",
    )}`;
  }
  return `${header}${rows
    .map(
      (notice) => `<div class="settings-card notice-card ${notice.kind} ${notice.severity}">
      <div class="biz-row">
        <div class="biz-row-main"><strong>${esc(notice.title)}</strong><small>${timeAgo(notice.created_at)}${notice.expires_at ? ` · until ${esc(new Date(notice.expires_at).toLocaleDateString())}` : ""}</small></div>
        <span class="biz-badge ${notice.kind === "alert" ? "warn" : ""}">${notice.kind === "alert" ? "Alert" : "Notice"}</span>
      </div>
      <p class="map-detail-text">${esc(notice.body)}</p>
      <p class="tiny-note">${notice.official ? "Published by a street moderator. This is not a government announcement." : `Shared by ${esc(nameOf(notice.author_id))}.`}</p>
      ${ctx.isMod || (notice.author_id === ctx.userId && !notice.official) ? `<div class="biz-toolbar"><button type="button" class="button-secondary" data-desk-action="retract-notice" data-id="${notice.id}">Retract</button></div>` : ""}
    </div>`,
    )
    .join("")}`;
}

/* ---------- problem reports ---------- */
function renderIssues() {
  const ctx = st.ctx!;
  const open = st.issues.filter((issue) => issue.issue_status !== "resolved").length;
  const header = `<div class="biz-stats">
      <div class="biz-stat"><span>OPEN</span><strong>${open}</strong><small>Not yet resolved</small></div>
      <div class="biz-stat"><span>RESOLVED</span><strong>${st.issues.length - open}</strong><small>Closed reports</small></div>
    </div>
    <div class="biz-toolbar"><button type="button" class="button-primary" data-desk-action="new-issue">Report a problem</button></div>`;
  if (!st.issues.length) {
    return `${header}${stateCard("No problems reported", "Report a damaged road, flooding, a water interruption or an electricity fault. Every report gets a reference number.")}`;
  }
  return `${header}${st.issues
    .map((issue) => {
      const photo = issue.media_path ? st.media.get(issue.media_path) : undefined;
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
    })
    .join("")}`;
}

/* ---------- polls ---------- */
function renderPolls() {
  const ctx = st.ctx!;
  const header = `<div class="biz-toolbar"><button type="button" class="button-primary" data-desk-action="new-poll">Start a poll</button></div>`;
  if (!st.polls.length) {
    return `${header}${stateCard("No polls yet", "Ask the street a question and let neighbours vote. One vote per person; results update as votes arrive.")}`;
  }
  return `${header}${st.polls
    .map((poll) => {
      const mine = poll.poll_votes.find((vote) => vote.user_id === ctx.userId)?.option_id ?? null;
      const total = poll.poll_votes.length;
      const closed = poll.closes_at ? new Date(poll.closes_at).getTime() <= Date.now() : false;
      const options = poll.poll_options
        .map((option) => {
          const count = poll.poll_votes.filter((vote) => vote.option_id === option.id).length;
          const percent = total ? Math.round((count / total) * 100) : 0;
          return `<button type="button" class="poll-option ${mine === option.id ? "selected" : ""}" data-desk-action="vote" data-poll="${poll.id}" data-option="${option.id}" ${closed ? "disabled" : ""}>
          <span class="poll-option-label">${esc(option.label)}${mine === option.id ? " ✓" : ""}</span>
          <span class="poll-option-count">${count} · ${percent}%</span>
          <span class="poll-bar"><i style="width:${percent}%"></i></span>
        </button>`;
        })
        .join("");
      return `<div class="settings-card">
        <div class="biz-row"><div class="biz-row-main"><strong>${esc(poll.question)}</strong><small>${timeAgo(poll.created_at)} · ${total} ${total === 1 ? "vote" : "votes"}${poll.closes_at ? ` · closes ${esc(new Date(poll.closes_at).toLocaleDateString())}` : ""}</small></div><span class="biz-badge">${closed ? "Closed" : "Open"}</span></div>
        <div class="poll-options">${options}</div>
        <p class="tiny-note">${poll.resident_only ? "Members of this community can vote." : "Everyone in this community can vote."} Tap your choice again to withdraw it.</p>
      </div>`;
    })
    .join("")}`;
}

/* ---------- opportunity board ---------- */
function renderBoard() {
  const ctx = st.ctx!;
  const filters = [{ id: "all", label: "All" }, ...OPPORTUNITY_CATEGORIES.map((category) => ({ id: category.id, label: category.label }))];
  const rows = st.board.filter((row) => st.boardFilter === "all" || row.category === st.boardFilter);
  const header = `<div class="feed-scope" style="margin:0 0 10px">${filters
    .map((filter) => `<button type="button" class="${st.boardFilter === filter.id ? "selected" : ""}" data-board-filter="${filter.id}">${esc(filter.label)}</button>`)
    .join("")}</div>
    <div class="biz-toolbar"><button type="button" class="button-primary" data-desk-action="new-opportunity">Post an opportunity</button></div>`;
  if (!rows.length) {
    return `${header}${stateCard("Nothing on the board yet", "Jobs, apprenticeships, scholarships, skills, services, volunteering and requests for help are shared here.")}`;
  }
  return `${header}${rows
    .map(
      (row) => `<div class="settings-card">
      <div class="biz-row">
        <div class="biz-row-main"><strong>${esc(row.title)}</strong><small>${esc(opportunityLabel(row.category))} · ${esc(nameOf(row.author_id))} · ${timeAgo(row.created_at)}</small></div>
        <span class="biz-badge ${row.status === "closed" ? "" : "ok"}">${row.status === "closed" ? "Closed" : "Open"}</span>
      </div>
      <p class="map-detail-text">${esc(row.body)}</p>
      ${row.location_label ? `<p class="tiny-note">Where: ${esc(row.location_label)}</p>` : ""}
      ${row.contact_note ? `<p class="tiny-note">How to apply: ${esc(row.contact_note)}</p>` : ""}
      ${row.author_id === ctx.userId && row.status === "open" ? `<div class="biz-toolbar"><button type="button" class="button-secondary" data-desk-action="close-opportunity" data-id="${row.id}">Mark closed</button></div>` : ""}
    </div>`,
    )
    .join("")}`;
}

/* ---------- wiring ---------- */
function wire() {
  const body = shell();
  if (!body) return;
  body.querySelectorAll<HTMLElement>("[data-desk-action]").forEach((button) => {
    button.onclick = () => {
      const action = button.dataset["deskAction"]!;
      if (action === "new-notice") showNoticeForm("notice");
      else if (action === "new-alert") showNoticeForm("alert");
      else if (action === "retract-notice") void retractNotice(button.dataset["id"]!);
      else if (action === "new-issue") showIssueForm();
      else if (action === "advance-issue") showIssueStatus(button.dataset["id"]!, button.dataset["reference"] ?? "");
      else if (action === "new-poll") showPollForm();
      else if (action === "vote") void vote(button.dataset["poll"]!, button.dataset["option"]!);
      else if (action === "new-opportunity") showOpportunityForm();
      else if (action === "close-opportunity") void closeOpportunity(button.dataset["id"]!);
    };
  });
  body.querySelectorAll<HTMLElement>("[data-board-filter]").forEach((button) => {
    button.onclick = () => {
      st.boardFilter = button.dataset["boardFilter"]!;
      render();
    };
  });
}

/* ---------- actions ---------- */
function showNoticeForm(kind: "notice" | "alert") {
  const ctx = st.ctx!;
  if (kind === "alert" && !ctx.isMod) return toast("Only moderators can send alerts.");
  openModal(
    `<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">${kind === "alert" ? "COMMUNITY ALERT" : "STREET INFORMATION"}</p><h2>${kind === "alert" ? "Send an alert" : "Share an update"}</h2>
     <p>${kind === "alert" ? "Alerts are for flooding, road closures, outages and safety notices." : "Post information for your street. It stays on the board instead of scrolling away with the feed."}</p>
     <form id="noticeForm">
       <div class="modal-field"><label for="noticeTitle">TITLE</label><input id="noticeTitle" maxlength="120" required placeholder="e.g. Water off on Saturday" /></div>
       <div class="modal-field"><label for="noticeBody">DETAILS</label><textarea id="noticeBody" maxlength="2000" required placeholder="What neighbours need to know"></textarea></div>
       <div class="modal-field"><label for="noticeSeverity">SEVERITY</label><select id="noticeSeverity"><option value="info">Information</option><option value="warning">Warning</option><option value="critical">Critical</option></select></div>
       <div class="modal-field"><label for="noticeDays">STAYS VISIBLE FOR (DAYS)</label><input id="noticeDays" type="number" min="1" max="30" value="7" /></div>
       <p class="modal-note">${ctx.isMod ? "This is posted as an official community notice by a moderator, not as a government announcement." : "This is shared by you as a neighbour. It is not an official announcement."}</p>
       <div class="modal-actions"><button class="button-primary" type="submit">Publish</button></div>
     </form>`,
    () => {
      $<HTMLFormElement>("noticeForm").onsubmit = async (event) => {
        event.preventDefault();
        const days = Math.min(30, Math.max(1, Number($<HTMLInputElement>("noticeDays").value) || 7));
        const { error } = await db.from("community_notices").insert({
          community_id: ctx.communityId,
          kind,
          severity: $<HTMLSelectElement>("noticeSeverity").value,
          title: $<HTMLInputElement>("noticeTitle").value.trim(),
          body: $<HTMLTextAreaElement>("noticeBody").value.trim(),
          official: ctx.isMod,
          expires_at: new Date(Date.now() + days * 86_400_000).toISOString(),
        });
        if (error) return toast(error.message);
        $("modalBackdrop").classList.add("hidden");
        toast(kind === "alert" ? "Alert sent to the street." : "Update shared with the street.");
        await loadAll();
        await refreshCommunityStrip(ctx);
      };
    },
  );
}

async function retractNotice(id: string) {
  if (!(await confirmAction("Retract notice", "The notice stays in the record but stops showing on the street board.", "Retract"))) return;
  const { error } = await db.from("community_notices").update({ retracted_at: new Date().toISOString() }).eq("id", id);
  if (error) return toast(error.message);
  toast("Notice retracted.");
  await loadAll();
}

function showIssueForm() {
  const ctx = st.ctx!;
  openModal(
    `<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">COMMUNITY PROBLEM SOLVER</p><h2>Report a problem</h2>
     <p>The database gives every report a reference number. Moderators move it from submitted to acknowledged, in progress and resolved.</p>
     <form id="issueForm">
       <div class="modal-field"><label for="issueCategory">WHAT IS THE PROBLEM?</label><select id="issueCategory">${ISSUE_CATEGORIES.map((category) => `<option value="${category.id}">${category.label}</option>`).join("")}</select></div>
       <div class="modal-field"><label for="issueBody">DESCRIBE IT</label><textarea id="issueBody" maxlength="1500" required placeholder="What is wrong, and how long has it been like this?"></textarea></div>
       <div class="modal-field"><label for="issueLocation">NEAREST LANDMARK</label><input id="issueLocation" maxlength="160" required placeholder="e.g. beside the primary school gate" /></div>
       <div class="modal-field"><label for="issuePhoto">PHOTO (OPTIONAL)</label><input id="issuePhoto" type="file" accept="image/jpeg,image/png,image/webp" /></div>
       <p class="modal-note">Do not include anyone's home address or private details. Your name is attached to the report.</p>
       <div class="modal-actions"><button class="button-primary" type="submit">Submit report</button></div>
     </form>`,
    () => {
      $<HTMLFormElement>("issueForm").onsubmit = async (event) => {
        event.preventDefault();
        const category = $<HTMLSelectElement>("issueCategory").value;
        const body = $<HTMLTextAreaElement>("issueBody").value.trim();
        const location = $<HTMLInputElement>("issueLocation").value.trim();
        const button = (event.target as HTMLFormElement).querySelector<HTMLButtonElement>("button[type=submit]");
        if (button) {
          button.disabled = true;
          button.textContent = "Sending…";
        }
        const { data, error } = (await db
          .from("posts")
          .insert({ community_id: ctx.communityId, category, body, location_label: location })
          .select("id,issue_reference")
          .single()) as { data: { id: string; issue_reference: string | null } | null; error: { message: string } | null };
        if (error) {
          if (button) {
            button.disabled = false;
            button.textContent = "Submit report";
          }
          return toast(error.message);
        }
        const file = $<HTMLInputElement>("issuePhoto").files?.[0] ?? null;
        if (file && data) {
          if (file.size > 8 * 1024 * 1024) toast("The photo is larger than 8 MB, so the report was sent without it.");
          else {
            const path = `${ctx.communityId}/${crypto.randomUUID()}.${file.name.split(".").pop() ?? "jpg"}`;
            const upload = await uploadMedia("post-media", path, file, { contentType: file.type });
            if (upload.url) await db.from("posts").update({ media_path: upload.url }).eq("id", data.id);
          }
        }
        $("modalBackdrop").classList.add("hidden");
        toast(data?.issue_reference ? `Report sent · ${data.issue_reference}` : "Report sent.");
        await loadAll();
        await refreshCommunityStrip(ctx);
      };
    },
  );
}

function showIssueStatus(id: string, reference: string) {
  openModal(
    `<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">${esc(reference)}</p><h2>Update this report</h2>
     <form id="issueStatusForm"><div class="modal-field"><label for="issueStatus">STATUS</label><select id="issueStatus">${ISSUE_STATUSES.map((status) => `<option value="${status.id}">${status.label}</option>`).join("")}</select></div>
     <p class="modal-note">The reference and its history stay with the report. Only moderators can change this.</p>
     <div class="modal-actions"><button class="button-primary" type="submit">Save status</button></div></form>`,
    () => {
      $<HTMLFormElement>("issueStatusForm").onsubmit = async (event) => {
        event.preventDefault();
        const { error } = await db.from("posts").update({ issue_status: $<HTMLSelectElement>("issueStatus").value }).eq("id", id);
        if (error) return toast(error.message);
        $("modalBackdrop").classList.add("hidden");
        toast("Report updated.");
        await loadAll();
      };
    },
  );
}

function showPollForm() {
  const ctx = st.ctx!;
  openModal(
    `<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">COMMUNITY VOICE</p><h2>Start a poll</h2>
     <p>One vote per neighbour. Everyone can see the running result.</p>
     <form id="pollForm">
       <div class="modal-field"><label for="pollQuestion">QUESTION</label><input id="pollQuestion" maxlength="200" required placeholder="e.g. Should we repair the gate this month?" /></div>
       <div class="modal-field"><label for="pollOptions">OPTIONS (ONE PER LINE, 2-6)</label><textarea id="pollOptions" required placeholder="Yes&#10;No&#10;Not sure"></textarea></div>
       <div class="modal-field"><label for="pollDays">CLOSES AFTER (DAYS, BLANK FOR NEVER)</label><input id="pollDays" type="number" min="1" max="60" /></div>
       <div class="modal-actions"><button class="button-primary" type="submit">Start poll</button></div>
     </form>`,
    () => {
      $<HTMLFormElement>("pollForm").onsubmit = async (event) => {
        event.preventDefault();
        const options = $<HTMLTextAreaElement>("pollOptions")
          .value.split("\n")
          .map((line) => line.trim())
          .filter(Boolean);
        if (options.length < 2) return toast("Add at least two options, one per line.");
        const days = Number($<HTMLInputElement>("pollDays").value);
        const closes = days > 0 ? new Date(Date.now() + Math.min(60, days) * 86_400_000).toISOString() : null;
        const { error } = await db.rpc("create_poll", {
          _community: ctx.communityId,
          _question: $<HTMLInputElement>("pollQuestion").value.trim(),
          _options: options,
          _resident_only: true,
          _closes_at: closes,
        });
        if (error) return toast(error.message);
        $("modalBackdrop").classList.add("hidden");
        toast("Poll started.");
        await loadAll();
        await refreshCommunityStrip(ctx);
      };
    },
  );
}

async function vote(pollId: string, optionId: string) {
  const ctx = st.ctx!;
  const poll = st.polls.find((row) => row.id === pollId);
  const current = poll?.poll_votes.find((row) => row.user_id === ctx.userId)?.option_id ?? null;
  const { error: deleteError } = await db.from("poll_votes").delete().eq("poll_id", pollId).eq("user_id", ctx.userId);
  if (deleteError) return toast(deleteError.message);
  if (current === optionId) {
    toast("Vote withdrawn.");
    await loadAll();
    return;
  }
  const { error } = await db.from("poll_votes").insert({ poll_id: pollId, option_id: optionId });
  if (error) return toast(error.message);
  await loadAll();
}

function showOpportunityForm() {
  const ctx = st.ctx!;
  openModal(
    `<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">OPPORTUNITY BOARD</p><h2>Post an opportunity</h2>
     <form id="opportunityForm">
       <div class="modal-field"><label for="opportunityCategory">TYPE</label><select id="opportunityCategory">${OPPORTUNITY_CATEGORIES.map((category) => `<option value="${category.id}">${category.label}</option>`).join("")}</select></div>
       <div class="modal-field"><label for="opportunityTitle">TITLE</label><input id="opportunityTitle" maxlength="120" required placeholder="e.g. Shop assistant needed at weekends" /></div>
       <div class="modal-field"><label for="opportunityBody">DETAILS</label><textarea id="opportunityBody" maxlength="2000" required placeholder="What is involved, what it pays, what you need"></textarea></div>
       <div class="modal-field"><label for="opportunityLocation">WHERE</label><input id="opportunityLocation" maxlength="160" placeholder="e.g. Etembe Street" /></div>
       <div class="modal-field"><label for="opportunityContact">HOW TO APPLY</label><input id="opportunityContact" maxlength="200" placeholder="e.g. Ask for Mama Ngozi at the shop" /></div>
       <p class="modal-note">Do not post another person's phone number without their permission.</p>
       <div class="modal-actions"><button class="button-primary" type="submit">Post to the board</button></div>
     </form>`,
    () => {
      $<HTMLFormElement>("opportunityForm").onsubmit = async (event) => {
        event.preventDefault();
        const { error } = await db.from("opportunity_posts").insert({
          community_id: ctx.communityId,
          category: $<HTMLSelectElement>("opportunityCategory").value,
          title: $<HTMLInputElement>("opportunityTitle").value.trim(),
          body: $<HTMLTextAreaElement>("opportunityBody").value.trim(),
          location_label: $<HTMLInputElement>("opportunityLocation").value.trim(),
          contact_note: $<HTMLInputElement>("opportunityContact").value.trim(),
        });
        if (error) return toast(error.message);
        $("modalBackdrop").classList.add("hidden");
        toast("Posted to the board.");
        await loadAll();
      };
    },
  );
}

async function closeOpportunity(id: string) {
  if (!(await confirmAction("Close this opportunity", "It stays on the board marked closed so people who saw it know it has been filled.", "Close it"))) return;
  const { error } = await db.from("opportunity_posts").update({ status: "closed" }).eq("id", id);
  if (error) return toast(error.message);
  toast("Marked closed.");
  await loadAll();
}

/* ---------- public surface ---------- */
export async function refreshCommunityStrip(ctx: Context) {
  st.ctx = ctx;
  const highlight = $("deskHighlight");
  const badge = $("deskBadge");
  if (!ctx.communityId) {
    if (highlight) highlight.textContent = "Join your street to see notices, reports and polls.";
    if (badge) badge.textContent = "—";
    return;
  }
  const [notices, issues, polls, board] = await Promise.all([
    db.from("community_notices").select("id", { count: "exact", head: true }).eq("community_id", ctx.communityId).is("retracted_at", null),
    db.from("posts").select("id", { count: "exact", head: true }).eq("community_id", ctx.communityId).not("issue_reference", "is", null).neq("issue_status", "resolved"),
    db.from("community_polls").select("id", { count: "exact", head: true }).eq("community_id", ctx.communityId),
    db.from("opportunity_posts").select("id", { count: "exact", head: true }).eq("community_id", ctx.communityId).eq("status", "open"),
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
    `${board.count ?? 0} ${board.count === 1 ? "opportunity" : "opportunities"}`,
  ];
  if (highlight) highlight.textContent = parts.join(" · ");
  if (badge) badge.textContent = String(notices.count ?? 0);
}

export async function openCommunityDesk(ctx: Context, tab?: Tab) {
  st.ctx = ctx;
  if (tab) st.tab = tab;
  st.open = true;
  $("communityScreen")?.classList.remove("hidden");
  subscribeDesk();
  await loadAll();
}

export function closeCommunityDesk() {
  st.open = false;
  unsubscribeDesk();
  $("communityScreen")?.classList.add("hidden");
}

export function mountCommunityDesk() {
  $("communityClose")?.addEventListener("click", closeCommunityDesk);
  const strip = $("communityStrip");
  strip?.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLElement>("[data-desk]");
    /* Always open: if the street context has not loaded yet the desk shows a
       "choose your street" card instead of a tap that does nothing. */
    const ctx: Context = st.ctx ?? { userId: "", communityId: null, communityName: "", isMod: false };
    void openCommunityDesk(ctx, (button?.dataset["desk"] as Tab | undefined) ?? "notices");
  });
  strip?.querySelectorAll<HTMLElement>("[data-desk]").forEach((button) => {
    button.setAttribute("aria-controls", "communityScreen");
  });
}
