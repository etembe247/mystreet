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
import { db, supabase } from "@/lib/supabase";

export type GroupType = "street" | "lga" | "state" | "football";
export type GroupStatus = "pending" | "approved" | "rejected";

export type Group = {
  id: string;
  name: string;
  type: GroupType;
  state_name: string;
  lga_name: string;
  street_name: string;
  description: string;
  cover_url: string | null;
  created_by: string;
  status: GroupStatus;
  members_count: number;
  community_id: string | null;
  created_at: string;
};

export type GroupPost = {
  id: string;
  author_id: string;
  body: string;
  media_path: string | null;
  likes_count: number;
  created_at: string;
  author?: string;
};

export type StateRow = { id: string; name: string };
export type LgaRow = { id: string; name: string; state_name: string };

export const GROUP_COLUMNS =
  "id,name,type,state_name,lga_name,street_name,description,cover_url,created_by,status,members_count,community_id,created_at";

const env = import.meta.env as unknown as Record<string, string | undefined>;

/** Shown in the UI and kept in step with public.group_admins in schema.sql. */
export const ADMIN_EMAIL = (env["VITE_ADMIN_EMAIL"] ?? "").trim().toLowerCase();

export const TYPE_LABELS: Record<GroupType, string> = {
  street: "Street",
  lga: "LGA",
  state: "State",
  football: "Football",
};

export function placeLabel(group: Pick<Group, "type" | "state_name" | "lga_name" | "street_name">): string {
  if (group.type === "state") return group.state_name;
  if (group.type === "football") return group.state_name || "Nigeria";
  return group.lga_name ? `${group.lga_name}, ${group.state_name}` : group.state_name;
}

const escapeLike = (value: string) => value.replace(/[\\%_]/g, " ").trim();

function errorMessage(error: { message?: string; code?: string } | null, fallback: string): string {
  if (!error) return fallback;
  const text = (error.message ?? "").toLowerCase();
  if (error.code === "23505" || text.includes("groups_one_per_place") || text.includes("duplicate key")) {
    return "This group already exists. Follow it instead.";
  }
  if (error.code === "42501" || text.includes("row-level security") || text.includes("permission denied")) {
    return "You are not allowed to do that.";
  }
  if (text.includes("choose a state")) return "Choose a state from the official list.";
  if (text.includes("choose an lga")) return "Choose an LGA from the official list.";
  if (text.includes("street name")) return "Enter the street name.";
  if (text.includes("approved group")) return "That group is not approved yet.";
  return error.message || fallback;
}

export async function listStates(): Promise<StateRow[]> {
  const { data, error } = await db.from("states").select("id,name").order("name");
  if (error) throw new Error("Could not load the states. Check your connection.");
  return (data ?? []) as StateRow[];
}

export async function listLgas(stateName: string): Promise<LgaRow[]> {
  if (!stateName) return [];
  const { data, error } = await db
    .from("lgas")
    .select("id,name,state_name")
    .eq("state_name", stateName)
    .order("name");
  if (error) throw new Error("Could not load the LGAs for that state.");
  return (data ?? []) as LgaRow[];
}

/** The one-per-place lookup. Rejected groups are ignored on purpose. */
export async function findGroup(input: {
  type: GroupType;
  state_name: string;
  lga_name?: string;
  street_name?: string;
}): Promise<Group | null> {
  let query = db
    .from("groups")
    .select(GROUP_COLUMNS)
    .eq("type", input.type)
    .eq("state_name", input.state_name)
    .in("status", ["pending", "approved"]);

  query = query.eq("lga_name", input.type === "state" ? "" : (input.lga_name ?? ""));
  const street = (input.street_name ?? "").trim().replace(/\s+/g, " ");
  if (input.type === "street") query = query.ilike("street_name", street);
  else query = query.eq("street_name", "");

  const { data, error } = await query.limit(1).maybeSingle();
  if (error) return null;
  return (data as Group | null) ?? null;
}

/**
 * Create a pending group. Returns the existing group instead of inserting a
 * duplicate, so the UI can offer "Follow it instead" without guessing.
 */
export async function createGroup(input: {
  type: GroupType;
  state_name: string;
  lga_name: string;
  street_name: string;
  description: string;
  cover_url: string | null;
  created_by: string;
}): Promise<{ group: Group | null; existing: Group | null; error: string | null }> {
  const existing = await findGroup(input);
  if (existing) return { group: null, existing, error: null };

  const { data, error } = await db
    .from("groups")
    .insert({
      type: input.type,
      state_name: input.state_name,
      lga_name: input.type === "state" ? "" : input.lga_name,
      street_name: input.type === "street" ? input.street_name.trim().replace(/\s+/g, " ") : "",
      description: input.description.trim().slice(0, 500),
      cover_url: input.cover_url,
      created_by: input.created_by,
      status: "pending",
    })
    .select(GROUP_COLUMNS)
    .maybeSingle();

  if (error) {
    /* A simultaneous submit from another phone hit the unique index first. */
    if (error.code === "23505") {
      return { group: null, existing: await findGroup(input), error: null };
    }
    return { group: null, existing: null, error: errorMessage(error, "Could not create this group.") };
  }

  return { group: data as Group, existing: null, error: null };
}

export async function listGroups(filters: {
  search?: string;
  type?: GroupType | "all";
  state?: string;
} = {}): Promise<Group[]> {
  let query = db.from("groups").select(GROUP_COLUMNS).eq("status", "approved");
  if (filters.type && filters.type !== "all") query = query.eq("type", filters.type);
  if (filters.state) query = query.eq("state_name", filters.state);
  const term = escapeLike(filters.search ?? "").slice(0, 60);
  if (term) query = query.ilike("name", `%${term}%`);

  const { data, error } = await query
    .order("members_count", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(60);

  if (error) throw new Error("Could not load groups. Check your connection.");
  return (data ?? []) as Group[];
}

export async function listFollowedGroups(): Promise<Group[]> {
  const { data: follows, error } = await db.from("group_follows").select("group_id");
  if (error) return [];
  const ids = ((follows ?? []) as { group_id: string }[]).map((row) => row.group_id);
  if (!ids.length) return [];

  const { data } = await db.from("groups").select(GROUP_COLUMNS).in("id", ids).order("name");
  return (data ?? []) as Group[];
}

export async function listPendingGroups(): Promise<Group[]> {
  const { data, error } = await db
    .from("groups")
    .select(GROUP_COLUMNS)
    .eq("status", "pending")
    .order("created_at", { ascending: true })
    .limit(100);
  if (error) return [];
  return (data ?? []) as Group[];
}

export async function followGroup(groupId: string): Promise<{ error: string | null }> {
  const { error } = await db.from("group_follows").insert({ group_id: groupId });
  if (error && error.code !== "23505") return { error: errorMessage(error, "Could not follow this group.") };
  return { error: null };
}

export async function unfollowGroup(groupId: string): Promise<{ error: string | null }> {
  const { error } = await db.from("group_follows").delete().eq("group_id", groupId);
  return { error: error ? errorMessage(error, "Could not unfollow this group.") : null };
}

export async function setGroupStatus(groupId: string, status: "approved" | "rejected"): Promise<{ error: string | null }> {
  const { data, error } = await db.from("groups").update({ status }).eq("id", groupId).select("id");

  if (error) return { error: errorMessage(error, "Could not update this group.") };
  /* RLS filters the row for anyone who is not a group admin: no row updated. */
  if (!data || data.length === 0) return { error: "Only group admins can approve groups." };
  return { error: null };
}

export async function isGroupAdmin(): Promise<boolean> {
  try {
    const { data, error } = await db.rpc("is_group_admin");
    if (error) return false;
    return data === true;
  } catch {
    return false;
  }
}

export async function groupPosts(groupId: string, limit = 20): Promise<GroupPost[]> {
  const { data, error } = await db
    .from("posts")
    .select("id,author_id,body,media_path,likes_count,created_at")
    .eq("group_id", groupId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) return [];

  const posts = (data ?? []) as GroupPost[];
  const ids = [...new Set(posts.map((post) => post.author_id))];
  if (ids.length) {
    const { data: profiles } = await db.from("profiles").select("id,display_name,username").in("id", ids);
    const names = new Map(
      ((profiles ?? []) as { id: string; display_name: string | null; username: string | null }[]).map((row) => [
        row.id,
        row.display_name || row.username || "Neighbour",
      ]),
    );
    posts.forEach((post) => {
      post.author = names.get(post.author_id) ?? "Neighbour";
    });
  }
  return posts;
}

/* ---------------------------------------------------------------- location */

export type LocatedPlace = {
  latitude: number;
  longitude: number;
  state: string;
  lga: string;
  street: string;
  display: string;
  error?: string;
};

const normalise = (value: string) =>
  value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** Match Nominatim's state name to the official list ("FCT - Abuja" included). */
export function matchStateName(candidate: string, states: string[]): string {
  const target = normalise(candidate).replace(/\s+state$/, "");
  if (!target) return "";

  const fct = states.find((state) => normalise(state) === "fct abuja");
  if (
    target === "fct" ||
    target === "abuja" ||
    target === "fct abuja" ||
    target.startsWith("federal capital territory")
  ) {
    return fct ?? "";
  }

  return states.find((state) => normalise(state).replace(/\s+state$/, "") === target) ?? "";
}

/** Match a reverse-geocoded county/district to an official LGA of that state. */
export function matchLgaName(candidate: string, lgas: string[]): string {
  const target = normalise(candidate).replace(/\s+lga$/, "").replace(/\s+local government area$/, "");
  if (!target) return "";
  return lgas.find((lga) => normalise(lga).replace(/\s+lga$/, "") === target) ?? "";
}

function geolocationMessage(error: GeolocationPositionError): string {
  if (error.code === error.PERMISSION_DENIED) {
    return "Location access was denied. Pick your state and LGA manually.";
  }
  if (error.code === error.TIMEOUT) return "Finding your location took too long. Pick your state and LGA manually.";
  return "Your location is unavailable right now. Pick your state and LGA manually.";
}

/**
 * [Use My Current Location]: coordinates plus the street/state/LGA OpenStreetMap
 * can name. It is only a helper — the user always confirms the dropdowns.
 */
export async function locatePlace(): Promise<LocatedPlace> {
  if (!navigator.geolocation) {
    throw new Error("This device cannot share a location. Pick your state and LGA manually.");
  }

  const position = await new Promise<GeolocationPosition>((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, (error) => reject(new Error(geolocationMessage(error))), {
      enableHighAccuracy: true,
      timeout: 15000,
      maximumAge: 60000,
    });
  });

  const { latitude, longitude } = position.coords;
  const blank: LocatedPlace = { latitude, longitude, state: "", lga: "", street: "", display: "" };

  try {
    const response = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&addressdetails=1&lat=${latitude}&lon=${longitude}`,
      { headers: { Accept: "application/json" } },
    );
    if (!response.ok) throw new Error("lookup failed");
    const body = (await response.json()) as { address?: Record<string, string>; display_name?: string };
    const address = body.address ?? {};
    return {
      latitude,
      longitude,
      state: address["state"] ?? address["region"] ?? "",
      lga:
        address["county"] ??
        address["state_district"] ??
        address["city_district"] ??
        address["city"] ??
        address["town"] ??
        "",
      street: address["road"] ?? address["pedestrian"] ?? address["residential"] ?? address["footway"] ?? "",
      display: body.display_name ?? "",
    };
  } catch {
    return { ...blank, error: "We found your coordinates but could not name the area. Pick your state and LGA below." };
  }
}

/** The signed-in user's id, or "" when signed out. */
export async function currentUserId(): Promise<string> {
  const { data } = await supabase.auth.getUser();
  return data.user?.id ?? "";
}
