/**
 * Account helpers for the existing MY STREET sign-in modal.
 *
 * Profiles are created by the `on_auth_user_created` database trigger, so
 * these helpers fill in the real username, display name and avatar instead of
 * inserting a duplicate row. Every function throws an Error whose message is
 * safe to show to the user.
 */
import { lovable } from "@/integrations/lovable/index";
import { db, supabase } from "@/lib/supabase";

const USERNAME_RE = /^[a-z0-9_]{3,20}$/;

export type ProfileRow = {
  id: string;
  display_name: string;
  username: string | null;
  community_id: string | null;
  avatar_path: string | null;
  avatar_url: string | null;
  bio: string;
  phone: string | null;
  phone_verified: boolean;
  address_verified: boolean;
  identity_verified: boolean;
  nearby_opt_in: boolean;
  allow_dm: boolean;
  phone_public: boolean;
};

const cleanUsername = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 20);

function friendlyAuthError(message: string): string {
  const text = message.toLowerCase();
  if (text.includes("already registered") || text.includes("already exists")) {
    return "An account with this email already exists. Sign in instead.";
  }
  if (text.includes("invalid login") || text.includes("invalid credentials")) {
    return "Wrong email or password.";
  }
  if (text.includes("email not confirmed")) {
    return "Confirm your email first — open the link we sent you.";
  }
  if (text.includes("rate limit") || text.includes("too many")) {
    return "Too many attempts. Wait a minute and try again.";
  }
  if (text.includes("password")) {
    return "That password is not strong enough. Use at least 6 characters.";
  }
  return message;
}

async function usernameAvailable(username: string): Promise<boolean> {
  const { data, error } = await db
    .from("profiles")
    .select("id")
    .eq("username", username)
    .maybeSingle();
  if (error) return false;
  return !data;
}

/** "dan peter" -> dan_peter, then dan_peter23, ... until the database accepts it. */
async function uniqueUsername(base: string): Promise<string> {
  let stem = cleanUsername(base);
  if (stem.length < 3) stem = cleanUsername(`${stem}neighbour`);
  stem = stem.slice(0, 18);

  for (let attempt = 0; attempt < 25; attempt += 1) {
    const suffix = attempt === 0 ? "" : String(Math.floor(10 + Math.random() * 90));
    const candidate = `${stem.slice(0, 20 - suffix.length)}${suffix}`;
    if (USERNAME_RE.test(candidate) && (await usernameAvailable(candidate))) return candidate;
  }
  return `${stem.slice(0, 13)}${Date.now().toString().slice(-6)}`.slice(0, 20);
}

export async function logActivity(
  userId: string,
  type: string,
  description: string,
): Promise<void> {
  if (!userId) return;
  try {
    await db.from("activities").insert({
      user_id: userId,
      type: type.slice(0, 40),
      description: description.slice(0, 300),
    });
  } catch {
    /* Activity history is best effort: never block the action itself. */
  }
}

/**
 * Create an email account: email, password, username and display name only.
 * No location is asked for at signup — a neighbour follows the places they
 * choose later, wherever they live.
 */
export async function signUpWithEmail(
  email: string,
  password: string,
  username: string,
  display_name: string,
): Promise<{ needsEmailConfirmation: boolean }> {
  const cleanEmail = email.trim().toLowerCase();
  const name = display_name.trim().slice(0, 40);

  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(cleanEmail)) {
    throw new Error("Enter a valid email address.");
  }
  if (password.length < 6) {
    throw new Error("Your password needs at least 6 characters.");
  }

  const handle = cleanUsername(username);
  if (!handle) {
    throw new Error("Choose a username.");
  }
  if (!USERNAME_RE.test(handle)) {
    throw new Error("Username must be 3–20 letters, numbers or underscores.");
  }
  if (!(await usernameAvailable(handle))) {
    throw new Error("Username taken");
  }

  const { data, error } = await supabase.auth.signUp({
    email: cleanEmail,
    password,
    options: {
      emailRedirectTo: window.location.origin,
      data: { display_name: name || handle, username: handle },
    },
  });
  if (error) throw new Error(friendlyAuthError(error.message));

  if (data.user && data.session) {
    const { error: profileError } = await db
      .from("profiles")
      .update({ display_name: name || handle, username: handle })
      .eq("id", data.user.id);

    if (profileError) {
      /* A raced username must not cost the user their account. */
      const { error: nameError } = await db
        .from("profiles")
        .update({ display_name: name || handle })
        .eq("id", data.user.id);
      if (nameError) {
        throw new Error(
          "Your account was created, but your profile could not be saved. Sign in to finish setting it up.",
        );
      }
    }

    await logActivity(data.user.id, "signup", "Joined My Street");
  }

  return { needsEmailConfirmation: !data.session };
}

export async function signInWithEmail(email: string, password: string): Promise<void> {
  const { data, error } = await supabase.auth.signInWithPassword({
    email: email.trim().toLowerCase(),
    password,
  });
  if (error) throw new Error(friendlyAuthError(error.message));
  if (data.user) await logActivity(data.user.id, "login", "Signed in");
}

/**
 * Google sign-in through the project's existing Lovable Cloud OAuth bridge,
 * which already knows the configured redirect URIs. Returns the error instead
 * of throwing because the browser may be redirected mid-flow.
 */
export async function signInWithGoogle(): Promise<{ error: Error | null }> {
  try {
    const result = await lovable.auth.signInWithOAuth("google", {
      redirect_uri: window.location.origin,
    });
    if (result.error) {
      return {
        error:
          result.error instanceof Error
            ? result.error
            : new Error("Google sign-in failed. Please try again."),
      };
    }
    return { error: null };
  } catch (error) {
    return {
      error:
        error instanceof Error ? error : new Error("Google sign-in failed. Please try again."),
    };
  }
}

/**
 * Make sure the signed-in user has a profile row. The database trigger creates
 * one on sign-up; this covers OAuth users and any row the trigger could not
 * create, and fills in the Google name and avatar when they are missing.
 */
export async function ensureProfileForOAuthUser(): Promise<ProfileRow | null> {
  const { data: authData } = await supabase.auth.getUser();
  const user = authData.user;
  if (!user) return null;

  const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
  const metaName =
    typeof meta["display_name"] === "string"
      ? meta["display_name"]
      : typeof meta["full_name"] === "string"
        ? meta["full_name"]
        : "";
  const metaAvatar =
    typeof meta["avatar_url"] === "string"
      ? meta["avatar_url"]
      : typeof meta["picture"] === "string"
        ? meta["picture"]
        : null;
  const emailPrefix = (user.email ?? "").split("@")[0] ?? "";
  const displayName = (metaName || emailPrefix || "Neighbour").trim().slice(0, 40);

  const { data: existing } = await db
    .from("profiles")
    .select("*")
    .eq("id", user.id)
    .maybeSingle();

  if (!existing) {
    const metaUsername = typeof meta["username"] === "string" ? meta["username"] : "";
    const username = await uniqueUsername(metaUsername || displayName || emailPrefix || "neighbour");

    const { data: created, error } = await db
      .from("profiles")
      .insert({
        id: user.id,
        display_name: displayName,
        username,
        avatar_url: metaAvatar,
      })
      .select("*")
      .maybeSingle();

    if (error) {
      /* The trigger may have won the race: read the row it created. */
      const { data: raced } = await db
        .from("profiles")
        .select("*")
        .eq("id", user.id)
        .maybeSingle();
      return (raced as ProfileRow | null) ?? null;
    }

    await logActivity(user.id, "signup", "Joined My Street");
    return created as ProfileRow;
  }

  const patch: Record<string, unknown> = {};
  if (!existing.avatar_url && metaAvatar) patch["avatar_url"] = metaAvatar;
  if (!existing.display_name && displayName) patch["display_name"] = displayName;

  if (Object.keys(patch).length) {
    const { data: updated } = await db
      .from("profiles")
      .update(patch)
      .eq("id", user.id)
      .select("*")
      .maybeSingle();
    if (updated) return updated as ProfileRow;
  }

  return existing as ProfileRow;
}

export async function logOut(): Promise<void> {
  const { error } = await supabase.auth.signOut();
  if (error) throw new Error(error.message);
}
