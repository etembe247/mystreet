/**
 * Manual bank transfers — the browser side of
 * supabase/migrations/20261207000000_manual_bank_deposits.sql.
 *
 * Nothing here credits a wallet. A member uploads a receipt and declares the
 * transfer; only an administrator's approval (a SECURITY DEFINER function)
 * writes coins through the ledger. Every amount is recalculated by Postgres.
 */
import { db, supabase } from "@/lib/supabase";
import { uploadMedia } from "@/mesh/storage";

/** The only account members may send money to. */
export const OFFICIAL_ACCOUNT = {
  name: "Peter etembe dan",
  bank: "OPay",
  number: "7034165194",
  currency: "NGN",
} as const;

/** 1 coin = ₦1. Kept here for display only; the database does the arithmetic. */
export const NAIRA_PER_COIN = 1;
export const MIN_DEPOSIT = 500;
export const MIN_WITHDRAWAL = 1000;
export const WITHDRAWAL_FEE_RATE = 0.25;

export const NIGERIAN_BANKS = [
  "Access Bank",
  "Citibank Nigeria",
  "Ecobank Nigeria",
  "Fidelity Bank",
  "First Bank of Nigeria",
  "First City Monument Bank (FCMB)",
  "Globus Bank",
  "Guaranty Trust Bank (GTBank)",
  "Heritage Bank",
  "Jaiz Bank",
  "Keystone Bank",
  "Kuda Microfinance Bank",
  "Moniepoint Microfinance Bank",
  "OPay",
  "PalmPay",
  "Parallex Bank",
  "Polaris Bank",
  "PremiumTrust Bank",
  "Providus Bank",
  "Sparkle Microfinance Bank",
  "Stanbic IBTC Bank",
  "Standard Chartered Bank",
  "Sterling Bank",
  "SunTrust Bank",
  "Taj Bank",
  "Titan Trust Bank",
  "Union Bank of Nigeria",
  "United Bank for Africa (UBA)",
  "Unity Bank",
  "Wema Bank",
  "Zenith Bank",
];

export type DepositRow = {
  id: string;
  amount: number;
  coins: number;
  receipt_path: string;
  narration: string;
  status: "pending" | "approved" | "rejected";
  review_note: string;
  created_at: string;
  reviewed_at: string | null;
};

export type WithdrawalRow = {
  id: string;
  amount: number;
  fee: number;
  net: number;
  bank_name: string;
  account_number: string;
  account_name: string;
  phone?: string;
  status: string;
  reference?: string | null;
  review_note?: string;
  period: string;
  created_at: string;
};

export type WithdrawalEligibility = {
  eligible: boolean;
  resident: boolean;
  business: boolean;
  blocked: boolean;
  reason: string;
};

export type AdminDeposit = {
  id: string;
  user_id: string;
  username: string | null;
  display_name: string | null;
  verified_resident: boolean;
  amount: number;
  coins: number;
  receipt_path: string;
  narration: string;
  status: string;
  review_note: string;
  created_at: string;
  reviewed_at: string | null;
};

export type AdminWithdrawal = {
  id: string;
  user_id: string;
  username: string | null;
  display_name: string | null;
  verification: string;
  amount: number;
  fee: number;
  net: number;
  bank_name: string;
  account_number: string;
  account_name: string;
  phone: string;
  status: string;
  reference: string | null;
  review_note: string;
  created_at: string;
  reviewed_at: string | null;
  paid_at: string | null;
};

export type PaymentOverview = {
  pending_deposits: number;
  pending_deposit_coins: number;
  approved_deposits: number;
  rejected_deposits: number;
  approved_deposit_coins: number;
  pending_withdrawals: number;
  pending_withdrawal_coins: number;
  approved_withdrawals: number;
  paid_withdrawals: number;
  paid_withdrawal_coins: number;
  rejected_withdrawals: number;
};

const n = (value: unknown) => {
  const num = Number(value);
  return Number.isFinite(num) ? num : 0;
};

function fail(error: { message?: string } | null, fallback: string) {
  return { ok: false as const, message: error?.message || fallback };
}

/** A token that identifies one submission, so a retry never creates a second row. */
export const newDepositToken = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `dep-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

export async function submitDeposit(input: {
  amount: number;
  receipt: File;
  clientToken: string;
  narration?: string;
}): Promise<{ ok: boolean; message: string; coins?: number }> {
  const { data: auth } = await supabase.auth.getUser();
  const user = auth.user;
  if (!user) return { ok: false, message: "Sign in first." };
  if (!Number.isFinite(input.amount) || input.amount < MIN_DEPOSIT) {
    return { ok: false, message: `The minimum purchase is ${MIN_DEPOSIT} coins (₦${MIN_DEPOSIT}).` };
  }
  if (!input.receipt) return { ok: false, message: "Attach the transfer receipt." };

  const extension = input.receipt.name.split(".").pop()?.toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg";
  const path = `${user.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${extension}`;
  const upload = await uploadMedia("payment-receipts", path, input.receipt, {
    contentType: input.receipt.type || "image/jpeg",
  });
  if (upload.error || !upload.url) {
    return {
      ok: false,
      message: `The receipt could not be uploaded: ${upload.error?.message ?? "try again"}`,
    };
  }

  const { data, error } = await db.rpc("submit_coin_deposit", {
    _amount: input.amount,
    _receipt_path: upload.url,
    _client_token: input.clientToken,
    _narration: input.narration ?? "",
  });
  if (error) return fail(error, "The deposit could not be recorded.");
  const result = data as { ok?: boolean; coins?: number } | null;
  if (!result?.ok) return { ok: false, message: "The deposit could not be recorded." };
  return {
    ok: true,
    message: `${n(result.coins)} coins are awaiting review. You will be notified once the transfer is confirmed.`,
    coins: n(result.coins),
  };
}

export async function listMyDeposits(limit = 8): Promise<DepositRow[]> {
  const { data, error } = await db
    .from("coin_deposits")
    .select("id,amount,coins,receipt_path,narration,status,review_note,created_at,reviewed_at")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) return [];
  return ((data ?? []) as DepositRow[]).map((row) => ({ ...row, amount: n(row.amount), coins: n(row.coins) }));
}

export async function withdrawalEligibility(): Promise<WithdrawalEligibility> {
  const { data, error } = await db.rpc("withdrawal_eligibility");
  if (error || !data) {
    return { eligible: false, resident: false, business: false, blocked: false, reason: "unknown" };
  }
  const raw = data as Record<string, unknown>;
  return {
    eligible: raw["eligible"] === true,
    resident: raw["resident"] === true,
    business: raw["business"] === true,
    blocked: raw["blocked"] === true,
    reason: (raw["reason"] as string) ?? "",
  };
}

export async function requestWithdrawal(input: {
  amount: number;
  bankName: string;
  accountNumber: string;
  accountName: string;
  phone?: string;
}): Promise<{ ok: boolean; message: string; net?: number; fee?: number }> {
  const { data, error } = await db.rpc("request_withdrawal", {
    _amount: input.amount,
    _bank_name: input.bankName,
    _account_number: input.accountNumber,
    _account_name: input.accountName,
    _phone: input.phone ?? "",
  });
  if (error) return fail(error, "The withdrawal could not be requested.");
  const result = data as { ok?: boolean; net?: number; fee?: number } | null;
  if (!result?.ok) return { ok: false, message: "The withdrawal could not be requested." };
  return { ok: true, message: "Withdrawal requested.", net: n(result.net), fee: n(result.fee) };
}

export async function listMyWithdrawals(limit = 8): Promise<WithdrawalRow[]> {
  const { data, error } = await db
    .from("withdrawals")
    .select("id,amount,fee,net,bank_name,account_number,account_name,status,reference,review_note,period,created_at")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) return [];
  return ((data ?? []) as WithdrawalRow[]).map((row) => ({
    ...row,
    amount: n(row.amount),
    fee: n(row.fee),
    net: n(row.net),
  }));
}

/** Owners only: the database refuses this for anybody else. */
export async function adminDeposits(
  status: string,
  limit = 50,
  offset = 0,
): Promise<{ rows: AdminDeposit[]; total: number }> {
  const { data, error } = await db.rpc("admin_coin_deposits", {
    _status: status,
    _limit: limit,
    _offset: offset,
  });
  if (error || !data) return { rows: [], total: 0 };
  const payload = data as { rows?: AdminDeposit[]; total?: number };
  return {
    rows: (payload.rows ?? []).map((row) => ({ ...row, amount: n(row.amount), coins: n(row.coins) })),
    total: n(payload.total),
  };
}

export async function adminWithdrawals(
  status: string,
  limit = 50,
  offset = 0,
): Promise<{ rows: AdminWithdrawal[]; total: number }> {
  const { data, error } = await db.rpc("admin_withdrawals", {
    _status: status,
    _limit: limit,
    _offset: offset,
  });
  if (error || !data) return { rows: [], total: 0 };
  const payload = data as { rows?: AdminWithdrawal[]; total?: number };
  return {
    rows: (payload.rows ?? []).map((row) => ({
      ...row,
      amount: n(row.amount),
      fee: n(row.fee),
      net: n(row.net),
    })),
    total: n(payload.total),
  };
}

export async function reviewDeposit(
  id: string,
  approve: boolean,
  note: string,
): Promise<{ ok: boolean; message: string }> {
  const { error } = await db.rpc("review_coin_deposit", {
    _id: id,
    _approve: approve,
    _note: note,
  });
  if (error) return fail(error, "The deposit could not be reviewed.");
  return {
    ok: true,
    message: approve ? "Deposit approved and coins credited." : "Deposit rejected.",
  };
}

export async function reviewWithdrawal(
  id: string,
  approve: boolean,
  note: string,
): Promise<{ ok: boolean; message: string }> {
  const { error } = await db.rpc("review_withdrawal", {
    _id: id,
    _approve: approve,
    _note: note,
    _reference: null,
  });
  if (error) return fail(error, "The withdrawal could not be reviewed.");
  return {
    ok: true,
    message: approve
      ? "Approved. Send the money to the member's bank, then mark it as paid."
      : "Rejected. Reserved coins were returned to the member.",
  };
}

export async function markWithdrawalPaid(
  id: string,
  reference: string,
): Promise<{ ok: boolean; message: string }> {
  const { error } = await db.rpc("mark_withdrawal_paid", { _id: id, _reference: reference });
  if (error) return fail(error, "The withdrawal could not be marked as paid.");
  return { ok: true, message: "Withdrawal marked as paid." };
}

export async function paymentOverview(): Promise<PaymentOverview | null> {
  const { data, error } = await db.rpc("payment_overview");
  if (error || !data) return null;
  const raw = data as Record<string, unknown>;
  const pick = (key: keyof PaymentOverview) => n(raw[key]);
  return {
    pending_deposits: pick("pending_deposits"),
    pending_deposit_coins: pick("pending_deposit_coins"),
    approved_deposits: pick("approved_deposits"),
    rejected_deposits: pick("rejected_deposits"),
    approved_deposit_coins: pick("approved_deposit_coins"),
    pending_withdrawals: pick("pending_withdrawals"),
    pending_withdrawal_coins: pick("pending_withdrawal_coins"),
    approved_withdrawals: pick("approved_withdrawals"),
    paid_withdrawals: pick("paid_withdrawals"),
    paid_withdrawal_coins: pick("paid_withdrawal_coins"),
    rejected_withdrawals: pick("rejected_withdrawals"),
  };
}
