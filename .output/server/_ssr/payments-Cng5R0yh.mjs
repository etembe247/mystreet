import { n as supabase, t as db } from "./supabase-D0N7m_tL.mjs";
import { v as uploadMedia } from "./ui-BxtIgrSU.mjs";
//#region node_modules/.nitro/vite/services/ssr/assets/payments-Cng5R0yh.js
/**
* Manual bank transfers — the browser side of
* supabase/migrations/20261207000000_manual_bank_deposits.sql.
*
* Nothing here credits a wallet. A member uploads a receipt and declares the
* transfer; only an administrator's approval (a SECURITY DEFINER function)
* writes coins through the ledger. Every amount is recalculated by Postgres.
*/
/** The only account members may send money to. */
var OFFICIAL_ACCOUNT = {
	name: "Peter etembe dan",
	bank: "OPay",
	number: "7034165194",
	currency: "NGN"
};
var MIN_WITHDRAWAL = 1e3;
var WITHDRAWAL_FEE_RATE = .25;
var NIGERIAN_BANKS = [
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
	"Zenith Bank"
];
var n = (value) => {
	const num = Number(value);
	return Number.isFinite(num) ? num : 0;
};
function fail(error, fallback) {
	return {
		ok: false,
		message: error?.message || fallback
	};
}
/** A token that identifies one submission, so a retry never creates a second row. */
var newDepositToken = () => typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `dep-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
async function submitDeposit(input) {
	const { data: auth } = await supabase.auth.getUser();
	const user = auth.user;
	if (!user) return {
		ok: false,
		message: "Sign in first."
	};
	if (!Number.isFinite(input.amount) || input.amount < 500) return {
		ok: false,
		message: `The minimum purchase is 500 coins (₦500).`
	};
	if (!input.receipt) return {
		ok: false,
		message: "Attach the transfer receipt."
	};
	const extension = input.receipt.name.split(".").pop()?.toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg";
	const path = `${user.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${extension}`;
	const upload = await uploadMedia("payment-receipts", path, input.receipt, { contentType: input.receipt.type || "image/jpeg" });
	if (upload.error || !upload.url) return {
		ok: false,
		message: `The receipt could not be uploaded: ${upload.error?.message ?? "try again"}`
	};
	const { data, error } = await db.rpc("submit_coin_deposit", {
		_amount: input.amount,
		_receipt_path: upload.url,
		_client_token: input.clientToken,
		_narration: input.narration ?? ""
	});
	if (error) return fail(error, "The deposit could not be recorded.");
	const result = data;
	if (!result?.ok) return {
		ok: false,
		message: "The deposit could not be recorded."
	};
	return {
		ok: true,
		message: `${n(result.coins)} coins are awaiting review. You will be notified once the transfer is confirmed.`,
		coins: n(result.coins)
	};
}
async function listMyDeposits(limit = 8) {
	const { data, error } = await db.from("coin_deposits").select("id,amount,coins,receipt_path,narration,status,review_note,created_at,reviewed_at").order("created_at", { ascending: false }).limit(limit);
	if (error) return [];
	return (data ?? []).map((row) => ({
		...row,
		amount: n(row.amount),
		coins: n(row.coins)
	}));
}
async function withdrawalEligibility() {
	const { data, error } = await db.rpc("withdrawal_eligibility");
	if (error || !data) return {
		eligible: false,
		resident: false,
		business: false,
		blocked: false,
		reason: "unknown"
	};
	const raw = data;
	return {
		eligible: raw["eligible"] === true,
		resident: raw["resident"] === true,
		business: raw["business"] === true,
		blocked: raw["blocked"] === true,
		reason: raw["reason"] ?? ""
	};
}
async function requestWithdrawal(input) {
	const { data, error } = await db.rpc("request_withdrawal", {
		_amount: input.amount,
		_bank_name: input.bankName,
		_account_number: input.accountNumber,
		_account_name: input.accountName,
		_phone: input.phone ?? ""
	});
	if (error) return fail(error, "The withdrawal could not be requested.");
	const result = data;
	if (!result?.ok) return {
		ok: false,
		message: "The withdrawal could not be requested."
	};
	return {
		ok: true,
		message: "Withdrawal requested.",
		net: n(result.net),
		fee: n(result.fee)
	};
}
async function listMyWithdrawals(limit = 8) {
	const { data, error } = await db.from("withdrawals").select("id,amount,fee,net,bank_name,account_number,account_name,status,reference,review_note,period,created_at").order("created_at", { ascending: false }).limit(limit);
	if (error) return [];
	return (data ?? []).map((row) => ({
		...row,
		amount: n(row.amount),
		fee: n(row.fee),
		net: n(row.net)
	}));
}
/** Owners only: the database refuses this for anybody else. */
async function adminDeposits(status, limit = 50, offset = 0) {
	const { data, error } = await db.rpc("admin_coin_deposits", {
		_status: status,
		_limit: limit,
		_offset: offset
	});
	if (error || !data) return {
		rows: [],
		total: 0
	};
	const payload = data;
	return {
		rows: (payload.rows ?? []).map((row) => ({
			...row,
			amount: n(row.amount),
			coins: n(row.coins)
		})),
		total: n(payload.total)
	};
}
async function adminWithdrawals(status, limit = 50, offset = 0) {
	const { data, error } = await db.rpc("admin_withdrawals", {
		_status: status,
		_limit: limit,
		_offset: offset
	});
	if (error || !data) return {
		rows: [],
		total: 0
	};
	const payload = data;
	return {
		rows: (payload.rows ?? []).map((row) => ({
			...row,
			amount: n(row.amount),
			fee: n(row.fee),
			net: n(row.net)
		})),
		total: n(payload.total)
	};
}
async function reviewDeposit(id, approve, note) {
	const { error } = await db.rpc("review_coin_deposit", {
		_id: id,
		_approve: approve,
		_note: note
	});
	if (error) return fail(error, "The deposit could not be reviewed.");
	return {
		ok: true,
		message: approve ? "Deposit approved and coins credited." : "Deposit rejected."
	};
}
async function reviewWithdrawal(id, approve, note) {
	const { error } = await db.rpc("review_withdrawal", {
		_id: id,
		_approve: approve,
		_note: note,
		_reference: null
	});
	if (error) return fail(error, "The withdrawal could not be reviewed.");
	return {
		ok: true,
		message: approve ? "Approved. Send the money to the member's bank, then mark it as paid." : "Rejected. Reserved coins were returned to the member."
	};
}
async function markWithdrawalPaid(id, reference) {
	const { error } = await db.rpc("mark_withdrawal_paid", {
		_id: id,
		_reference: reference
	});
	if (error) return fail(error, "The withdrawal could not be marked as paid.");
	return {
		ok: true,
		message: "Withdrawal marked as paid."
	};
}
async function paymentOverview() {
	const { data, error } = await db.rpc("payment_overview");
	if (error || !data) return null;
	const raw = data;
	const pick = (key) => n(raw[key]);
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
		rejected_withdrawals: pick("rejected_withdrawals")
	};
}
//#endregion
export { adminDeposits as a, listMyWithdrawals as c, paymentOverview as d, requestWithdrawal as f, withdrawalEligibility as g, submitDeposit as h, WITHDRAWAL_FEE_RATE as i, markWithdrawalPaid as l, reviewWithdrawal as m, NIGERIAN_BANKS as n, adminWithdrawals as o, reviewDeposit as p, OFFICIAL_ACCOUNT as r, listMyDeposits as s, MIN_WITHDRAWAL as t, newDepositToken as u };
