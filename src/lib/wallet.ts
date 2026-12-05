/**
 * Wallet, referrals and earnings — the typed browser side of
 * supabase/migrations/20261206000000_monetization_ledger.sql.
 *
 * Every number here is computed by Postgres. This module never adds, subtracts
 * or rounds a coin amount: it calls the database functions that do it inside a
 * transaction, with row locks and idempotency keys. A browser cannot change a
 * balance, and RLS keeps every wallet private to its owner.
 */
import { db } from "@/lib/supabase";

export type WalletSummary = {
  purchased: number;
  promo: number;
  available: number;
  locked: number;
  pending: number;
  reserved: number;
  lifetime_earned: number;
  spent: number;
  withdrawn: number;
  is_monetized: boolean;
  referral_code: string | null;
  total_followers: number;
  active_followers: number;
};

export type CoinTransaction = {
  id: string;
  bucket: string;
  kind: string;
  amount: number | string;
  direction: "credit" | "debit";
  balance_after: number | string;
  description: string;
  reference: string | null;
  created_at: string;
};

export type ReferralSummary = {
  invited: number;
  rewarded: number;
  pending: number;
  earned: number;
};

const n = (value: unknown) => {
  const num = Number(value);
  return Number.isFinite(num) ? num : 0;
};

function message(error: { message?: string } | null, fallback: string): string {
  const text = (error?.message ?? "").toLowerCase();
  if (!error) return fallback;
  if (text.includes("not enough coins")) return error.message!;
  if (text.includes("withdrawals open")) return error.message!;
  if (text.includes("already")) return error.message!;
  if (text.includes("not allowed") || error.message?.includes("permission denied")) {
    return "You are not allowed to do that.";
  }
  return error.message || fallback;
}

export async function walletSummary(): Promise<WalletSummary | null> {
  const { data, error } = await db.rpc("wallet_summary");
  if (error || !data) return null;
  const raw = data as Record<string, unknown>;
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
    referral_code: (raw["referral_code"] as string | null) ?? null,
    total_followers: n(raw["total_followers"]),
    active_followers: n(raw["active_followers"]),
  };
}

export async function listTransactions(limit = 20): Promise<CoinTransaction[]> {
  const { data, error } = await db
    .from("coin_transactions")
    .select("id,bucket,kind,amount,direction,balance_after,description,reference,created_at")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) return [];
  return (data ?? []) as CoinTransaction[];
}

export async function referralSummary(): Promise<ReferralSummary> {
  const { data } = await db.from("referrals").select("status,inviter_reward");
  const rows = (data ?? []) as { status: string; inviter_reward: number | string }[];
  const rewarded = rows.filter((row) => row.status === "rewarded");
  return {
    invited: rows.length,
    rewarded: rewarded.length,
    pending: rows.filter((row) => row.status === "pending").length,
    earned: rewarded.reduce((total, row) => total + n(row.inviter_reward), 0),
  };
}

export async function activateMonetization(): Promise<{ ok: boolean; message: string }> {
  const { data, error } = await db.rpc("activate_monetization");
  if (error) return { ok: false, message: message(error, "Could not activate monetization.") };
  const result = data as { ok?: boolean; reason?: string; released?: number } | null;
  if (!result?.ok) {
    return {
      ok: false,
      message:
        result?.reason === "already_monetized"
          ? "Monetization is already active on this account."
          : "Could not activate monetization.",
    };
  }
  return {
    ok: true,
    message: result.released
      ? `Monetization active. ${result.released} locked coins were released.`
      : "Monetization active.",
  };
}

export async function applyReferralCode(code: string): Promise<{ ok: boolean; message: string }> {
  const { data, error } = await db.rpc("apply_referral", { _code: code });
  if (error) return { ok: false, message: message(error, "Could not apply that invitation.") };
  const result = data as { ok?: boolean; reason?: string; status?: string } | null;
  if (!result?.ok) {
    const reason = result?.reason;
    return {
      ok: false,
      message:
        reason === "unknown_code"
          ? "That invitation code was not found."
          : reason === "self_referral"
            ? "You cannot use your own invitation code."
            : reason === "already_referred"
              ? "An invitation has already been recorded for this account."
              : "Could not apply that invitation.",
    };
  }
  return {
    ok: true,
    message:
      result.status === "rewarded"
        ? "Invitation accepted. The rewards are locked until monetization is activated."
        : "Invitation recorded. Rewards unlock once your email is confirmed.",
  };
}

/** Records that this account was active today (active-follower rewards). */
export async function touchActivity(): Promise<void> {
  try {
    await db.rpc("touch_activity");
  } catch {
    /* a missing migration must never break sign-in */
  }
}

/** Applies `?ref=CODE` once, after the visitor has an account and a session. */
export async function captureReferralFromUrl(): Promise<string | null> {
  try {
    const url = new URL(window.location.href);
    const code = (url.searchParams.get("ref") ?? "").trim();
    if (!code) return null;
    if (sessionStorage.getItem("my-street:referral-applied") === code) return null;
    const result = await applyReferralCode(code);
    sessionStorage.setItem("my-street:referral-applied", code);
    return result.message;
  } catch {
    return null;
  }
}
