import { supabase } from "@/integrations/supabase/client";
import { db } from "@/integrations/supabase/db";
import { CATEGORIES, POST_STATUSES, POST_TYPES, categoryLabel, filterPosts, postTypeLabel, statusLabel, type FeedPost } from "./feed";
import { $, avatarClass, closeModal, confirmAction, esc, fmt, initials, money, openModal, toast } from "./ui";
import { mountBusiness, openBusiness, showPublicCatalogue } from "./business";
import { loadVerification, renderVerification } from "./verification";
import { closeAdmin, openAdmin } from "./admin";
import { closeCommunityDesk, mountCommunityDesk, refreshCommunityStrip } from "./community";
import { mediaUrls, removeMedia, uploadMedia } from "./storage";
import { ensureProfileForOAuthUser, logActivity, signInWithEmail, signInWithGoogle, signUpWithEmail } from "@/lib/auth";
import { prepareProfilePhoto, uploadToCloudinary } from "@/lib/cloudinary";
import { followGroup, listFollowedGroups, listGroups, placeLabel, type Group } from "@/lib/groups";
import { closeGroups, initGroups, openGroups } from "./groups";
import { hydrateWallet, initWallet } from "./wallet";
import { closeJitsiCall, createCallSession, openJitsiCall, updateCallStatus, type CallSession } from "./calls";

type Community = { id: string; name: string; kind: string; area: string; status: string };
type Comment = { id: string; post_id: string; parent_id: string | null; author_id: string; body: string; created_at: string; edited_at?: string | null };
type Post = FeedPost & {
  community_id: string;
  media_path: string | null;
  video_url: string | null;
  edited_at: string | null;
  location_label: string | null;
  issue_type: string | null;
  post_type: string | null;
  status: string;
  price: number | string | null;
  issue_reference: string | null;
  issue_status: string;
};
type MemberRow = { user_id: string; last_read_at: string | null; role?: string; status?: string };
type Conversation = {
  id: string; community_id: string | null; kind: "community" | "direct"; title: string; category: string;
  description?: string; join_mode?: string; pinned_message_id?: string | null;
  created_by: string; created_at: string; conversation_members: MemberRow[];
};
type ChatMessage = {
  id: string; conversation_id: string; sender_id: string; body: string; reply_to: string | null;
  attachment_path: string | null; attachment_kind: "image" | "voice" | null; created_at: string;
  edited_at?: string | null;
  reactions: { user_id: string; reaction: string }[]; mediaUrl?: string | undefined;
};
type Profile = {
  id: string; display_name: string; community_id: string | null; username: string | null;
  bio: string; avatar_path: string | null; avatar_url: string | null; phone: string | null;
  phone_verified: boolean; address_verified: boolean; identity_verified: boolean;
  nearby_opt_in: boolean; allow_dm: boolean; phone_public: boolean;
};
type Notification = { id: string; kind: string; title: string; body: string; link: string; read_at: string | null; created_at: string };
type PublicProfile = {
  id: string; display_name: string | null; username: string | null; bio: string | null;
  avatar_path: string | null; community_id: string | null; community_name: string | null;
  phone: string | null; phone_verified: boolean; address_verified: boolean;
  identity_verified: boolean; created_at?: string | null;
};
type Neighbour = { id: string; display_name: string | null; username: string | null; bio: string | null; community_name: string | null };
type BusinessFollow = { business_id: string; name: string; owner_id: string };

const st = {
  userId: "" as string,
  email: "",
  name: "",
  username: "",
  profile: null as Profile | null,
  communityId: null as string | null,
  communities: [] as Community[],
  follows: [] as Community[],
  groups: [] as Group[],
  posts: [] as Post[],
  media: new Map<string, string>(),
  saved: new Set<string>(),
  openComments: new Set<string>(),
  comments: new Map<string, Comment[]>(),
  names: new Map<string, string>(),
  filter: "all",
  search: "",
  scope: "street" as "street" | "following",
  page: 20,
  hasMore: false,
  conversations: [] as Conversation[],
  activeConversation: null as string | null,
  messages: [] as ChatMessage[],
  chatFilter: "all",
  chatSearch: "",
  messageSearch: "",
  replyTo: null as string | null,
  blocked: [] as string[],
  notifications: [] as Notification[],
  savedPosts: [] as Post[],
  commentReactions: new Map<string, { user_id: string; reaction: string }[]>(),
  neighbours: [] as Neighbour[],
  businessFollows: [] as BusinessFollow[],
  typing: [] as string[],
  messagesHasMore: false,
  messagesLoadingOlder: false,
  sending: false,
  isMod: false,
  isAdmin: false,
  businessId: null as string | null,
  businessState: "",
};
let messageChannel: ReturnType<typeof supabase.channel> | null = null;
let typingChannel: ReturnType<typeof supabase.channel> | null = null;
let feedChannel: ReturnType<typeof supabase.channel> | null = null;
let feedTimer: ReturnType<typeof setTimeout> | undefined;
let typingClear: ReturnType<typeof setTimeout> | undefined;
let typingSentAt = 0;
let recorder: MediaRecorder | null = null;
let mapMounted = false;
const MESSAGE_PAGE = 100;

const GOOGLE_SVG = '<svg width="18" height="18" aria-hidden="true" viewBox="0 0 24 24"><path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"/><path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"/><path fill="#FBBC05" d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"/><path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"/></svg>';

function switchTab(name: string) {
  document.querySelectorAll<HTMLElement>(".nav-item").forEach((i) => i.classList.toggle("active", i.dataset["tab"] === name));
  document.querySelectorAll<HTMLElement>("[data-drawer-tab]").forEach((i) => i.classList.toggle("active", i.dataset["drawerTab"] === name));
  const section = document.getElementById("topbarSection");
  if (section) section.textContent = name.charAt(0).toUpperCase() + name.slice(1);
  document.querySelectorAll<HTMLElement>(".view").forEach((v) => v.classList.toggle("active", v.id === `view-${name}`));
  if (name === "chat" && st.userId) void loadConversations();
  if (name === "map") {
    void mountMap();
    window.dispatchEvent(new CustomEvent("my-street:map-visible", { detail: st.communityId }));
  }
  if (name === "profile") void refreshProfileExtras();
  window.scrollTo(0, 0);
}
const current = () => st.communities.find((c) => c.id === st.communityId) ?? null;

async function mountMap() {
  const root = document.getElementById("etembeMapRoot");
  if (!root) return;
  if (mapMounted) {
    window.dispatchEvent(new CustomEvent("my-street:map-visible", { detail: st.communityId }));
    return;
  }
  mapMounted = true;
  const [{ createRoot }, react, mod] = await Promise.all([
    import("react-dom/client"),
    import("react"),
    import("@/components/EtembeMap"),
  ]);
  createRoot(root).render(react.createElement(mod.default));
  /* The first map-visible event fires before React has mounted the map, so
     repeat it once the canvas exists and the panel has its final height. */
  window.setTimeout(() => window.dispatchEvent(new CustomEvent("my-street:map-visible", { detail: st.communityId })), 500);
}

/* ---------- Auth ---------- */
function showAuth(mode: "signin" | "signup" = "signin") {
  const up = mode === "signup";
  openModal(`<p class="eyebrow">WELCOME TO MY STREET</p><h2>${up ? "Create your account" : "Sign in"}</h2><p>One street, one people. Your street has its own internet.</p>
  <button class="google-button" id="googleBtn" type="button">${GOOGLE_SVG}Continue with Google</button>
  <div class="auth-divider">OR</div>
  <form id="authForm">${up ? '<div class="modal-field"><label for="authName">YOUR NAME</label><input id="authName" maxlength="40" autocomplete="name" required /></div><div class="modal-field"><label for="authUsername">USERNAME</label><input id="authUsername" maxlength="20" pattern="[a-z0-9_]{3,20}" placeholder="e.g. etembe_peter" autocomplete="username" autocapitalize="none" required /></div>' : ""}
  <div class="modal-field"><label for="authEmail">EMAIL</label><input id="authEmail" type="email" autocomplete="email" required /></div>
  <div class="modal-field"><label for="authPassword">PASSWORD</label><input id="authPassword" type="password" minlength="6" autocomplete="${up ? "new-password" : "current-password"}" required /></div>
  <div class="modal-actions"><button class="button-secondary" type="button" id="authSwitch">${up ? "I have an account" : "Create account"}</button><button class="button-primary" type="submit">${up ? "Sign up" : "Sign in"}</button></div></form>`, () => {
    $("authSwitch").onclick = () => showAuth(up ? "signin" : "signup");
    $("googleBtn").onclick = async () => {
      const result = await signInWithGoogle();
      if (result.error) toast(result.error.message);
    };
    $<HTMLFormElement>("authForm").onsubmit = async (e) => {
      e.preventDefault();
      const email = $<HTMLInputElement>("authEmail").value.trim();
      const password = $<HTMLInputElement>("authPassword").value;
      const submit = $("authForm").querySelector<HTMLButtonElement>('button[type="submit"]');
      if (submit) { submit.disabled = true; submit.textContent = up ? "Signing up…" : "Signing in…"; }
      try {
        if (up) {
          const { needsEmailConfirmation } = await signUpWithEmail(email, password, $<HTMLInputElement>("authUsername").value, $<HTMLInputElement>("authName").value.trim());
          if (needsEmailConfirmation) {
            openModal(`<p class="eyebrow">ALMOST THERE</p><h2>Check your email</h2><p>We sent a confirmation link to ${esc(email)}. Open it to finish signing up.</p><div class="modal-actions"><button class="button-primary" id="backToSignIn">Back to sign in</button></div>`, () => { $("backToSignIn").onclick = () => showAuth("signin"); }, true);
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
        if (submit) { submit.disabled = false; submit.textContent = up ? "Sign up" : "Sign in"; }
      }
    };
  }, true);
}

/* ---------- Community ---------- */
async function loadCommunities() {
  const { data: mem } = await supabase.from("memberships").select("community_id");
  const ids = (mem ?? []).map((m) => m.community_id);
  const { data: follows } = await db.from("community_follows").select("community_id");
  const followIds = ((follows ?? []) as { community_id: string }[]).map((row) => row.community_id);
  const all = [...new Set([...ids, ...followIds])];
  if (!all.length) {
    st.communities = [];
    st.follows = [];
    return;
  }
  const { data } = await supabase.from("communities").select("id,name,kind,area,status").in("id", all);
  const rows = (data ?? []) as Community[];
  st.communities = rows.filter((c) => ids.includes(c.id));
  st.follows = rows.filter((c) => followIds.includes(c.id) && !ids.includes(c.id));
}
async function setCurrent(id: string) {
  st.communityId = id;
  await supabase.from("profiles").update({ community_id: id }).eq("id", st.userId);
  renderTop();
  renderProfile();
  subscribeToFeed();
  await loadFeed(true);
  if (st.userId) await Promise.all([loadConversations(), loadBlocked(), loadFollows()]);
  window.dispatchEvent(new CustomEvent("my-street:community-changed", { detail: st.communityId }));
  void refreshCommunityStrip({ userId: st.userId, communityId: st.communityId, communityName: current()?.name ?? "", isMod: st.isMod });
}
async function joinCommunity(c: Community) {
  const { error } = await supabase.from("memberships").insert({ community_id: c.id });
  if (error && !error.message.includes("duplicate")) return toast("Couldn't join. Please try again.");
  await db.from("community_follows").insert({ community_id: c.id }).then(() => undefined, () => undefined);
  await loadCommunities();
  await setCurrent(c.id);
  closeModal();
  toast(`Welcome to ${c.name}.`);
}
async function followCommunity(c: Community, follow: boolean) {
  const { error } = follow
    ? await db.from("community_follows").insert({ community_id: c.id })
    : await db.from("community_follows").delete().eq("community_id", c.id);
  if (error) return toast("Couldn't update your follows.");
  await loadCommunities();
  await loadFollows();
  await loadFeed(true);
  toast(follow ? `Following ${c.name}.` : `Stopped following ${c.name}.`);
}
async function loadFollows() {
  $("followList").innerHTML = st.follows.length
    ? st.follows.map((c) => `<div class="community-row"><span><strong>${esc(c.name)}</strong><small>${esc(c.kind)}${c.area ? " · " + esc(c.area) : ""}</small></span><button class="connect-button" data-unfollow="${c.id}">Unfollow</button></div>`).join("")
    : '<p class="tiny-note">You are not following other communities.</p>';
}
/* ---------- Communities (existing streets, kept for chat and discovery) ---------- */
function showCommunityPicker(locked = false) {
  openModal(`${locked ? "" : '<button class="modal-close" aria-label="Close">×</button>'}<p class="eyebrow">YOUR COMMUNITY</p><h2>Find your street</h2><p>Search for a street, estate, village, layout or landmark near you.</p>
  <div class="modal-field"><label for="communitySearch">SEARCH</label><input id="communitySearch" placeholder="e.g. Etembe Street" autocomplete="off" /></div>
  <div id="communityResults"></div>
  <p class="modal-note">Can't find it? <button class="text-action" id="requestCommunity" type="button">Create a group</button></p>`, () => {
    const input = $<HTMLInputElement>("communitySearch");
    let timer: ReturnType<typeof setTimeout>;
    const run = async () => {
      const q = input.value.trim();
      const box = $("communityResults");
      if (q.length < 2) { box.innerHTML = '<p class="tiny-note">Type at least 2 letters.</p>'; return; }
      const safe = q.replace(/[%_,()]/g, " ");
      const { data, error } = await supabase.from("communities").select("id,name,kind,area,status").or(`name.ilike.%${safe}%,area.ilike.%${safe}%`).limit(20);
      if (error) { box.innerHTML = '<p class="tiny-note">Search failed. Try again.</p>'; return; }
      const rows = (data ?? []) as Community[];
      const isMember = (id: string) => st.communities.some((m) => m.id === id);
      const isFollowed = (id: string) => st.follows.some((m) => m.id === id) || isMember(id);
      box.innerHTML = rows.length ? rows.map((c, i) => `<div class="community-row"><span><strong>${esc(c.name)}</strong><small>${esc(c.kind)}${c.area ? " · " + esc(c.area) : ""} · ${c.status === "verified" ? "Verified" : "Not yet verified"}</small></span>
        ${isMember(c.id) ? '<span class="check-mark">✓</span>' : `<button class="connect-button" data-join="${i}">Join</button>`}
        <button class="connect-button" data-follow="${i}">${isFollowed(c.id) ? "Unfollow" : "Follow"}</button></div>`).join("") : '<p class="tiny-note">No communities match yet. Create a group for this place.</p>';
      box.querySelectorAll<HTMLElement>("[data-join]").forEach((b) => (b.onclick = () => { const r = rows[Number(b.dataset["join"])]; if (r) void joinCommunity(r); }));
      box.querySelectorAll<HTMLElement>("[data-follow]").forEach((b) => (b.onclick = () => { const r = rows[Number(b.dataset["follow"])]; if (r) void followCommunity(r, !isFollowed(r.id)); }));
    };
    input.oninput = () => { clearTimeout(timer); timer = setTimeout(run, 250); };
    run();
    $("requestCommunity").onclick = () => {
      closeModal();
      void openGroups("create");
    };
  }, locked);
}

/* ---------- Feed ---------- */
function feedCommunityIds(): string[] {
  if (st.scope === "street") return st.communityId ? [st.communityId] : [];
  const groupCommunities = st.groups
    .map((group) => group.community_id)
    .filter((id): id is string => Boolean(id));
  return [...new Set([...st.communities.map((c) => c.id), ...st.follows.map((c) => c.id), ...groupCommunities])];
}
function mapPost(p: Post & { reactions?: { user_id: string }[]; comments?: { id: string }[] }): Post {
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
    price: p.price === null || p.price === undefined ? null : Number(p.price),
    issue_reference: p.issue_reference ?? null,
    issue_status: p.issue_status ?? "submitted",
    likes: (p.reactions ?? []).length,
    liked: (p.reactions ?? []).some((r) => r.user_id === st.userId),
    commentCount: (p.comments ?? []).length,
  };
}

/** Search, category filter and paging all run in the database, not on the screen. */
async function loadFeed(reset = true, size?: number) {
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
    const clauses: string[] = [];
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
  } else {
    query = query.in("community_id", ids);
  }
  if (st.filter !== "all") query = query.eq("category", st.filter);
  const term = st.search.trim().replace(/[%,()*]/g, " ").slice(0, 60);
  if (term) query = query.ilike("body", `%${term}%`);
  /* Pinned official posts stay on top of the street feed, then the newest. */
  const { data, error } = await query
    .order("pinned_at", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false })
    .range(from, from + pageSize - 1);
  if (error) {
    toast("Couldn't load posts.");
    return;
  }
  const rows = (data ?? []) as unknown as (Post & { reactions: { user_id: string }[]; comments: { id: string }[] })[];
  const mapped = rows.map(mapPost);
  st.posts = reset ? mapped : [...st.posts, ...mapped];
  st.hasMore = rows.length === pageSize;
  await loadNames(st.posts.map((p) => p.author_id));
  await loadPostMedia(st.posts.map((p) => p.media_path).filter((path): path is string => Boolean(path)));
  renderFeed();
}

/** Every saved post, not only the page that happens to be loaded. */
async function loadSavedPosts() {
  if (!st.userId) return;
  const { data } = await supabase.from("saves").select("post_id");
  const ids = ((data ?? []) as { post_id: string }[]).map((row) => row.post_id);
  st.saved = new Set(ids);
  if (!ids.length) {
    st.savedPosts = [];
    renderSaved();
    return;
  }
  const { data: rows, error } = await supabase
    .from("posts")
    .select("*, reactions(user_id), comments(id)")
    .in("id", ids)
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) {
    renderSaved();
    return;
  }
  const mapped = ((rows ?? []) as unknown as (Post & { reactions: { user_id: string }[]; comments: { id: string }[] })[]).map(mapPost);
  await loadNames(mapped.map((p) => p.author_id));
  await loadPostMedia(mapped.map((p) => p.media_path).filter((path): path is string => Boolean(path)));
  st.savedPosts = mapped;
  renderSaved();
}

function subscribeToFeed() {
  if (feedChannel) {
    void supabase.removeChannel(feedChannel);
    feedChannel = null;
  }
  if (!st.communityId) return;
  feedChannel = supabase
    .channel(`feed-${st.communityId}-${crypto.randomUUID()}`)
    .on("postgres_changes", { event: "*", schema: "public", table: "posts" }, () => {
      clearTimeout(feedTimer);
      feedTimer = setTimeout(() => {
        void loadFeed(true, Math.max(st.page, st.posts.length || st.page));
      }, 600);
    })
    .on("postgres_changes", { event: "*", schema: "public", table: "comments" }, () => {
      clearTimeout(feedTimer);
      feedTimer = setTimeout(() => void refreshOpenComments(), 600);
    })
    .subscribe();
}

async function refreshOpenComments() {
  const open = [...st.openComments];
  if (!open.length) return;
  await Promise.all(open.map((id) => loadComments(id)));
  renderFeed();
}
async function loadPostMedia(paths: string[]) {
  const missing = paths.filter((path) => !st.media.has(path));
  if (!missing.length) return;
  const urls = await mediaUrls("post-media", missing, 3600);
  urls.forEach((url, path) => st.media.set(path, url));
}
async function loadNames(ids: string[]) {
  const missing = [...new Set(ids)].filter((i) => !st.names.has(i));
  if (!missing.length) return;
  const { data } = await supabase.from("profiles").select("*").in("id", missing);
  (data ?? []).forEach((p) => st.names.set(p.id, p.display_name || (p as { username?: string }).username || "Neighbour"));
}
const nameOf = (id: string) => (id === st.userId ? st.name || "You" : st.names.get(id) || "Neighbour");

function postHtml(p: Post) {
  const n = nameOf(p.author_id);
  const comments = st.openComments.has(p.id) ? commentsHtml(p.id) : "";
  const mediaUrl = p.media_path ? st.media.get(p.media_path) : undefined;
  const videoUrl = p.video_url || undefined;
  const mine = p.author_id === st.userId;
  return `<article class="post-card" data-post="${p.id}"><div class="post-head"><span class="avatar ${avatarClass(n)}" data-person="${p.author_id}">${esc(initials(n))}</span><span class="conversation-copy"><span class="conversation-topline"><span class="conversation-name" data-person="${p.author_id}">${esc(n)}${p.edited_at ? '<span class="post-edited">edited</span>' : ""}</span><span class="conversation-time">${fmt(p.created_at)}</span></span><span class="post-tag">${esc(categoryLabel(p.category))}</span>${p.post_type ? ` <span class="post-tag">${esc(postTypeLabel(p.post_type))}</span>` : ""}${p.price !== null ? ` <span class="post-tag">${esc(money(Number(p.price)))}</span>` : ""}${p.issue_reference ? ` <span class="post-tag">${esc(p.issue_reference)}</span>` : ""}${mine || p.status !== "open" ? ` <button type="button" class="post-tag post-status ${esc(p.status)}" data-act="status"${mine ? "" : " disabled"}>${esc(statusLabel(p.status))}</button>` : ""}${p.hidden ? ' <span class="post-tag">Hidden for review</span>' : ""}</span></div>
  <div class="post-body">${esc(p.body)}</div>
  ${videoUrl ? `<video class="post-media" src="${esc(videoUrl)}" controls preload="metadata" playsinline></video>` : ""}
  ${mediaUrl ? `<img class="post-media" src="${esc(mediaUrl)}" alt="Photo shared by ${esc(n)}" loading="lazy" />` : ""}
  <div class="post-actions"><button class="post-action ${p.liked ? "on" : ""}" data-act="like">♥ ${p.likes}</button><button class="post-action" data-act="comments">💬 ${p.commentCount}</button><button class="post-action ${st.saved.has(p.id) ? "on" : ""}" data-act="save">${st.saved.has(p.id) ? "Saved" : "Save"}</button><button class="post-action" data-act="share">Share</button>${mine ? '<button class="post-action" data-act="edit">Edit</button><button class="post-action" data-act="delete">Delete</button>' : '<button class="post-action" data-act="report">Report</button>'}</div>${comments}</article>`;
}
function commentsHtml(postId: string) {
  const list = st.comments.get(postId) ?? [];
  const top = list.filter((c) => !c.parent_id);
  const item = (c: Comment, reply: boolean) => {
    const reactions = st.commentReactions.get(c.id) ?? [];
    const chips = ["👍", "❤️", "😂"].map((reaction) => {
      const all = reactions.filter((r) => r.reaction === reaction);
      const mine = all.some((r) => r.user_id === st.userId);
      return `<button class="message-reaction ${mine ? "mine" : ""}" data-comment-react="${reaction}" data-comment="${c.id}">${reaction}${all.length ? ` ${all.length}` : ""}</button>`;
    }).join("");
    return `<div class="comment-item ${reply ? "reply" : ""}"><strong data-person="${c.author_id}">${esc(nameOf(c.author_id))}</strong>${esc(c.body)}${c.edited_at ? ' <span class="post-edited">edited</span>' : ""}
      <div class="comment-actions">${chips}<button class="post-action" data-reply="${c.id}">Reply</button>${c.author_id === st.userId ? `<button class="post-action" data-editcomment="${c.id}">Edit</button><button class="post-action" data-delcomment="${c.id}">Delete</button>` : ""}</div></div>`;
  };
  return `<div class="comment-list">${top.map((c) => item(c, false) + list.filter((r) => r.parent_id === c.id).map((r) => item(r, true)).join("")).join("") || '<p class="tiny-note">No comments yet.</p>'}
  <form class="comment-form" data-commentform="${postId}"><input maxlength="1000" placeholder="Write a comment..." aria-label="Write a comment" /><button class="button-primary small-button" type="submit">Send</button></form></div>`;
}
function renderFilters() {
  $("feedFilters").innerHTML = [["all", "All"], ...CATEGORIES.map((c) => [c.id, c.label])].map(([id, l]) => `<button class="discovery-tab ${st.filter === id ? "selected" : ""}" data-filter="${id}">${l}</button>`).join("");
}
function renderFeed() {
  const c = current();
  $("homeEyebrow").textContent = st.scope === "following" ? "COMMUNITIES YOU FOLLOW" : c ? c.name.toUpperCase() : "YOUR STREET";
  const list = filterPosts(st.posts, st.filter, st.search) as Post[];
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
  $("emptyFeedText").textContent = noGroups
    ? "Follow a state, an LGA or a street anywhere in Nigeria and its posts appear here."
    : refining
      ? "Try another filter or search."
      : st.scope === "following"
        ? "Follow another group to read more posts here."
        : "Be the first to share something with this group.";
  $("emptyFeedAction").textContent = noGroups ? "Find a group" : "Create a post";
  void renderFeedSuggestions();
}

/* With no groups followed the feed must offer real places to follow, never an
   empty screen and never sample posts. */
let suggestedGroups: Group[] | null = null;
async function renderFeedSuggestions() {
  const box = document.getElementById("emptyFeedGroups");
  if (!box) return;
  if (!st.userId || st.groups.length) {
    box.innerHTML = "";
    return;
  }
  if (!suggestedGroups) {
    try {
      suggestedGroups = await listGroups();
    } catch {
      suggestedGroups = [];
    }
  }
  const rows = suggestedGroups.slice(0, 5);
  box.innerHTML = rows.length
    ? `<p class="tiny-note" style="margin-top:10px">Groups to discover</p>${rows
        .map(
          (group) => `<div class="community-row"><span><strong>${esc(group.name)}</strong><small>${esc(placeLabel(group))} · ${group.members_count} ${group.members_count === 1 ? "follower" : "followers"}</small></span><button type="button" class="connect-button" data-suggest-follow="${esc(group.id)}">Follow</button></div>`,
        )
        .join("")}`
    : "";
}
async function loadComments(postId: string) {
  const { data } = await supabase.from("comments").select("*").eq("post_id", postId).order("created_at");
  const rows = (data ?? []) as Comment[];
  await loadNames(rows.map((r) => r.author_id));
  st.comments.set(postId, rows);
  if (rows.length) {
    const { data: reactions } = await db.from("comment_reactions").select("comment_id,user_id,reaction").in("comment_id", rows.map((r) => r.id));
    const grouped = new Map<string, { user_id: string; reaction: string }[]>();
    ((reactions ?? []) as { comment_id: string; user_id: string; reaction: string }[]).forEach((row) => {
      const list = grouped.get(row.comment_id) ?? [];
      list.push({ user_id: row.user_id, reaction: row.reaction });
      grouped.set(row.comment_id, list);
    });
    rows.forEach((row) => st.commentReactions.set(row.id, grouped.get(row.id) ?? []));
  }
  const p = st.posts.find((x) => x.id === postId);
  if (p) p.commentCount = rows.length;
}
type PostTarget = { id: string; community_id: string; name: string };
async function showNewPost(groupId?: string) {
  let groups: Group[] = [];
  try {
    groups = await listFollowedGroups();
  } catch {
    return toast("Couldn't load your groups. Check your connection.");
  }
  st.groups = groups;
  /* A public post needs no group: it goes straight to your current street. */
  const targets: PostTarget[] = groups
    .filter((group): group is Group & { community_id: string } => Boolean(group.community_id))
    .map((group) => ({ id: group.id, community_id: group.community_id, name: `${group.name} · ${placeLabel(group)}` }));
  if (st.communityId && st.communities.some((c) => c.id === st.communityId)) {
    targets.unshift({ id: "", community_id: st.communityId, name: `${current()?.name ?? "Your street"} · Public post` });
  }
  if (!targets.length) {
    openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">GROUPS</p><h2>Follow a group first</h2><p>Posts go to a group you follow — your street, your LGA or your state. Following a group also puts its posts on your feed.</p><div class="modal-actions"><button class="button-primary" id="followFirstButton" type="button">Find a group</button></div>`, () => {
      $("followFirstButton").onclick = () => {
        closeModal();
        void openGroups("discover");
      };
    });
    return;
  }
  const chosen = targets.find((target) => target.id === groupId) ?? targets[0]!;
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
    $<HTMLSelectElement>("postCategory").onchange = () => {
      const custom = $<HTMLSelectElement>("postCategory").value === "__custom";
      $("postCategoryCustomField").classList.toggle("hidden", !custom);
      if (custom) $<HTMLInputElement>("postCategoryCustom").focus();
    };
    $<HTMLFormElement>("postForm").onsubmit = async (e) => {
      e.preventDefault();
      const body = $<HTMLTextAreaElement>("postBody").value.trim();
      if (!body) return;
      const selected = targets.find((target) => target.id === $<HTMLSelectElement>("postGroup").value) ?? chosen;
      const categoryChoice = $<HTMLSelectElement>("postCategory").value;
      const category = categoryChoice === "__custom"
        ? ($<HTMLInputElement>("postCategoryCustom").value.trim().slice(0, 30) || "community")
        : categoryChoice;
      const button = $<HTMLButtonElement>("postSubmit");
      button.disabled = true;
      button.textContent = "Posting…";
      const priceValue = $<HTMLInputElement>("postPrice").value.trim();
      const price = priceValue ? Number(priceValue.replace(/[^0-9.]/g, "")) : null;
      const { data, error } = await db
        .from("posts")
        .insert({
          community_id: selected.community_id,
          group_id: selected.id || null,
          category,
          body,
          post_type: $<HTMLSelectElement>("postType").value || null,
          price: price !== null && Number.isFinite(price) ? price : null,
        })
        .select("id")
        .single();
      if (error || !data) {
        button.disabled = false;
        button.textContent = "Post";
        return toast("Couldn't post. Please try again.");
      }
      /* Every photo and video goes to Cloudinary; only the secure_url is saved. */
      const file = $<HTMLInputElement>("postImage").files?.[0] ?? null;
      if (file) {
        const isVideo = file.type.startsWith("video/");
        const limit = isVideo ? 100 * 1024 * 1024 : 10 * 1024 * 1024;
        if (file.size > limit) {
          toast(`That file is larger than ${isVideo ? "100 MB" : "10 MB"}, so the post was shared without it.`);
        } else {
          const postId = (data as { id: string }).id;
          const extension = file.name.split(".").pop()?.replace(/[^a-z0-9]/gi, "") || (isVideo ? "mp4" : "jpg");
          const path = `${selected.community_id}/${postId}/${crypto.randomUUID()}.${extension}`;
          const upload = await uploadMedia("post-media", path, file, { contentType: file.type });
          if (upload.error || !upload.url) {
            toast("The file could not be uploaded. The post was shared without it.");
          } else {
            await db
              .from("posts")
              .update(isVideo ? { video_url: upload.url } : { media_path: upload.url })
              .eq("id", postId);
            await db
              .from("post_media")
              .insert({
                post_id: postId,
                user_id: st.userId,
                storage_path: upload.url,
                media_type: isVideo ? "video" : "image",
              })
              .then(() => undefined, () => undefined);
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
function showEditPost(post: Post) {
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
    $<HTMLFormElement>("editPostForm").onsubmit = async (e) => {
      e.preventDefault();
      const body = $<HTMLTextAreaElement>("editPostBody").value.trim();
      if (!body) return;
      const priceValue = $<HTMLInputElement>("editPostPrice").value.trim();
      const price = priceValue ? Number(priceValue.replace(/[^0-9.]/g, "")) : null;
      const { error } = await db
        .from("posts")
        .update({ body, status: $<HTMLSelectElement>("editPostStatus").value, price: price !== null && Number.isFinite(price) ? price : null })
        .eq("id", post.id);
      if (error) return toast(error.message);
      /* Same Cloudinary path as a new post: only the secure_url is stored. */
      const file = $<HTMLInputElement>("editPostImage").files?.[0] ?? null;
      if (file) {
        const isVideo = file.type.startsWith("video/");
        const extension = file.name.split(".").pop()?.replace(/[^a-z0-9]/gi, "") || (isVideo ? "mp4" : "jpg");
        const path = `${post.community_id}/${post.id}/${crypto.randomUUID()}.${extension}`;
        const upload = await uploadMedia("post-media", path, file, { contentType: file.type });
        if (upload.error || !upload.url) toast("The file could not be uploaded.");
        else {
          await db
            .from("posts")
            .update(isVideo ? { video_url: upload.url } : { media_path: upload.url })
            .eq("id", post.id);
          if (!isVideo && post.media_path) await removeMedia("post-media", [post.media_path]);
        }
      }
      closeModal();
      toast("Post updated.");
      await loadFeed(true);
    };
  });
}
function showPostStatus(post: Post) {
  openModal(
    `<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">YOUR POST</p><h2>Update availability</h2>
     <p>Marking a post sold, fulfilled, resolved or closed tells neighbours it no longer needs an answer.</p>
     <form id="postStatusForm"><div class="modal-field"><label for="postStatusChoice">STATUS</label><select id="postStatusChoice">${POST_STATUSES.map((s) => `<option value="${s.id}"${s.id === post.status ? " selected" : ""}>${s.label}</option>`).join("")}</select></div>
     <div class="modal-actions"><button class="button-primary" type="submit">Save status</button></div></form>`,
    () => {
      $<HTMLFormElement>("postStatusForm").onsubmit = async (event) => {
        event.preventDefault();
        const { error } = await db.from("posts").update({ status: $<HTMLSelectElement>("postStatusChoice").value }).eq("id", post.id);
        if (error) return toast(error.message);
        closeModal();
        toast("Status updated.");
        await loadFeed(true);
      };
    },
  );
}

function showReport(target: { kind: "post" | "message" | "user" | "group" | "business"; id: string; label: string }) {
  const options = target.kind === "post" || target.kind === "message"
    ? ["Spam or scam", "Harassment or hate", "Shares private address", "False information", "Inappropriate content"]
    : target.kind === "group"
      ? ["Spam or scam", "Harassment or hate", "Impersonation", "Inappropriate content", "Unsafe group"]
      : target.kind === "business"
        ? ["Fake business", "Misleading products", "Scam", "Inappropriate content"]
        : ["Harassment or hate", "Impersonation", "Spam or scam", "Inappropriate content"];
  openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">KEEP IT SAFE</p><h2>Report ${esc(target.label)}</h2>
  <form id="reportForm"><div class="modal-field"><label for="reportReason">WHY?</label><select id="reportReason">${options.map((option) => `<option>${option}</option>`).join("")}</select></div>
  <div class="modal-field"><label for="reportDetail">ANYTHING ELSE? (OPTIONAL)</label><textarea id="reportDetail" maxlength="400" placeholder="Add a short description"></textarea></div>
  <p class="modal-note">Reports go to moderators only. The person you report is not told who reported them.</p>
  <div class="modal-actions"><button class="button-primary" type="submit">Send report</button></div></form>`, () => {
    $<HTMLFormElement>("reportForm").onsubmit = async (e) => {
      e.preventDefault();
      const reason = $<HTMLSelectElement>("reportReason").value;
      const detail = $<HTMLTextAreaElement>("reportDetail").value.trim();
      const { error } = await db.rpc("report_content", { _entity: target.kind, _entity_id: target.id, _reason: `${reason}${detail ? ` — ${detail}` : ""}`.slice(0, 300) });
      closeModal();
      toast(error ? (error.message.includes("duplicate") ? "You already reported this." : "Couldn't send report.") : "Thanks. Moderators will review it.");
    };
  });
}
async function onFeedClick(e: Event) {
  const t = e.target as HTMLElement;
  const card = t.closest<HTMLElement>("[data-post]");
  if (!card) return;
  const id = card.dataset["post"]!;
  const p = st.posts.find((x) => x.id === id);
  if (!p) return;
  const person = t.closest<HTMLElement>("[data-person]");
  if (person?.dataset["person"]) { void showPublicProfile(person.dataset["person"]); return; }
  const commentReact = t.closest<HTMLElement>("[data-comment-react]");
  if (commentReact) {
    await toggleCommentReaction(commentReact.dataset["comment"]!, commentReact.dataset["commentReact"]!);
    await loadComments(id);
    renderFeed();
    return;
  }
  const commentEdit = t.closest<HTMLElement>("[data-editcomment]");
  if (commentEdit) {
    const comment = (st.comments.get(id) ?? []).find((c) => c.id === commentEdit.dataset["editcomment"]);
    if (comment) showEditComment(comment, id);
    return;
  }
  const reply = t.closest<HTMLElement>("[data-reply]");
  if (reply) { const f = card.querySelector<HTMLFormElement>("[data-commentform]")!; f.dataset["parent"] = reply.dataset["reply"]; const i = f.querySelector("input")!; i.placeholder = "Write a reply..."; i.focus(); return; }
  const delc = t.closest<HTMLElement>("[data-delcomment]");
  if (delc) { await supabase.from("comments").delete().eq("id", delc.dataset["delcomment"]!); await loadComments(id); return renderFeed(); }
  const act = t.closest<HTMLElement>("[data-act]")?.dataset["act"];
  if (act === "status") { showPostStatus(p); return; }
  if (act === "like") {
    const { error } = p.liked ? await supabase.from("reactions").delete().eq("post_id", id).eq("user_id", st.userId) : await supabase.from("reactions").insert({ post_id: id });
    if (!error) { p.liked = !p.liked; p.likes += p.liked ? 1 : -1; renderFeed(); }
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
    if (st.openComments.has(id)) st.openComments.delete(id); else { st.openComments.add(id); await loadComments(id); }
    renderFeed();
  } else if (act === "share") {
    const text = `${p.body}\n\n— shared from My Street`;
    if (navigator.share) navigator.share({ text }).catch(() => {}); else { await navigator.clipboard?.writeText(text); toast("Copied to share."); }
  } else if (act === "report") showReport({ kind: "post", id, label: "post" });
  else if (act === "edit") showEditPost(p as Post);
  else if (act === "delete") {
    if (!(await confirmAction("Delete post", "This removes the post and its comments from your street.", "Delete"))) return;
    const { error } = await supabase.from("posts").delete().eq("id", id);
    if (!error) {
      if (p.media_path) await removeMedia("post-media", [p.media_path]);
      toast("Post deleted.");
      await loadFeed(true);
    }
  }
}
async function onFeedSubmit(e: Event) {
  const f = (e.target as HTMLElement).closest<HTMLFormElement>("[data-commentform]");
  if (!f) return;
  e.preventDefault();
  const input = f.querySelector("input")!;
  const body = input.value.trim();
  if (!body) return;
  const postId = f.dataset["commentform"]!;
  const { error } = await supabase.from("comments").insert({ post_id: postId, body, parent_id: f.dataset["parent"] || null });
  if (error) return toast("Couldn't send comment.");
  await loadComments(postId); renderFeed();
}

/* ---------- Chat ---------- */
const activeChat = () => st.conversations.find((c) => c.id === st.activeConversation) ?? null;
const memberOf = (c: Conversation) => c.conversation_members.find((m) => m.user_id === st.userId);
const joinedChat = (c: Conversation) => memberOf(c)?.status !== "pending" && Boolean(memberOf(c));
const pendingChat = (c: Conversation) => memberOf(c)?.status === "pending";
const isGroupAdmin = (c: Conversation) => ["admin", "moderator"].includes(memberOf(c)?.role ?? "") || st.isMod;
const isGroupCreator = (c: Conversation) => c.created_by === st.userId || st.isMod;
const otherMember = (c: Conversation) => c.conversation_members.find((m) => m.user_id !== st.userId)?.user_id ?? "";
function chatTitle(c: Conversation) { return c.kind === "direct" ? nameOf(otherMember(c)) : c.title; }
function chatSubtitle(c: Conversation) {
  if (c.kind === "direct") return "Personal message · shared community";
  const community = st.communities.find((x) => x.id === c.community_id)?.name ?? st.follows.find((x) => x.id === c.community_id)?.name ?? "Community";
  const role = memberOf(c)?.role;
  return `${community} · ${c.category}${role && role !== "member" ? ` · ${role}` : ""}`;
}
/* Calls are allowed only in personal chats and verified street groups. */
let callChannel: ReturnType<typeof supabase.channel> | null = null;
let activeCallId: string | null = null;
function communityOf(id: string | null) {
  return st.communities.find((x) => x.id === id) ?? st.follows.find((x) => x.id === id) ?? null;
}
function callAllowed(c: Conversation): boolean {
  if (c.kind === "direct") return true;
  const community = communityOf(c.community_id);
  return Boolean(community && community.kind === "street" && community.status === "verified");
}
function renderCallButtons(c: Conversation | null) {
  const allowed = Boolean(c && joinedChat(c) && callAllowed(c));
  $("callAudioButton").classList.toggle("hidden", !allowed);
  $("callVideoButton").classList.toggle("hidden", !allowed);
}
async function startCall(kind: "audio" | "video") {
  const c = activeChat();
  if (!c) return;
  if (!callAllowed(c)) return toast("Calling is available in personal chats and verified street groups only.");
  const direct = c.kind === "direct";
  const session = await createCallSession({
    call_type: kind,
    context_type: direct ? "dm" : "street",
    caller_id: st.userId,
    recipient_id: direct ? otherMember(c) : null,
    street_id: direct ? null : c.community_id,
  });
  if (!session) return toast("Couldn't start the call. Check your connection and try again.");
  activeCallId = session.id;
  const hangup = () => {
    void updateCallStatus(session.id, "ended");
    if (activeCallId === session.id) activeCallId = null;
  };
  try {
    await openJitsiCall({
      roomName: session.room_name,
      audioOnly: kind === "audio",
      displayName: st.name || "Neighbour",
      onHangup: hangup,
    });
  } catch {
    await updateCallStatus(session.id, "ended");
    activeCallId = null;
    return toast("The call could not open on this device.");
  }
  await updateCallStatus(session.id, "accepted");
  toast(direct ? `Calling ${chatTitle(c)}…` : "You joined the street call.");
}
function showIncomingCall(session: CallSession) {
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
            void updateCallStatus(session.id, "ended");
            if (activeCallId === session.id) activeCallId = null;
          },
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
  callChannel = supabase
    .channel(`calls-${st.userId}`)
    .on(
      "postgres_changes",
      { event: "INSERT", schema: "public", table: "call_sessions", filter: `recipient_id=eq.${st.userId}` },
      (payload) => {
        const session = payload.new as CallSession;
        if (!session?.room_name || session.caller_id === st.userId) return;
        void loadNames([session.caller_id]).then(() => showIncomingCall(session));
      },
    )
    .subscribe();
}
async function loadConversations() {
  if (!st.userId) return;
  const { data, error } = await supabase.from("conversations").select("*, conversation_members(*)").order("created_at", { ascending: false });
  if (error) { toast("Couldn't load chats."); return; }
  st.conversations = ((data ?? []) as unknown as Conversation[]).map((c) => ({
    ...c,
    conversation_members: (c.conversation_members ?? []).filter((m) => m.status !== "removed"),
  }));
  const ids = st.conversations.filter(joinedChat).map((c) => c.id);
  const latest = new Map<string, { body: string; attachment_kind: string | null; sender_id: string; created_at: string }>();
  const unread = new Map<string, number>();
  if (ids.length) {
    const { data: rows } = await supabase.from("messages").select("conversation_id,body,attachment_kind,sender_id,created_at").in("conversation_id", ids).order("created_at", { ascending: false }).limit(500);
    for (const m of rows ?? []) {
      if (!latest.has(m.conversation_id)) latest.set(m.conversation_id, m);
      const c = st.conversations.find((x) => x.id === m.conversation_id);
      const read = c?.conversation_members.find((x) => x.user_id === st.userId)?.last_read_at;
      if (m.sender_id !== st.userId && (!read || m.created_at > read)) unread.set(m.conversation_id, (unread.get(m.conversation_id) ?? 0) + 1);
    }
    await loadNames((rows ?? []).map((m) => m.sender_id));
  }
  await loadNames(st.conversations.flatMap((c) => c.conversation_members.map((m) => m.user_id)));
  renderChat(latest, unread);
}
function renderChat(
  latest = new Map<string, { body: string; attachment_kind: string | null; sender_id: string; created_at: string }>(),
  unread = new Map<string, number>(),
) {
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
    $<HTMLFormElement>("groupForm").onsubmit = async (e) => {
      e.preventDefault();
      const { data, error } = await db.rpc("create_community_conversation", {
        _name: $<HTMLInputElement>("groupName").value.trim(),
        _category: $<HTMLSelectElement>("groupCategory").value,
        _description: $<HTMLTextAreaElement>("groupDescription").value.trim(),
        _join_mode: $<HTMLSelectElement>("groupJoin").value,
      });
      if (error || !data) return toast(error?.message || "Couldn't create the group.");
      closeModal();
      await loadConversations();
      await openConversation(data as string);
    };
  });
}
function showDirectSearch() {
  openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">PERSONAL MESSAGE</p><h2>Find a neighbour</h2><p>Search by username, or by name for people who share one of your communities.</p>
  <div class="modal-field"><label for="neighbourSearch">USERNAME OR NAME</label><input id="neighbourSearch" minlength="2" autocomplete="off" /></div><div id="neighbourResults"><p class="tiny-note">Type at least 2 letters.</p></div>
  <p class="modal-note">Adults and minors cannot message each other. Blocking stops personal messages both ways.</p>`, () => {
    const input = $<HTMLInputElement>("neighbourSearch"); let timer: ReturnType<typeof setTimeout>;
    const startChat = async (id: string) => {
      const { data: conversationId, error } = await supabase.rpc("create_direct_conversation", { _other: id });
      if (error || !conversationId) return toast(error?.message || "Personal messages are unavailable.");
      closeModal(); await loadConversations(); await openConversation(conversationId as string);
    };
    const run = async () => {
      const q = input.value.trim(); if (q.length < 2) return;
      const box = $("neighbourResults");
      const [byName, byUsername] = await Promise.all([
        supabase.rpc("search_neighbours", { _query: q }),
        db.rpc("find_by_username", { _username: q }),
      ]);
      if (byName.error) { box.innerHTML = '<p class="tiny-note">Search failed. Try again.</p>'; return; }
      const rows = new Map<string, { id: string; display_name: string; username?: string }>();
      ((byName.data ?? []) as { id: string; display_name: string; username?: string }[]).forEach((row) => rows.set(row.id, row));
      ((byUsername.data ?? []) as { id: string; display_name: string; username?: string }[]).forEach((row) => rows.set(row.id, row));
      box.innerHTML = rows.size
        ? [...rows.values()].map((p) => `<div class="community-row"><span><strong>${esc(p.display_name || "Neighbour")}</strong><small>@${esc(p.username ?? "username")} · shares your community</small></span><button class="connect-button" data-neighbour="${p.id}">Message</button></div>`).join("")
        : '<p class="tiny-note">No neighbours match this search.</p>';
      box.querySelectorAll<HTMLElement>("[data-neighbour]").forEach((b) => (b.onclick = () => void startChat(b.dataset["neighbour"]!)));
    };
    input.oninput = () => { clearTimeout(timer); timer = setTimeout(run, 250); };
  });
}
async function openConversation(id: string) {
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
  st.activeConversation = id; st.replyTo = null; st.messageSearch = ""; st.typing = [];
  $<HTMLInputElement>("messageSearch").value = "";
  $("replyPreview").classList.add("hidden");
  $("chatScreen").classList.remove("hidden");
  renderChatHeader(); subscribeToMessages(id); subscribeToTyping(id);
  await loadMessages();
  await supabase.from("conversation_members").update({ last_read_at: new Date().toISOString() }).eq("conversation_id", id).eq("user_id", st.userId);
}
function renderChatHeader() {
  const c = activeChat(); if (!c) return;
  const title = chatTitle(c);
  $("chatTitle").textContent = title;
  const typing = st.typing.filter((id) => id !== st.userId).map((id) => nameOf(id));
  $("chatSubtitle").textContent = typing.length
    ? typing.length === 1
      ? `${typing[0]} is typing…`
      : `${typing.length} people are typing…`
    : chatSubtitle(c);
  $("chatHeadAvatar").textContent = initials(title);
  renderCallButtons(c);
}
function closeChat() {
  if (messageChannel) { void supabase.removeChannel(messageChannel); messageChannel = null; }
  if (typingChannel) { void supabase.removeChannel(typingChannel); typingChannel = null; }
  clearTimeout(typingClear);
  st.activeConversation = null; st.messages = []; st.replyTo = null; st.typing = []; st.messagesHasMore = false;
  $("chatScreen").classList.add("hidden");
  void loadConversations();
}
function subscribeToMessages(id: string) {
  if (messageChannel) void supabase.removeChannel(messageChannel);
  let timer: ReturnType<typeof setTimeout> | undefined, subscribed = false;
  const refresh = () => { clearTimeout(timer); timer = setTimeout(() => { if (st.activeConversation === id) void loadMessages(false); }, 120); };
  messageChannel = supabase.channel(`messages-${id}-${crypto.randomUUID()}`)
    .on("postgres_changes", { event: "*", schema: "public", table: "messages", filter: `conversation_id=eq.${id}` }, refresh)
    .subscribe((status) => { if (status === "SUBSCRIBED") { if (subscribed) refresh(); subscribed = true; } });
}
function mapMessageRow(m: ChatMessage & { message_reactions?: { user_id: string; reaction: string }[] }): ChatMessage {
  return { ...m, attachment_kind: m.attachment_kind as "image" | "voice" | null, reactions: m.message_reactions ?? [] };
}

async function signMessageMedia(rows: ChatMessage[]) {
  const paths = rows
    .map((m) => m.attachment_path)
    .filter((path): path is string => typeof path === "string" && path.length > 0 && !path.startsWith("http"));
  if (!paths.length) return;
  const urls = await mediaUrls("chat-media", paths, 3600);
  rows.forEach((m) => {
    if (m.attachment_path) m.mediaUrl = urls.get(m.attachment_path) ?? undefined;
  });
}

async function loadMessages(scroll = true) {
  const id = st.activeConversation; if (!id) return;
  const { data, error } = await supabase
    .from("messages")
    .select("*, message_reactions(user_id,reaction)")
    .eq("conversation_id", id)
    .order("created_at", { ascending: false })
    .limit(MESSAGE_PAGE);
  if (error) { toast("Couldn't load messages."); return; }
  const rows = ((data ?? []) as unknown as (ChatMessage & { message_reactions: { user_id: string; reaction: string }[] })[])
    .slice()
    .reverse()
    .map(mapMessageRow);
  st.messagesHasMore = (data ?? []).length === MESSAGE_PAGE;
  await loadNames(rows.map((m) => m.sender_id));
  await signMessageMedia(rows);
  st.messages = rows; renderMessages(scroll);
  await supabase.from("conversation_members").update({ last_read_at: new Date().toISOString() }).eq("conversation_id", id).eq("user_id", st.userId);
}

async function loadOlderMessages() {
  const id = st.activeConversation;
  const oldest = st.messages[0];
  if (!id || !oldest || st.messagesLoadingOlder) return;
  st.messagesLoadingOlder = true;
  const box = $("chatMessages");
  const previousHeight = box.scrollHeight, previousTop = box.scrollTop;
  renderMessages(false);
  const { data, error } = await supabase
    .from("messages")
    .select("*, message_reactions(user_id,reaction)")
    .eq("conversation_id", id)
    .order("created_at", { ascending: false })
    .lt("created_at", oldest.created_at)
    .limit(MESSAGE_PAGE);
  st.messagesLoadingOlder = false;
  if (error) { renderMessages(false); return toast("Couldn't load older messages."); }
  const rows = ((data ?? []) as unknown as (ChatMessage & { message_reactions: { user_id: string; reaction: string }[] })[])
    .slice()
    .reverse()
    .map(mapMessageRow);
  st.messagesHasMore = rows.length === MESSAGE_PAGE;
  if (!rows.length) { renderMessages(false); return toast("That's the beginning of this conversation."); }
  await loadNames(rows.map((m) => m.sender_id));
  await signMessageMedia(rows);
  st.messages = [...rows, ...st.messages];
  renderMessages(false);
  box.scrollTop = box.scrollHeight - previousHeight + previousTop;
}

function showEditMessage(message: ChatMessage) {
  openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">EDIT MESSAGE</p><h2>Update your message</h2>
  <form id="editMessageForm"><div class="modal-field"><label for="editMessageBody">MESSAGE</label><textarea id="editMessageBody" maxlength="4000" required>${esc(message.body)}</textarea></div>
  <div class="modal-actions"><button class="button-primary" type="submit">Save</button></div></form>`, () => {
    $<HTMLFormElement>("editMessageForm").onsubmit = async (event) => {
      event.preventDefault();
      const body = $<HTMLTextAreaElement>("editMessageBody").value.trim();
      if (!body) return;
      const first = await db.from("messages").update({ body, edited_at: new Date().toISOString() }).eq("id", message.id);
      const result = first.error ? await db.from("messages").update({ body }).eq("id", message.id) : first;
      if (result.error) return toast(result.error.message);
      closeModal();
      await loadMessages(false);
      toast("Message updated.");
    };
  });
}

function subscribeToTyping(id: string) {
  if (typingChannel) { void supabase.removeChannel(typingChannel); typingChannel = null; }
  typingChannel = supabase
    .channel(`typing-${id}`, { config: { broadcast: { self: false } } })
    .on("broadcast", { event: "typing" }, (payload) => {
      const user = (payload as { payload?: { user?: string } }).payload?.user;
      if (!user || user === st.userId) return;
      if (!st.typing.includes(user)) st.typing = [...st.typing, user];
      renderChatHeader();
      clearTimeout(typingClear);
      typingClear = setTimeout(() => { st.typing = []; renderChatHeader(); }, 3500);
    })
    .subscribe();
}

async function announceTyping() {
  if (!typingChannel || Date.now() - typingSentAt < 1800) return;
  typingSentAt = Date.now();
  try {
    await typingChannel.send({ type: "broadcast", event: "typing", payload: { user: st.userId } });
  } catch {
    /* typing is a nicety: a closed socket must never interrupt writing */
  }
}
function renderMessages(scroll = false) {
  const q = st.messageSearch.trim().toLowerCase();
  const byId = new Map(st.messages.map((m) => [m.id, m]));
  const rows = st.messages.filter((m) => !q || `${m.body} ${nameOf(m.sender_id)}`.toLowerCase().includes(q));
  const chat = activeChat();
  const pinned = chat?.pinned_message_id ? byId.get(chat.pinned_message_id) : null;
  const pinnedNotice = pinned ? `<div class="system-notice">📌 Pinned: ${esc(pinned.body.slice(0, 120) || "Attachment")}</div>` : "";
  const activeMembers = chat ? chat.conversation_members.filter((m) => m.user_id !== st.userId && (m.status ?? "active") === "active" && m.last_read_at) : [];
  const readTimes = activeMembers.map((m) => m.last_read_at!).sort();
  const lastRead = readTimes.length ? readTimes[readTimes.length - 1]! : "";
  const lastOwnId = [...st.messages].reverse().find((m) => m.sender_id === st.userId)?.id ?? "";
  const older = st.messagesHasMore
    ? `<div class="load-older"><button type="button" class="button-secondary full-width" data-load-older="1">${st.messagesLoadingOlder ? "Loading…" : "Load older messages"}</button></div>`
    : "";
  $("chatMessages").innerHTML = older + pinnedNotice + (rows.length ? rows.map((m) => {
    const mine = m.sender_id === st.userId, reply = m.reply_to ? byId.get(m.reply_to) : null;
    const canModerate = chat ? isGroupAdmin(chat) : false;
    const reactions = [...new Set(m.reactions.map((r) => r.reaction))].map((reaction) => {
      const all = m.reactions.filter((r) => r.reaction === reaction), on = all.some((r) => r.user_id === st.userId);
      return `<button class="message-reaction ${on ? "mine" : ""}" data-message-react="${esc(reaction)}" data-message="${m.id}">${esc(reaction)} ${all.length}</button>`;
    }).join("");
    const seen = mine && m.id === lastOwnId && lastRead && lastRead > m.created_at
      ? chat?.kind === "community"
        ? ` · seen by ${readTimes.filter((t) => t > m.created_at).length}`
        : " · seen"
      : "";
    return `<div class="message-wrap ${mine ? "mine" : ""}"><div class="message-bubble">${!mine && chat?.kind === "community" ? `<div class="message-sender" data-person="${m.sender_id}">${esc(nameOf(m.sender_id))}</div>` : ""}${reply ? `<div class="message-reply-quote">${esc(nameOf(reply.sender_id))}: ${esc(reply.body || "Attachment")}</div>` : ""}${m.body ? esc(m.body) : ""}${m.mediaUrl && m.attachment_kind === "image" ? `<img class="message-image" src="${esc(m.mediaUrl)}" alt="Shared by ${esc(nameOf(m.sender_id))}" />` : ""}${m.mediaUrl && m.attachment_kind === "voice" ? `<audio class="message-audio" controls preload="metadata" src="${esc(m.mediaUrl)}"></audio>` : ""}</div><div class="message-reactions">${reactions}</div><div class="message-actions"><button data-message-action="reply" data-message="${m.id}">Reply</button><button data-message-action="react" data-message="${m.id}">React</button>${canModerate ? `<button data-message-action="pin" data-message="${m.id}">Pin</button>` : ""}${mine ? `<button data-message-action="edit" data-message="${m.id}">Edit</button>` : ""}<button data-message-action="${mine ? "delete" : "report"}" data-message="${m.id}">${mine ? "Delete" : "Report"}</button>${canModerate && !mine ? `<button data-message-action="moderate" data-message="${m.id}">Remove</button>` : ""}</div><span class="message-meta">${fmt(m.created_at)}${m.edited_at ? " · edited" : ""}${seen}</span></div>`;
  }).join("") : `<div class="empty-chat-hint">${q ? "No messages match your search." : "No messages yet. Write the first message."}</div>`);
  if (scroll) { const box = $("chatMessages"); box.scrollTop = box.scrollHeight; }
}
async function uploadChatFile(file: Blob, kind: "image" | "voice") {
  const c = activeChat(); if (!c) throw new Error("Open a conversation first");
  if (file.size > 10 * 1024 * 1024) throw new Error("Files must be 10 MB or smaller");
  const mime = file.type || (kind === "voice" ? "audio/webm" : "image/jpeg");
  const ext = mime.split("/")[1]?.split(";")[0] ?? (kind === "voice" ? "webm" : "jpg");
  const path = `${c.id}/${st.userId}/${crypto.randomUUID()}.${ext}`;
  const upload = await uploadMedia("chat-media", path, file, { contentType: mime });
  if (upload.error || !upload.url) throw new Error(upload.error?.message ?? "The file could not be uploaded.");
  return upload.url;
}
async function sendChatAttachment(file: Blob, kind: "image" | "voice") {
  if (st.sending || !activeChat()) return;
  st.sending = true; toast(kind === "image" ? "Uploading image…" : "Sending voice message…");
  let path: string | null = null;
  try {
    path = await uploadChatFile(file, kind);
    const { error } = await supabase.from("messages").insert({ conversation_id: activeChat()!.id, body: "", attachment_path: path, attachment_kind: kind, reply_to: st.replyTo });
    if (error) { await removeMedia("chat-media", [path]); throw new Error(error.message); }
    st.replyTo = null; $("replyPreview").classList.add("hidden"); await loadMessages();
  } catch (err) { toast(err instanceof Error ? err.message : "Couldn't send attachment."); }
  finally { st.sending = false; }
}
async function toggleRecording() {
  if (recorder) { recorder.stop(); return; }
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") return toast("Voice recording isn't supported on this device.");
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const chunks: Blob[] = []; recorder = new MediaRecorder(stream);
    recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    recorder.onstop = () => {
      const blob = new Blob(chunks, { type: recorder?.mimeType || "audio/webm" });
      stream.getTracks().forEach((t) => t.stop()); recorder = null;
      $("voiceButton").classList.remove("recording"); $("voiceButton").setAttribute("aria-label", "Record a voice message");
      void sendChatAttachment(blob, "voice");
    };
    recorder.start(); $("voiceButton").classList.add("recording"); $("voiceButton").setAttribute("aria-label", "Stop and send voice message"); toast("Recording… tap again to send.");
  } catch { recorder = null; toast("Microphone access is needed for voice messages."); }
}
function showReactionPicker(messageId: string) {
  openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">REACT</p><h2>Choose a reaction</h2><div class="modal-actions">${["👍", "❤️", "😂", "😮", "🙏"].map((r) => `<button class="button-secondary" data-pick-reaction="${r}">${r}</button>`).join("")}</div>`, () => {
    $("modalCard").querySelectorAll<HTMLElement>("[data-pick-reaction]").forEach((b) => b.onclick = async () => { closeModalPublic(); await reactToMessage(messageId, b.dataset["pickReaction"]!); });
  });
}
const closeModalPublic = () => $("modalBackdrop").classList.add("hidden");
async function reactToMessage(messageId: string, reaction: string) {
  const m = st.messages.find((x) => x.id === messageId); if (!m) return;
  const on = m.reactions.some((r) => r.user_id === st.userId && r.reaction === reaction);
  const { error } = on ? await supabase.from("message_reactions").delete().eq("message_id", messageId).eq("user_id", st.userId).eq("reaction", reaction) : await supabase.from("message_reactions").insert({ message_id: messageId, reaction });
  if (!error) await loadMessages(false);
}
async function onMessageAction(e: Event) {
  const loadOlder = (e.target as HTMLElement).closest<HTMLElement>("[data-load-older]");
  if (loadOlder) { await loadOlderMessages(); return; }
  const person = (e.target as HTMLElement).closest<HTMLElement>("[data-person]");
  if (person?.dataset["person"] && person.dataset["person"] !== st.userId) { void showPublicProfile(person.dataset["person"]); return; }
  const b = (e.target as HTMLElement).closest<HTMLElement>("[data-message-action],[data-message-react]"); if (!b) return;
  const id = b.dataset["message"]!;
  if (b.dataset["messageReact"]) return reactToMessage(id, b.dataset["messageReact"]!);
  const action = b.dataset["messageAction"];
  const chat = activeChat();
  if (action === "reply") {
    const m = st.messages.find((x) => x.id === id); if (!m) return;
    st.replyTo = id; $("replyPreviewText").textContent = `Replying to ${nameOf(m.sender_id)}: ${m.body.slice(0, 100) || "Attachment"}`;
    $("replyPreview").classList.remove("hidden"); $("messageInput").focus();
  } else if (action === "edit") {
    const m = st.messages.find((x) => x.id === id);
    if (m) showEditMessage(m);
  } else if (action === "react") showReactionPicker(id);
  else if (action === "report") showReport({ kind: "message", id, label: "message" });
  else if (action === "pin" && chat) {
    const { error } = await db.from("conversations").update({ pinned_message_id: id }).eq("id", chat.id);
    if (error) return toast(error.message);
    await loadConversations();
    await loadMessages(false);
    toast("Message pinned.");
  } else if (action === "moderate") {
    if (!(await confirmAction("Remove message", "This deletes the message for everyone in the group.", "Remove"))) return;
    const { error } = await db.rpc("moderate_message", { _message: id });
    if (error) return toast(error.message);
    await loadMessages(false);
    toast("Message removed.");
  } else if (action === "delete") {
    if (!(await confirmAction("Delete message", "This removes the message for everyone.", "Delete"))) return;
    const { error } = await supabase.from("messages").delete().eq("id", id);
    if (!error) await loadMessages(false); else toast("Couldn't delete the message.");
  }
}
function showChatOptions() {
  const c = activeChat(); if (!c) return;
  const other = otherMember(c);
  const admin = isGroupAdmin(c);
  const groupActions = c.kind === "community"
    ? `<div class="modal-actions"><button class="button-secondary" id="groupMembersButton">Members${admin ? " & requests" : ""}</button><button class="button-secondary" id="groupSettingsButton">${admin ? "Group settings" : "Group info"}</button></div>
       ${admin ? '<button class="button-secondary full-width" id="groupInviteButton" type="button" style="margin-top:8px">Invite a neighbour</button>' : ""}
       <button class="button-secondary full-width danger-action" id="leaveGroupButton" type="button" style="margin-top:8px">Leave group</button>
       <button class="button-secondary full-width danger-action" id="reportGroupButton" type="button" style="margin-top:8px">Report group</button>`
    : `<div class="modal-actions"><button class="button-secondary danger-action" id="blockUserButton">Block this account</button><button class="button-secondary danger-action" id="reportUserButton">Report</button></div>`;
  openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">CONVERSATION</p><h2>${esc(chatTitle(c))}</h2><p>${esc(chatSubtitle(c))}</p>
    ${c.kind === "community" && c.description ? `<p class="map-detail-text">${esc(c.description)}</p>` : ""}
    <p class="chat-safety">Only conversation members can read messages and media. Don't share home addresses or private details.${c.kind === "community" ? " Group admins can remove messages in this group, but never read personal messages." : ""}</p>
    ${groupActions}`, () => {
    $("groupMembersButton")?.addEventListener("click", () => showGroupMembers(c));
    $("groupSettingsButton")?.addEventListener("click", () => showGroupSettings(c));
    $("groupInviteButton")?.addEventListener("click", () => showGroupInvite(c));
    $("leaveGroupButton")?.addEventListener("click", async () => {
      if (!(await confirmAction("Leave group", "You will stop receiving this group's messages.", "Leave"))) return;
      const { error } = await supabase.from("conversation_members").delete().eq("conversation_id", c.id).eq("user_id", st.userId);
      if (error) return toast(error.message);
      closeModalPublic(); closeChat(); await loadConversations(); toast("You left the group.");
    });
    $("reportGroupButton")?.addEventListener("click", () => showReport({ kind: "group", id: c.id, label: "group" }));
    $("blockUserButton")?.addEventListener("click", async () => {
      if (!other) return;
      if (!(await confirmAction("Block account", "You won't be able to send personal messages to each other.", "Block"))) return;
      const { error } = await supabase.from("user_blocks").insert({ blocked_id: other });
      if (error) return toast("Couldn't block this account.");
      closeModalPublic(); closeChat(); await loadBlocked(); toast("Account blocked.");
    });
    $("reportUserButton")?.addEventListener("click", () => other && showReport({ kind: "user", id: other, label: "account" }));
    void admin;
  });
}
function showGroupSettings(c: Conversation) {
  const admin = isGroupAdmin(c);
  openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">GROUP</p><h2>${esc(c.title)}</h2>
  <form id="groupSettingsForm">
    <div class="modal-field"><label for="gsName">NAME</label><input id="gsName" maxlength="100" value="${esc(c.title)}" ${admin ? "" : "disabled"} /></div>
    <div class="modal-field"><label for="gsDescription">DESCRIPTION</label><textarea id="gsDescription" maxlength="500" ${admin ? "" : "disabled"}>${esc(c.description ?? "")}</textarea></div>
    <div class="modal-field"><label for="gsJoin">WHO CAN JOIN</label><select id="gsJoin" ${admin ? "" : "disabled"}><option value="open" ${c.join_mode === "open" ? "selected" : ""}>Any community member</option><option value="approval" ${c.join_mode === "approval" ? "selected" : ""}>Admin approval</option></select></div>
    ${admin ? '<div class="modal-actions"><button class="button-primary" type="submit">Save group</button></div>' : '<p class="modal-note">Only group admins can change these settings.</p>'}
  </form>`, () => {
    $<HTMLFormElement>("groupSettingsForm").onsubmit = async (e) => {
      e.preventDefault();
      if (!admin) return;
      const { error } = await db.from("conversations").update({
        title: $<HTMLInputElement>("gsName").value.trim(),
        description: $<HTMLTextAreaElement>("gsDescription").value.trim(),
        join_mode: $<HTMLSelectElement>("gsJoin").value,
      }).eq("id", c.id);
      if (error) return toast(error.message);
      closeModalPublic(); await loadConversations(); renderChatHeader(); toast("Group updated.");
    };
  });
}
async function showGroupMembers(c: Conversation) {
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
    $("modalCard").querySelectorAll<HTMLElement>("[data-approve-member],[data-decline-member],[data-remove-member]").forEach((button) => {
      button.onclick = async () => {
        const member = button.dataset["approveMember"] ?? button.dataset["declineMember"] ?? button.dataset["removeMember"]!;
        const approve = Boolean(button.dataset["approveMember"]);
        const { error } = await db.rpc("decide_group_membership", { _conversation: c.id, _member: member, _approve: approve });
        if (error) return toast(error.message);
        await loadConversations();
        toast(approve ? "Member approved." : "Request cleared.");
        const next = st.conversations.find((row) => row.id === c.id);
        if (next) await showGroupMembers(next);
      };
    });
    $("modalCard").querySelectorAll<HTMLElement>("[data-promote]").forEach((button) => {
      button.onclick = async () => {
        const { error } = await db.rpc("set_group_role", { _conversation: c.id, _member: button.dataset["promote"], _role: button.dataset["role"] });
        if (error) return toast(error.message);
        await loadConversations();
        toast("Role updated.");
        const next = st.conversations.find((row) => row.id === c.id);
        if (next) await showGroupMembers(next);
      };
    });
  });
}
function showGroupInvite(c: Conversation) {
  openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">INVITE</p><h2>Add a neighbour</h2><p>Only people in this community can be added to the group.</p>
  <div class="modal-field"><label for="inviteSearch">SEARCH BY NAME</label><input id="inviteSearch" minlength="2" autocomplete="off" /></div><div id="inviteResults"><p class="tiny-note">Type at least 2 letters.</p></div>`, () => {
    const input = $<HTMLInputElement>("inviteSearch"); let timer: ReturnType<typeof setTimeout>;
    const run = async () => {
      const q = input.value.trim(); if (q.length < 2) return;
      const { data, error } = await supabase.rpc("search_neighbours", { _query: q });
      const box = $("inviteResults");
      if (error) { box.innerHTML = '<p class="tiny-note">Search failed. Try again.</p>'; return; }
      const rows = (data ?? []) as { id: string; display_name: string; username?: string }[];
      box.innerHTML = rows.length ? rows.map((p) => `<div class="community-row"><span><strong>${esc(p.display_name || "Neighbour")}</strong><small>@${esc(p.username ?? "")}</small></span><button class="connect-button" data-invite="${p.id}">Add</button></div>`).join("") : '<p class="tiny-note">No neighbours match.</p>';
      box.querySelectorAll<HTMLElement>("[data-invite]").forEach((button) => {
        button.onclick = async () => {
          const { error: inviteError } = await db.rpc("add_group_member", { _conversation: c.id, _member: button.dataset["invite"] });
          if (inviteError) return toast(inviteError.message);
          toast("Neighbour added.");
          await loadConversations();
        };
      });
    };
    input.oninput = () => { clearTimeout(timer); timer = setTimeout(run, 250); };
  });
}
async function loadBlocked() {
  if (!st.userId) return;
  const { data } = await supabase.from("user_blocks").select("blocked_id");
  st.blocked = (data ?? []).map((b) => b.blocked_id); await loadNames(st.blocked);
  $("blockedList").innerHTML = st.blocked.length ? st.blocked.map((id) => `<div class="community-row"><span><strong>${esc(nameOf(id))}</strong><small>Personal messages blocked</small></span><button class="connect-button" data-unblock="${id}">Unblock</button></div>`).join("") : '<p class="tiny-note">No blocked accounts.</p>';
}

/* ---------- Administration, notices and account standing ---------- */
function openAdministration() {
  /* Administrators open the protected control centre; legacy moderators keep the old queue. */
  if (st.isAdmin) {
    window.location.assign("/admin");
    return;
  }
  void openAdmin();
}

async function loadPlatformAnnouncements() {
  const box = document.getElementById("platformNotice");
  if (!box) return;
  const { data } = await db
    .from("platform_announcements")
    .select("id,kind,severity,title,body,audience,community_id,created_at,expires_at")
    .order("created_at", { ascending: false })
    .limit(4);
  const rows = (data ?? []) as {
    id: string; kind: string; severity: string; title: string; body: string;
    audience: string; community_id: string | null; created_at: string;
  }[];
  if (!rows.length) {
    box.classList.add("hidden");
    box.innerHTML = "";
    return;
  }
  box.classList.remove("hidden");
  box.innerHTML = rows
    .map(
      (row) => `<div class="platform-notice-row ${esc(row.severity)}"><div><strong>${esc(row.title)}</strong><span>${esc(row.body)}</span><small>Official · ${esc(row.kind.replace(/_/g, " "))}${row.audience === "street" ? ` · ${esc(communityNameOf(row.community_id ?? ""))}` : " · everyone"}</small></div></div>`,
    )
    .join("");
}

type Enforcement = {
  id: string;
  action: string;
  reason: string;
  created_at: string;
  expires_at: string | null;
  appeal_status: string;
  revoked_at: string | null;
};

async function loadAccountStanding() {
  const card = document.getElementById("accountStanding");
  const body = document.getElementById("accountStandingBody");
  if (!card || !body || !st.userId) return;
  const { data } = await db
    .from("account_enforcements")
    .select("id,action,reason,created_at,expires_at,appeal_status,revoked_at")
    .order("created_at", { ascending: false })
    .limit(10);
  const rows = ((data ?? []) as Enforcement[]).filter((row) => !row.revoked_at);
  if (!rows.length) {
    card.classList.add("hidden");
    body.innerHTML = "";
    return;
  }
  card.classList.remove("hidden");
  body.innerHTML = rows
    .map((row) => {
      const appeal =
        row.appeal_status === "none"
          ? `<button class="connect-button" type="button" data-appeal="${esc(row.id)}">Appeal</button>`
          : row.appeal_status === "open"
            ? `<span class="tiny-note">Appeal received and waiting for review.</span>`
            : `<span class="tiny-note">Appeal ${esc(row.appeal_status)}.</span>`;
      return `<div class="account-standing-row"><strong>${esc(row.action.replace(/_/g, " "))}</strong><span>${esc(row.reason)} · ${esc(fmt(row.created_at))}${row.expires_at ? ` · until ${esc(new Date(row.expires_at).toLocaleDateString())}` : " · permanent"}</span>${appeal}</div>`;
    })
    .join("");
}

function showAppeal(id: string) {
  if (!id) return;
  openModal(
    `<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">APPEAL</p><h2>Ask for a review</h2>
     <p>Explain why the restriction should be lifted. A reviewer reads this, not the whole street.</p>
     <form id="appealForm"><div class="modal-field"><label for="appealText">Your appeal</label><textarea id="appealText" name="text" required minlength="20" maxlength="2000" placeholder="At least twenty characters"></textarea></div>
     <div class="modal-actions"><button class="button-secondary" type="button" id="appealCancel">Cancel</button><button class="button-primary" type="submit">Send appeal</button></div></form>`,
    () => {
      $("appealCancel").onclick = closeModal;
      $<HTMLFormElement>("appealForm").onsubmit = async (event) => {
        event.preventDefault();
        const text = $<HTMLTextAreaElement>("appealText").value.trim();
        if (text.length < 20) return toast("Explain your appeal in at least twenty characters.");
        const { error } = await db.rpc("admin_appeal", { _enforcement: id, _text: text });
        if (error) return toast(error.message);
        closeModal();
        toast("Your appeal was sent.");
        await loadAccountStanding();
      };
    },
  );
}

/* ---------- Profile ---------- */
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
  $<HTMLInputElement>("displayNameInput").value = st.name;
  $<HTMLInputElement>("usernameInput").value = st.username;
  $<HTMLInputElement>("bioInput").value = profile?.bio ?? "";
  $<HTMLInputElement>("toggleAllowDm").checked = profile?.allow_dm ?? true;
  $<HTMLInputElement>("toggleNearby").checked = profile?.nearby_opt_in ?? false;
  $<HTMLInputElement>("togglePhonePublic").checked = profile?.phone_public ?? false;
  const state = [
    profile?.phone_verified ? "Phone" : "",
    profile?.address_verified ? "Address" : "",
    profile?.identity_verified ? "Identity" : "",
  ].filter(Boolean);
  $("verificationSummary").textContent = state.length ? `${state.join(" · ")} verified` : "Phone, address and identity checks are optional.";
  $("membershipList").innerHTML = st.communities.length ? st.communities.map((c) => `<div class="community-row"><span><strong>${esc(c.name)}</strong><small>${esc(c.kind)} · ${c.status === "verified" ? "Verified" : "Not yet verified"}</small></span>${c.id === st.communityId ? '<span class="check-mark">✓</span>' : `<button class="connect-button" data-use="${c.id}">Open</button>`}</div>`).join("") : '<p class="tiny-note">You haven\'t joined a community yet.</p>';
  $("businessState").textContent = st.businessState || "Private";
  $("businessSummary").textContent = st.businessState && st.businessState !== "No business yet" ? st.businessState : "Products, stock, POS, invoices and catalogues";
  $("adminCard").classList.toggle("hidden", !st.isMod && !st.isAdmin);
  renderVerification();
}
const communityNameOf = (id: string) => st.communities.find((c) => c.id === id)?.name ?? st.follows.find((c) => c.id === id)?.name ?? "Community";
function renderSaved() {
  const saved = st.savedPosts;
  $("savedList").innerHTML = saved.length
    ? saved.map((p) => `<div class="community-row"><span><strong>${esc(categoryLabel(p.category))}</strong><small>${esc(p.body.slice(0, 80))}</small></span><small class="tiny-note">${esc(communityNameOf(p.community_id))} · ${esc(fmt(p.created_at))}</small></div>`).join("")
    : '<p class="tiny-note">Posts you save anywhere appear here.</p>';
}
function renderNotifications() {
  const list = $("notificationList");
  if (!st.notifications.length) {
    list.innerHTML = '<p class="tiny-note">Nothing new.</p>';
    return;
  }
  list.innerHTML = st.notifications
    .slice(0, 8)
    .map((n) => `<div class="notification-row ${n.read_at ? "read" : ""}"><span class="dot"></span><div><strong>${esc(n.title)}</strong><span>${esc(n.body)}</span><span>${fmt(n.created_at)}</span></div>${n.link.startsWith("chat:") ? `<button class="connect-button" data-notification-chat="${esc(n.link.slice(5))}">Open</button>` : ""}</div>`)
    .join("");
}
async function loadNotifications() {
  if (!st.userId) return;
  const { data } = await db.from("notifications").select("id,kind,title,body,link,read_at,created_at").order("created_at", { ascending: false }).limit(30);
  st.notifications = (data ?? []) as Notification[];
  renderNotifications();
}
async function refreshProfileExtras() {
  await Promise.all([loadVerification(), loadNotifications(), loadBusinessSummary()]);
  renderProfile();
}
async function loadBusinessSummary() {
  if (!st.userId) return;
  const { data } = await db.from("businesses").select("id,name,verification_status,catalogue_published").eq("owner_id", st.userId).maybeSingle();
  const business = data as { id: string; name: string; verification_status: string; catalogue_published: boolean } | null;
  st.businessId = business?.id ?? null;
  st.businessState = business ? `${business.name} · ${business.verification_status === "verified" ? "verified" : business.verification_status}` : "No business yet";
  let details = "";
  if (business) {
    const [products, sales] = await Promise.all([
      db.from("business_products").select("id", { count: "exact", head: true }).eq("business_id", business.id),
      db.from("sales").select("id", { count: "exact", head: true }).eq("business_id", business.id),
    ]);
    const productCount = products.count ?? 0;
    const salesCount = sales.count ?? 0;
    details = ` · ${productCount} ${productCount === 1 ? "product" : "products"} · ${salesCount} ${salesCount === 1 ? "sale" : "sales"}`;
  }
  const node = $("businessState");
  if (node) node.textContent = business ? (business.verification_status === "verified" ? "Verified" : "In review") : "Private";
  const summary = $("businessSummary");
  if (summary) summary.textContent = business ? `${business.name}${details} · ${business.catalogue_published ? "catalogue live" : "catalogue private"}` : "Products, stock, POS, invoices and catalogues";
  $("openBusinessButton").textContent = business ? "Open My Business" : "Create my business";
}

/* ---------- Neighbours, profiles and follows ---------- */
async function showPublicProfile(userId: string) {
  if (!userId) return;
  const { data, error } = await db.rpc("public_profile", { _user: userId });
  const row = (Array.isArray(data) ? data[0] : data) as PublicProfile | null | undefined;
  if (error || !row) return toast("This profile isn't available to you.");
  const name = row.display_name || row.username || "Neighbour";
  const badges = [row.phone_verified ? "Phone" : "", row.address_verified ? "Address" : "", row.identity_verified ? "Identity" : ""].filter(Boolean);
  openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">NEIGHBOUR</p><h2>${esc(name)}</h2>
    <p>@${esc(row.username ?? "username")}${row.community_name ? ` · ${esc(row.community_name)}` : ""}</p>
    ${row.bio ? `<p class="map-detail-text">${esc(row.bio)}</p>` : ""}
    ${badges.length ? `<p class="tiny-note">${esc(badges.join(" · "))} verified</p>` : ""}
    ${row.phone ? `<p class="tiny-note">Phone: ${esc(row.phone)}</p>` : ""}
    <p class="modal-note">Only what this neighbour chose to share is shown. Home addresses are never published.</p>
    <div class="modal-actions">${row.id === st.userId ? '<button class="button-secondary" type="button" id="profileClose">Close</button>' : '<button class="button-secondary danger-action" type="button" id="profileReport">Report</button><button class="button-primary" type="button" id="profileMessage">Message</button>'}</div>`, () => {
    $("profileClose")?.addEventListener("click", closeModal);
    $("profileMessage")?.addEventListener("click", () => void startConversationWith(row.id));
    $("profileReport")?.addEventListener("click", () => showReport({ kind: "user", id: row.id, label: "account" }));
  });
}

async function startConversationWith(userId: string) {
  const { data, error } = await supabase.rpc("create_direct_conversation", { _other: userId });
  if (error || !data) return toast(error?.message ?? "Personal messages are unavailable.");
  closeModal();
  switchTab("chat");
  await loadConversations();
  await openConversation(data as string);
}

async function loadNearbyNeighbours() {
  if (!st.userId) return;
  const { data, error } = await db.rpc("nearby_neighbours");
  st.neighbours = error ? [] : ((data ?? []) as Neighbour[]);
  renderNearby();
}
function renderNearby() {
  const node = document.getElementById("nearbyList");
  if (!node) return;
  node.innerHTML = st.neighbours.length
    ? st.neighbours.map((n) => `<div class="community-row"><span><strong>${esc(n.display_name || n.username || "Neighbour")}</strong><small>@${esc(n.username ?? "username")}${n.community_name ? ` · ${esc(n.community_name)}` : ""}</small></span><button class="connect-button" data-neighbour-view="${n.id}">View</button><button class="connect-button" data-neighbour-message="${n.id}">Message</button></div>`).join("")
    : '<p class="tiny-note">No neighbours have opted in yet. Turn on Nearby discovery in your privacy settings to appear here too.</p>';
}

async function loadBusinessFollows() {
  if (!st.userId) return;
  const { data } = await db.from("business_follows").select("business_id");
  const ids = ((data ?? []) as { business_id: string }[]).map((row) => row.business_id);
  if (!ids.length) {
    st.businessFollows = [];
    renderFollowedBusinesses();
    return;
  }
  const { data: rows } = await db.from("businesses").select("id,name,owner_id").in("id", ids);
  st.businessFollows = ((rows ?? []) as { id: string; name: string; owner_id: string }[]).map((row) => ({
    business_id: row.id,
    name: row.name,
    owner_id: row.owner_id,
  }));
  renderFollowedBusinesses();
}
function renderFollowedBusinesses() {
  const node = document.getElementById("followedBusinessList");
  if (!node) return;
  node.innerHTML = st.businessFollows.length
    ? st.businessFollows.map((b) => `<div class="community-row"><span><strong>${esc(b.name)}</strong><small>Their posts also appear under "Communities I follow"</small></span><button class="connect-button" data-catalogue="${b.business_id}">Catalogue</button><button class="connect-button" data-unfollow-business="${b.business_id}">Unfollow</button></div>`).join("")
    : '<p class="tiny-note">Follow a business from its catalogue to see its owner\'s posts.</p>';
}

async function toggleCommentReaction(commentId: string, reaction: string) {
  const on = (st.commentReactions.get(commentId) ?? []).some((r) => r.user_id === st.userId && r.reaction === reaction);
  const { error } = on
    ? await db.from("comment_reactions").delete().eq("comment_id", commentId).eq("user_id", st.userId).eq("reaction", reaction)
    : await db.from("comment_reactions").insert({ comment_id: commentId, reaction });
  if (error) toast("Couldn't save that reaction.");
}

function showEditComment(comment: Comment, postId: string) {
  openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">EDIT COMMENT</p><h2>Update your comment</h2>
  <form id="editCommentForm"><div class="modal-field"><label for="editCommentBody">COMMENT</label><textarea id="editCommentBody" maxlength="1000" required>${esc(comment.body)}</textarea></div>
  <div class="modal-actions"><button class="button-primary" type="submit">Save</button></div></form>`, () => {
    $<HTMLFormElement>("editCommentForm").onsubmit = async (event) => {
      event.preventDefault();
      const body = $<HTMLTextAreaElement>("editCommentBody").value.trim();
      if (!body) return;
      const first = await db.from("comments").update({ body, edited_at: new Date().toISOString() }).eq("id", comment.id);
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
  const local = ["localhost", "127.0.0.1"].includes(window.location.hostname);
  if (local) return;
  navigator.serviceWorker.register("/sw.js").catch(() => undefined);
}

/* ---------- Boot ---------- */
let ensuredProfileFor = "";
async function onSignedIn(userId: string, email: string) {
  if (ensuredProfileFor !== userId) {
    ensuredProfileFor = userId;
    await ensureProfileForOAuthUser();
  }
  if (st.userId === userId) return;
  st.userId = userId; st.email = email;
  closeModalPublic();
  const { data: prof } = await db.from("profiles").select("*").eq("id", userId).maybeSingle();
  const profile = (prof as Profile | null) ?? null;
  st.profile = profile;
  st.name = profile?.display_name ?? "";
  st.username = profile?.username ?? "";
  const modResult = await db.rpc("is_mod");
  st.isMod = Boolean(modResult.data);
  /* Administrative access is decided by the database, never by this page. */
  const adminResult = await db.rpc("admin_me");
  const adminMe = adminResult.data as { roles?: unknown[] } | null;
  st.isAdmin = Array.isArray(adminMe?.roles) && adminMe.roles.length > 0;
  await loadCommunities();
  if (profile?.community_id && st.communities.some((c) => c.id === profile.community_id)) st.communityId = profile.community_id;
  else if (st.communities.length) st.communityId = st.communities[0]!.id;
  else if (st.follows.length) st.communityId = st.follows[0]!.id;
  else st.communityId = null;
  renderTop(); renderProfile(); renderFilters();
  void hydrateWallet();
  await Promise.all([refreshProfileExtras(), loadSavedPosts(), loadBusinessFollows(), loadNearbyNeighbours()]);
  void refreshCommunityStrip({ userId: st.userId, communityId: st.communityId, communityName: current()?.name ?? "", isMod: st.isMod });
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
  void loadConversations();
  void loadBlocked();
  subscribeToCalls();
}
function onSignedOut() {
  ensuredProfileFor = "";
  if (messageChannel) { void supabase.removeChannel(messageChannel); messageChannel = null; }
  if (typingChannel) { void supabase.removeChannel(typingChannel); typingChannel = null; }
  if (feedChannel) { void supabase.removeChannel(feedChannel); feedChannel = null; }
  if (callChannel) { void supabase.removeChannel(callChannel); callChannel = null; }
  closeJitsiCall(); activeCallId = null; renderCallButtons(null);
  Object.assign(st, { userId: "", email: "", name: "", username: "", profile: null, communityId: null, communities: [], follows: [], groups: [], posts: [], conversations: [], activeConversation: null, messages: [], blocked: [], notifications: [], savedPosts: [], neighbours: [], businessFollows: [], typing: [], messagesHasMore: false, messagesLoadingOlder: false, isMod: false, isAdmin: false, businessId: null, businessState: "", scope: "street", page: 20, hasMore: false });
  document.getElementById("platformNotice")?.classList.add("hidden");
  document.getElementById("accountStanding")?.classList.add("hidden");
  suggestedGroups = null;
  st.saved.clear(); st.names.clear(); st.comments.clear(); st.openComments.clear(); st.media.clear(); st.commentReactions.clear();
  $("chatScreen").classList.add("hidden");
  renderTop(); renderFeed(); renderChat(); renderProfile(); renderNotifications(); showAuth();
}

export function start() {
  renderFilters(); renderFeed(); renderProfile();
  document.querySelectorAll<HTMLElement>(".nav-item").forEach((b) => (b.onclick = () => switchTab(b.dataset["tab"]!)));
  document.querySelectorAll<HTMLElement>("[data-drawer-tab]").forEach((b) => (b.onclick = () => switchTab(b.dataset["drawerTab"]!)));
  $("drawerDesk").onclick = () => document.querySelector<HTMLElement>("#communityStrip [data-desk='notices']")?.click();
  $("drawerBusiness").onclick = () => void openBusiness();
  $("drawerGroups").onclick = () => {
    closeModalPublic();
    void openGroups();
  };
  $("drawerVerification").onclick = () => {
    switchTab("profile");
    window.setTimeout(() => document.getElementById("verificationList")?.scrollIntoView({ behavior: "smooth", block: "center" }), 140);
  };
  $("drawerAdmin").onclick = () => openAdministration();
  $("drawerChangeCommunity").onclick = () => showCommunityPicker();
  $("newPostButton").onclick = () => void showNewPost();
  $("emptyFeedAction").onclick = () => (st.groups.length ? void showNewPost() : void openGroups("discover"));
  $("emptyFeedGroups").onclick = async (event) => {
    const button = (event.target as HTMLElement).closest<HTMLElement>("[data-suggest-follow]");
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
  $("feedFilters").onclick = (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>("[data-filter]"); if (b) { st.filter = b.dataset["filter"]!; renderFilters(); renderFeed(); } };
  $("feedScope").onclick = (e) => {
    const button = (e.target as HTMLElement).closest<HTMLElement>("[data-scope]");
    if (!button) return;
    st.scope = button.dataset["scope"] as "street" | "following";
    renderFeed();
    void loadFeed(true);
  };
  $("feedMore").onclick = () => void loadFeed(false);
  $("feedList").addEventListener("click", onFeedClick);
  $("feedList").addEventListener("submit", onFeedSubmit);
  $("newChatButton").onclick = showNewChat; $("emptyChatAction").onclick = showNewChat;
  $("chatFilters").onclick = (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>("[data-chat-filter]"); if (b) { st.chatFilter = b.dataset["chatFilter"]!; $("chatFilters").querySelectorAll("button").forEach((x) => x.classList.toggle("selected", x === b)); void loadConversations(); } };
  $<HTMLInputElement>("chatSearch").oninput = (e) => { st.chatSearch = (e.target as HTMLInputElement).value; void loadConversations(); };
  $("chatList").onclick = (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>("[data-open-chat],[data-join-chat]"); if (b) void openConversation(b.dataset["openChat"] ?? b.dataset["joinChat"]!); };
  $("chatTitle").onclick = () => {
    const c = activeChat();
    if (c && c.kind === "direct") void showPublicProfile(otherMember(c));
  };
  $("nearbyList").onclick = (e) => {
    const button = (e.target as HTMLElement).closest<HTMLElement>("[data-neighbour-view],[data-neighbour-message]");
    if (!button) return;
    const view = button.dataset["neighbourView"];
    if (view) return void showPublicProfile(view);
    const message = button.dataset["neighbourMessage"];
    if (message) void startConversationWith(message);
  };
  $("followedBusinessList").onclick = async (e) => {
    const button = (e.target as HTMLElement).closest<HTMLElement>("[data-catalogue],[data-unfollow-business]");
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
  const composer = $<HTMLTextAreaElement>("messageInput");
  composer.addEventListener("input", () => void announceTyping());
  let feedSearchTimer: ReturnType<typeof setTimeout> | undefined;
  $<HTMLInputElement>("feedSearch").addEventListener("input", (e) => {
    st.search = (e.target as HTMLInputElement).value;
    clearTimeout(feedSearchTimer);
    feedSearchTimer = setTimeout(() => void loadFeed(true), 300);
  });
  window.addEventListener("my-street:business-follow-changed", () => {
    void loadBusinessFollows();
    void loadFeed(true);
  });
  window.addEventListener("my-street:groups-changed", () => {
    void listFollowedGroups().then((groups) => {
      st.groups = groups;
      if (groups.length) st.scope = "following";
      void loadFeed(true);
    });
  });
  window.addEventListener("my-street:new-post", (event) => {
    const groupId = (event as CustomEvent<{ groupId?: string }>).detail?.groupId;
    closeGroups();
    void showNewPost(groupId);
  });
  $("closeChatButton").onclick = closeChat; $("chatMessages").addEventListener("click", onMessageAction); $("chatMenuButton").onclick = showChatOptions;
  $("callAudioButton").onclick = () => void startCall("audio");
  $("callVideoButton").onclick = () => void startCall("video");
  $<HTMLInputElement>("messageSearch").oninput = (e) => { st.messageSearch = (e.target as HTMLInputElement).value; renderMessages(); };
  $("cancelReplyButton").onclick = () => { st.replyTo = null; $("replyPreview").classList.add("hidden"); };
  $("attachImageButton").onclick = () => $<HTMLInputElement>("chatImageInput").click();
  $<HTMLInputElement>("chatImageInput").onchange = async (e) => { const input = e.target as HTMLInputElement, file = input.files?.[0]; if (file) await sendChatAttachment(file, "image"); input.value = ""; };
  $("voiceButton").onclick = toggleRecording;
  $<HTMLFormElement>("messageForm").onsubmit = async (e) => {
    e.preventDefault(); if (st.sending || !activeChat()) return;
    const input = $<HTMLTextAreaElement>("messageInput"), body = input.value.trim(); if (!body) return;
    st.sending = true;
    const { error } = await supabase.from("messages").insert({ conversation_id: activeChat()!.id, body, reply_to: st.replyTo });
    st.sending = false;
    if (error) return toast(error.message);
    input.value = ""; st.replyTo = null; $("replyPreview").classList.add("hidden"); await loadMessages();
  };
  $("blockedList").onclick = async (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>("[data-unblock]"); if (!b) return; const { error } = await supabase.from("user_blocks").delete().eq("blocked_id", b.dataset["unblock"]!); if (!error) { await loadBlocked(); toast("Account unblocked."); } };
  $("membershipList").onclick = (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>("[data-use]"); if (b) setCurrent(b.dataset["use"]!).then(() => switchTab("home")); };
  $("followList").onclick = (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-unfollow]");
    if (!b) return;
    const community = st.follows.find((c) => c.id === b.dataset["unfollow"]);
    if (community) void followCommunity(community, false);
  };
  $("saveNameButton").onclick = async () => {
    const name = $<HTMLInputElement>("displayNameInput").value.trim();
    const { error } = await supabase.from("profiles").update({ display_name: name }).eq("id", st.userId);
    if (error) return toast("Couldn't save your name.");
    st.name = name; if (st.profile) st.profile.display_name = name; renderProfile(); renderFeed(); toast("Name saved.");
  };
  $("claimUsernameButton").onclick = async () => {
    const username = $<HTMLInputElement>("usernameInput").value.trim().toLowerCase();
    if (!/^[a-z0-9_]{3,20}$/.test(username)) return toast("Use 3-20 letters, numbers or underscores.");
    const { error } = await db.rpc("claim_username", { _username: username });
    if (error) return toast(error.message);
    st.username = username;
    if (st.profile) st.profile.username = username;
    renderProfile();
    toast("Username saved.");
  };
  $("saveBioButton").onclick = async () => {
    const bio = $<HTMLInputElement>("bioInput").value.trim();
    const { error } = await db.from("profiles").update({ bio }).eq("id", st.userId);
    if (error) return toast(error.message);
    if (st.profile) st.profile.bio = bio;
    toast("About you saved.");
  };
  $("changeAvatarButton").onclick = () => $<HTMLInputElement>("avatarInput").click();
  $<HTMLInputElement>("avatarInput").onchange = async (e) => {
    const input = e.target as HTMLInputElement;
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
  const toggles: [string, keyof Profile][] = [["toggleAllowDm", "allow_dm"], ["toggleNearby", "nearby_opt_in"], ["togglePhonePublic", "phone_public"]];
  for (const [id, field] of toggles) {
    $<HTMLInputElement>(id).onchange = async () => {
      const input = $<HTMLInputElement>(id);
      if (field === "phone_public" && input.checked && !st.profile?.phone_verified) {
        input.checked = false;
        return toast("Verify your phone before showing it.");
      }
      const { error } = await db.from("profiles").update({ [field]: input.checked }).eq("id", st.userId);
      if (error) return toast(error.message);
      if (st.profile) (st.profile as unknown as Record<string, unknown>)[field] = input.checked;
      toast("Privacy setting saved.");
    };
  }
  $("markNotificationsRead").onclick = async () => {
    const { error } = await db.from("notifications").update({ read_at: new Date().toISOString() }).is("read_at", null);
    if (error) return toast(error.message);
    await loadNotifications();
  };
  $("notificationList").onclick = async (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-notification-chat]");
    if (!b) return;
    const id = b.dataset["notificationChat"]!;
    await loadConversations();
    await openConversation(id);
  };
  $("openBusinessButton").onclick = () => void openBusiness();
  $("openAdminButton").onclick = () => openAdministration();
  $("accountStanding").onclick = (event) => {
    const button = (event.target as HTMLElement).closest<HTMLElement>("[data-appeal]");
    if (!button) return;
    void showAppeal(button.dataset["appeal"] ?? "");
  };
  registerOfflineMap();
  $("adminClose").onclick = closeAdmin;
  mountCommunityDesk();
  $("communityClose").onclick = closeCommunityDesk;
  $("signOutAllButton").onclick = async () => {
    if (!(await confirmAction("Sign out everywhere", "Every device signed in to this account will be signed out.", "Sign out all"))) return;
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
  supabase.auth.getUser().then(({ data }) => { if (data.user) onSignedIn(data.user.id, data.user.email ?? ""); else onSignedOut(); });
}
