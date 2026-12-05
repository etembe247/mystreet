/**
 * Group earnings, drawn from the group monetization section of the ledger
 * migration. Only the group's creator sees this card, and the database refuses
 * public.group_dashboard for anybody else.
 */
import { db } from "@/lib/supabase";
import { $, busy, esc, toast } from "./ui";

type Dashboard = {
  ok?: boolean;
  type?: string;
  monetized?: boolean;
  fee_paid?: boolean;
  age_days?: number;
  total_visits?: number;
  visits_this_month?: number;
  verified_business_count?: number;
  today_earnings?: number;
  month_earnings?: number;
  pending_earnings?: number;
  lifetime_earnings?: number;
  missing?: string[];
};

type EarningRow = {
  id: string;
  period_type: string;
  period_start: string;
  visits: number;
  amount: number | string;
  status: string;
};

const n = (value: unknown) => {
  const num = Number(value);
  return Number.isFinite(num) ? num : 0;
};

const coins = (value: number) => `${n(value).toLocaleString(undefined, { maximumFractionDigits: 2 })} coins`;

const STATUS_LABELS: Record<string, string> = {
  pending: "Holding",
  available: "Available",
  paid: "Paid",
  zero: "No earnings",
};

export function earningsCardHtml(groupId: string): string {
  return `<div class="settings-card" id="groupEarnings" data-group-earnings="${esc(groupId)}">
    <div class="settings-title">Group earnings</div>
    <div id="groupEarningsBody"><p class="tiny-note">Loading…</p></div>
  </div>`;
}

function dashboardHtml(dashboard: Dashboard, rows: EarningRow[]): string {
  const missing = Array.isArray(dashboard.missing) ? dashboard.missing : [];
  const monetized = dashboard.monetized === true;
  const feePaid = dashboard.fee_paid === true;
  const feeApplies = dashboard.type === "football" || dashboard.type === "state";
  const qualified = dashboard.ok === true;

  const history = rows.length
    ? rows
        .map(
          (row) => `<div class="setting-row">
            <div><strong>${esc(coins(n(row.amount)))}</strong><span>${esc(row.period_type)} · ${esc(row.period_start)} · ${n(row.visits).toLocaleString()} visits</span></div>
            <span class="check-mark">${esc(STATUS_LABELS[row.status] ?? row.status)}</span>
          </div>`,
        )
        .join("")
    : `<p class="tiny-note">No earnings recorded yet. Visits from members who followed for more than a day count.</p>`;

  return `
    <div class="setting-row"><div><strong>${esc(coins(n(dashboard.today_earnings)))}</strong><span>Today</span></div>
      <span class="check-mark">${monetized ? "Monetized" : "Not monetized"}</span></div>
    <div class="setting-row"><div><strong>${esc(coins(n(dashboard.month_earnings)))}</strong><span>This month</span></div></div>
    <div class="setting-row"><div><strong>${esc(coins(n(dashboard.pending_earnings)))}</strong><span>In the three-day hold</span></div></div>
    <div class="setting-row"><div><strong>${esc(coins(n(dashboard.lifetime_earnings)))}</strong><span>Lifetime earnings</span></div></div>
    <p class="tiny-note">${n(dashboard.total_visits).toLocaleString()} lifetime visits · ${n(dashboard.visits_this_month).toLocaleString()} this month · ${n(dashboard.verified_business_count).toLocaleString()} verified businesses.</p>
    ${
      qualified
        ? ""
        : `<p class="tiny-note">Still required before monetization: ${esc(missing.join(", ") || "group requirements")}.</p>`
    }
    ${
      feeApplies && !feePaid
        ? `<button class="button-secondary full-width" id="groupPayFee" type="button">Pay activation fee — 100 coins</button>`
        : ""
    }
    ${
      monetized
        ? ""
        : `<button class="button-primary full-width" id="groupActivate" type="button" style="margin-top:8px">Turn on group monetization</button>`
    }
    <div class="settings-title" style="margin-top:16px">Earnings history</div>
    ${history}`;
}

async function bind(groupId: string): Promise<void> {
  const holder = $("groupEarningsBody");
  if (!holder) return;

  const payFee = $<HTMLButtonElement>("groupPayFee");
  if (payFee) {
    payFee.onclick = async () => {
      busy(payFee, true, "Paying…");
      const { error } = await db.rpc("pay_group_activation", { _group: groupId });
      busy(payFee, false);
      if (error) return toast(error.message);
      toast("Activation fee paid.");
      await loadGroupEarnings(groupId);
    };
  }

  const activate = $<HTMLButtonElement>("groupActivate");
  if (activate) {
    activate.onclick = async () => {
      busy(activate, true, "Checking…");
      const { data, error } = await db.rpc("activate_group_monetization", { _group: groupId });
      busy(activate, false);
      if (error) return toast(error.message);
      const result = data as { ok?: boolean; reason?: string } | null;
      if (!result?.ok) {
        return toast(
          result?.reason === "fee_required"
            ? "Pay the 100-coin activation fee first."
            : result?.reason === "already_active"
              ? "Monetization is already on."
              : "This group does not meet the requirements yet.",
        );
      }
      toast("Group monetization is on.");
      await loadGroupEarnings(groupId);
    };
  }
}

export async function loadGroupEarnings(groupId: string): Promise<void> {
  const holder = $("groupEarningsBody");
  if (!holder) return;

  const { data, error } = await db.rpc("group_dashboard", { _group: groupId });
  if (error) {
    holder.innerHTML = `<p class="tiny-note">${esc(error.message)}</p>`;
    return;
  }

  const { data: rows } = await db
    .from("group_earnings")
    .select("id,period_type,period_start,visits,amount,status")
    .eq("group_id", groupId)
    .order("period_start", { ascending: false })
    .limit(10);

  holder.innerHTML = dashboardHtml((data ?? {}) as Dashboard, (rows ?? []) as EarningRow[]);
  await bind(groupId);
}
