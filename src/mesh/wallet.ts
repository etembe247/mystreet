/**
 * The Wallet section inside the existing Profile page.
 *
 * It adds no new navigation and no new visual language: it is one more
 * `settings-card` built from the same rows, buttons and notes the rest of the
 * app uses. Every value comes from the database, and every button calls a
 * SECURITY DEFINER function from the monetization and bank-transfer migrations.
 *
 * Nothing here can credit coins. A transfer is declared with a receipt and
 * stays pending until an administrator approves it.
 */
import {
  activateMonetization,
  captureReferralFromUrl,
  listTransactions,
  referralSummary,
  touchActivity,
  walletSummary,
  type CoinTransaction,
  type WalletSummary,
} from "@/lib/wallet";
import {
  MIN_DEPOSIT,
  MIN_WITHDRAWAL,
  NAIRA_PER_COIN,
  NIGERIAN_BANKS,
  OFFICIAL_ACCOUNT,
  WITHDRAWAL_FEE_RATE,
  listMyDeposits,
  listMyWithdrawals,
  newDepositToken,
  requestWithdrawal,
  submitDeposit,
  withdrawalEligibility,
  type DepositRow,
  type WithdrawalEligibility,
  type WithdrawalRow,
} from "@/lib/payments";
import { $, busy, confirmAction, esc, fmt, openModal, closeModal, toast } from "./ui";

let bound = false;
let busyNow = false;
let depositToken = newDepositToken();

const coins = (value: number) =>
  `${value.toLocaleString(undefined, { maximumFractionDigits: 2 })} ${value === 1 ? "coin" : "coins"}`;

const naira = (value: number) =>
  `₦${value.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;

const BUCKET_LABELS: Record<string, string> = {
  purchased: "Purchased",
  promo: "Promotional",
  available: "Available",
  locked: "Locked",
  pending: "Pending",
  reserved: "Reserved",
  withdrawn: "Withdrawn",
  spent: "Spent",
};

const KIND_LABELS: Record<string, string> = {
  coin_purchase: "Coins purchased",
  monetization_fee: "Monetization activation",
  monetization_release: "Locked rewards released",
  referral_reward: "Referral reward",
  post_earning: "Post earnings",
  follower_reward: "Follower reward",
  group_earning: "Group earnings",
  group_activation_fee: "Group activation",
  business_verification_fee: "Business verification",
  map_listing_fee: "Map listing",
  group_pin_fee: "Group pin",
  sponsorship_fee: "Sponsorship",
  withdrawal_request: "Withdrawal reserved",
  withdrawal_paid: "Withdrawal paid",
  withdrawal_refund: "Withdrawal returned",
  admin_adjustment: "Adjustment",
  earning_release: "Earnings released",
};

const STATUS_LABELS: Record<string, string> = {
  pending: "Pending",
  requested: "Pending",
  under_review: "Under review",
  approved: "Approved",
  processing: "Processing",
  paid: "Paid",
  rejected: "Rejected",
};

function balancesHtml(wallet: WalletSummary): string {
  const rows: [string, number, string][] = [
    ["Available", wallet.available, "Ready to spend or withdraw"],
    ["Pending", wallet.pending, "Inside the three-day hold"],
    ["Locked", wallet.locked, "Released when you activate monetization"],
    ["Purchased", wallet.purchased, "Bought by bank transfer"],
    ["Promotional", wallet.promo, "Bonus coins"],
    ["Reserved", wallet.reserved, "Held by a withdrawal request"],
  ];

  return `
    <div class="setting-row">
      <div class="setting-icon mint"><svg viewBox="0 0 24 24"><path d="M4 8h16v10H4z" /><path d="M4 8l4-4h8l4 4" /><circle cx="12" cy="13" r="2" /></svg></div>
      <div><strong>${esc(coins(wallet.available))}</strong><span>Available to spend</span></div>
      <span class="check-mark">${wallet.is_monetized ? "Monetized" : "Not monetized"}</span>
    </div>
    ${rows
      .filter(([label]) => label !== "Available")
      .map(
        ([label, value, note]) => `
      <div class="setting-row">
        <div><strong>${value.toLocaleString(undefined, { maximumFractionDigits: 2 })}</strong><span>${esc(label)} — ${esc(note)}</span></div>
      </div>`,
      )
      .join("")}
    <p class="tiny-note">Lifetime earned ${esc(coins(wallet.lifetime_earned))} · spent ${esc(coins(wallet.spent))} · withdrawn ${esc(coins(wallet.withdrawn))}</p>
  `;
}

function transactionsHtml(rows: CoinTransaction[]): string {
  if (!rows.length) return `<p class="tiny-note">No wallet activity yet.</p>`;
  return rows
    .map((row) => {
      const amount = Number(row.amount) || 0;
      const sign = row.direction === "credit" ? "+" : "−";
      return `
        <div class="setting-row">
          <div>
            <strong>${esc(KIND_LABELS[row.kind] ?? row.kind)} ${sign}${amount.toLocaleString(undefined, { maximumFractionDigits: 2 })}</strong>
            <span>${esc(row.description || BUCKET_LABELS[row.bucket] || row.bucket)} · ${esc(fmt(row.created_at))}</span>
          </div>
          <span class="check-mark">${esc(BUCKET_LABELS[row.bucket] ?? row.bucket)}</span>
        </div>`;
    })
    .join("");
}

/* ------------------------------------------------------------------ */
/* Buy coins: the official account, then a declared transfer          */
/* ------------------------------------------------------------------ */

function buyCoinsHtml(wallet: WalletSummary): string {
  return `
    <div class="setting-row">
      <div class="setting-icon mint"><svg viewBox="0 0 24 24"><path d="M4 8h16v10H4z" /><path d="M4 8l4-4h8l4 4" /></svg></div>
      <div><strong>${esc(OFFICIAL_ACCOUNT.name)}</strong><span>${esc(OFFICIAL_ACCOUNT.bank)} · ${esc(OFFICIAL_ACCOUNT.currency)} · 1 coin = ${esc(naira(NAIRA_PER_COIN))}</span></div>
      <span class="check-mark">OFFICIAL</span>
    </div>
    <div class="setting-input-row">
      <input id="officialAccountNumber" readonly value="${esc(OFFICIAL_ACCOUNT.number)}" aria-label="Official account number" />
      <button class="button-secondary small-button" id="copyAccountNumber" type="button">Copy</button>
    </div>
    <ol class="tiny-note" style="padding-left:18px;margin:10px 0">
      <li>Enter the amount of coins you want to purchase.</li>
      <li>Transfer the exact amount to the official My Street account above.</li>
      <li>Use your My Street username as the transfer narration.</li>
      <li>Upload a screenshot of your successful transfer receipt.</li>
      <li>Click "I Have Sent Payment".</li>
    </ol>
    <p class="tiny-note">Minimum purchase ${esc(coins(MIN_DEPOSIT))}. Coins are credited only after an administrator confirms the transfer.</p>
    <label class="field-label" for="buyAmount">Amount in naira</label>
    <input id="buyAmount" type="number" inputmode="numeric" min="${MIN_DEPOSIT}" step="50" value="${MIN_DEPOSIT}" />
    <p class="tiny-note" id="buyCoinsPreview">You will receive ${esc(coins(MIN_DEPOSIT))}.</p>
    <label class="field-label" for="buyReceipt">Transfer receipt screenshot</label>
    <input id="buyReceipt" type="file" accept="image/png,image/jpeg,image/webp" />
    <label class="tiny-note" style="display:flex;gap:8px;align-items:flex-start;margin:10px 0">
      <input type="checkbox" id="buyConfirm" />
      <span>I confirm that I have transferred the correct amount.</span>
    </label>
    <button class="button-primary full-width" id="buyCoinsSubmit" type="button">I Have Sent Payment</button>
    <p class="tiny-note">Available balance: ${esc(coins(wallet.available))}.</p>`;
}

function bindBuyCoins(wallet: WalletSummary): void {
  const amount = $<HTMLInputElement>("buyAmount");
  const preview = $("buyCoinsPreview");
  const copy = $<HTMLButtonElement>("copyAccountNumber");
  const submit = $<HTMLButtonElement>("buyCoinsSubmit");
  if (!amount || !preview || !submit) return;

  const updatePreview = () => {
    const value = Number(amount.value);
    preview.textContent = Number.isFinite(value) && value > 0
      ? `You will receive ${coins(value * NAIRA_PER_COIN)}.`
      : `Enter at least ${naira(MIN_DEPOSIT)}.`;
  };
  amount.oninput = updatePreview;
  updatePreview();

  if (copy) {
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(OFFICIAL_ACCOUNT.number);
        toast("Account number copied.");
      } catch {
        $<HTMLInputElement>("officialAccountNumber")?.select();
        toast("Press copy on your keyboard.");
      }
    };
  }

  submit.onclick = async () => {
    if (busyNow) return;
    const value = Number(amount.value);
    const receipt = $<HTMLInputElement>("buyReceipt")?.files?.[0] ?? null;
    const confirmed = $<HTMLInputElement>("buyConfirm")?.checked === true;

    if (!Number.isFinite(value) || value < MIN_DEPOSIT) {
      return toast(`The minimum purchase is ${naira(MIN_DEPOSIT)}.`);
    }
    if (value !== Math.floor(value)) return toast("Enter a whole naira amount.");
    if (!receipt) return toast("Upload the transfer receipt screenshot.");
    if (!confirmed) return toast("Tick the confirmation box after sending the transfer.");

    const ok = await confirmAction(
      "Confirm your transfer",
      `You sent ${naira(value)} to ${OFFICIAL_ACCOUNT.bank} ${OFFICIAL_ACCOUNT.number} (${OFFICIAL_ACCOUNT.name}) for ${coins(value)}. Your coins stay pending until an administrator confirms the payment.`,
      "I have sent it",
    );
    if (!ok) return;

    busyNow = true;
    busy(submit, true, "Sending…");
    const result = await submitDeposit({
      amount: value,
      receipt,
      clientToken: depositToken,
      narration: "",
    });
    busy(submit, false);
    busyNow = false;
    if (!result.ok) return toast(result.message);
    depositToken = newDepositToken();
    toast(result.message);
    await refresh();
  };

  const note = $("withdrawalNote");
  if (note) {
    note.textContent = `Available ${coins(wallet.available)}. Cash out is open on the 1st–7th of each month; requests are reviewed before any money is sent.`;
  }
}

function depositsHtml(rows: DepositRow[]): string {
  if (!rows.length) return `<p class="tiny-note">No coin purchases declared yet.</p>`;
  return rows
    .map(
      (row) => `
      <div class="setting-row">
        <div>
          <strong>${esc(naira(row.amount))} · ${esc(coins(row.coins))}</strong>
          <span>${esc(STATUS_LABELS[row.status] ?? row.status)} · ${esc(fmt(row.created_at))}${row.review_note ? ` · ${esc(row.review_note)}` : ""}</span>
        </div>
        <span class="check-mark">${row.status === "approved" ? "Credited" : row.status === "rejected" ? "Rejected" : "Pending"}</span>
      </div>`,
    )
    .join("");
}

function withdrawalsHtml(rows: WithdrawalRow[]): string {
  if (!rows.length) return `<p class="tiny-note">No withdrawal requests yet.</p>`;
  return rows
    .map(
      (row) => `
      <div class="setting-row">
        <div>
          <strong>${esc(coins(row.amount))} · ${esc(naira(row.net))} net</strong>
          <span>${esc(STATUS_LABELS[row.status] ?? row.status)} · ${esc(row.bank_name)} ${esc(row.account_number)} · ${esc(fmt(row.created_at))}${row.review_note ? ` · ${esc(row.review_note)}` : ""}</span>
        </div>
        <span class="check-mark">${esc(STATUS_LABELS[row.status] ?? row.status)}</span>
      </div>`,
    )
    .join("");
}

function render(wallet: WalletSummary | null): void {
  const balance = $("walletBalance");
  const note = $("walletMonetizationNote");
  const activate = $<HTMLButtonElement>("activateMonetizationButton");
  if (!balance || !note || !activate) return;

  if (!wallet) {
    balance.innerHTML = `<p class="tiny-note">Run the monetization migration in Supabase to open the wallet.</p>`;
    note.textContent = "";
    activate.classList.add("hidden");
    const panel = $("buyCoinsPanel");
    if (panel) panel.innerHTML = `<p class="tiny-note">Buying coins opens once the wallet migration has run.</p>`;
    return;
  }

  balance.innerHTML = balancesHtml(wallet);
  activate.classList.toggle("hidden", wallet.is_monetized);
  note.textContent = wallet.is_monetized
    ? `Monetization is active. ${wallet.total_followers.toLocaleString()} followers, ${wallet.active_followers.toLocaleString()} active this month.`
    : "Activate monetization once for 50 coins to release locked rewards and start earning.";

  const linkInput = $<HTMLInputElement>("referralLinkInput");
  if (linkInput && wallet.referral_code) {
    linkInput.value = `${window.location.origin}/?ref=${wallet.referral_code}`;
  }

  const panel = $("buyCoinsPanel");
  if (panel) {
    panel.innerHTML = buyCoinsHtml(wallet);
    bindBuyCoins(wallet);
  }
}

async function refresh(): Promise<void> {
  const [wallet, transactions, referrals, withdrawals, deposits] = await Promise.all([
    walletSummary(),
    listTransactions(),
    referralSummary(),
    listMyWithdrawals(),
    listMyDeposits(),
  ]);

  render(wallet);

  const list = $("walletTransactions");
  if (list) list.innerHTML = transactionsHtml(transactions);

  const stats = $("referralStats");
  if (stats) {
    stats.textContent = referrals.invited
      ? `${referrals.rewarded} of ${referrals.invited} invitations rewarded · ${coins(referrals.earned)} earned · ${referrals.pending} pending`
      : "No invitations yet. Share your link with a neighbour.";
  }

  const history = $("withdrawalHistory");
  if (history) history.innerHTML = withdrawalsHtml(withdrawals);

  const depositList = $("depositHistory");
  if (depositList) depositList.innerHTML = depositsHtml(deposits);
}

/* ------------------------------------------------------------------ */
/* Cash out                                                            */
/* ------------------------------------------------------------------ */

function ineligibleHtml(eligibility: WithdrawalEligibility): string {
  if (eligibility.blocked) {
    return `<button class="modal-close" aria-label="Close">×</button>
      <p class="eyebrow">WALLET</p><h2>Cash out unavailable</h2>
      <p>This account cannot withdraw while it is suspended or banned. Contact an administrator if you believe this is wrong.</p>
      <div class="modal-actions"><button class="button-secondary" id="withdrawClose">Close</button></div>`;
  }
  return `<button class="modal-close" aria-label="Close">×</button>
    <p class="eyebrow">WALLET</p><h2>Cash out unavailable</h2>
    <p>Cash withdrawals are available only to Verified Residents and Verified Businesses. Complete verification to unlock withdrawals.</p>
    <p class="tiny-note">${eligibility.business ? "Your business verification is still in review." : "Open Verification in your profile to submit your residency or business documents."}</p>
    <div class="modal-actions"><button class="button-secondary" id="withdrawClose">Close</button></div>`;
}

function openWithdrawModal(wallet: WalletSummary): void {
  const max = Math.floor(wallet.available);
  openModal(
    `<button class="modal-close" aria-label="Close">×</button>
    <p class="eyebrow">WALLET</p>
    <h2>Cash out</h2>
    <p class="tiny-note">Minimum ${esc(coins(MIN_WITHDRAWAL))}. A ${WITHDRAWAL_FEE_RATE * 100}% fee applies, so ${esc(coins(MIN_WITHDRAWAL))} pays ${esc(naira(MIN_WITHDRAWAL * (1 - WITHDRAWAL_FEE_RATE)))}. Requests open on the 1st and close on the 7th.</p>
    <label class="field-label" for="withdrawAmount">Coins to withdraw</label>
    <input id="withdrawAmount" type="number" min="${MIN_WITHDRAWAL}" step="50" value="${Math.max(MIN_WITHDRAWAL, Math.min(max, 5000))}" />
    <p class="tiny-note" id="withdrawPreview"></p>
    <label class="field-label" for="withdrawBank">Bank or payment institution</label>
    <select id="withdrawBank">
      <option value="">Select your bank</option>
      ${NIGERIAN_BANKS.map((bank) => `<option value="${esc(bank)}">${esc(bank)}</option>`).join("")}
    </select>
    <label class="field-label" for="withdrawNumber">Account number</label>
    <input id="withdrawNumber" inputmode="numeric" maxlength="10" placeholder="10 digits" />
    <label class="field-label" for="withdrawName">Account holder's full name</label>
    <input id="withdrawName" maxlength="80" placeholder="Exactly as the bank has it" />
    <label class="field-label" for="withdrawPhone">Phone for payment notifications (optional)</label>
    <input id="withdrawPhone" inputmode="tel" maxlength="20" placeholder="e.g. 08012345678" />
    <p class="tiny-note">Enter your own bank details. Never send money to an account claiming to represent My Street unless it matches the official account shown under Buy coins.</p>
    <div class="modal-actions">
      <button class="button-secondary" id="withdrawCancel">Cancel</button>
      <button class="button-primary" id="withdrawSubmit">Review request</button>
    </div>`,
    () => {
      const amount = $<HTMLInputElement>("withdrawAmount");
      const preview = $("withdrawPreview");
      const update = () => {
        const value = Number(amount.value);
        if (!Number.isFinite(value) || value < MIN_WITHDRAWAL) {
          preview.textContent = `Minimum ${coins(MIN_WITHDRAWAL)}.`;
          return;
        }
        const fee = value * WITHDRAWAL_FEE_RATE;
        preview.textContent = `Fee ${naira(fee)} · you receive ${naira(value - fee)} (${coins(value - fee)}).`;
      };
      amount.oninput = update;
      update();

      $("withdrawCancel").onclick = () => closeModal();
      $<HTMLButtonElement>("withdrawSubmit").onclick = async () => {
        const value = Number(amount.value);
        const bankName = $<HTMLSelectElement>("withdrawBank").value.trim();
        const accountNumber = $<HTMLInputElement>("withdrawNumber").value.trim();
        const accountName = $<HTMLInputElement>("withdrawName").value.trim();
        const phone = $<HTMLInputElement>("withdrawPhone").value.trim();
        const button = $<HTMLButtonElement>("withdrawSubmit");

        if (!Number.isFinite(value) || value < MIN_WITHDRAWAL) {
          return toast(`The minimum withdrawal is ${coins(MIN_WITHDRAWAL)}.`);
        }
        if (value > max) return toast(`You only have ${coins(max)} available.`);
        if (!bankName) return toast("Choose your bank.");
        if (!/^[0-9]{10}$/.test(accountNumber)) return toast("Enter a 10-digit account number.");
        if (!accountName) return toast("Enter the account holder's name.");

        const fee = value * WITHDRAWAL_FEE_RATE;
        const confirmed = await confirmAction(
          "Confirm your cash out",
          `Coins to withdraw: ${coins(value)}. Naira to receive: ${naira(value - fee)} (fee ${naira(fee)}). Bank: ${bankName}. Account: ${accountNumber}. Holder: ${accountName}. Your coins are reserved while the request is reviewed and are returned if it is rejected.`,
          "Submit request",
        );
        if (!confirmed) return;

        busy(button, true, "Submitting…");
        const result = await requestWithdrawal({ amount: value, bankName, accountNumber, accountName, phone });
        busy(button, false);
        if (!result.ok) return toast(result.message);

        closeModal();
        toast(`Withdrawal requested. ${naira(result.net ?? 0)} is waiting for review.`);
        await refresh();
      };
    },
  );
}

async function beginWithdraw(): Promise<void> {
  const wallet = await walletSummary();
  if (!wallet) return toast("The wallet is not available yet.");

  let eligibility: WithdrawalEligibility;
  try {
    eligibility = await withdrawalEligibility();
  } catch {
    eligibility = { eligible: false, resident: false, business: false, blocked: false, reason: "unknown" };
  }

  if (!eligibility.eligible && eligibility.reason !== "unknown") {
    openModal(ineligibleHtml(eligibility), () => {
      $("withdrawClose").onclick = () => closeModal();
    });
    return;
  }

  if (wallet.available < MIN_WITHDRAWAL) {
    return toast(`You need at least ${coins(MIN_WITHDRAWAL)} available to cash out.`);
  }
  openWithdrawModal(wallet);
}

export async function hydrateWallet(): Promise<void> {
  try {
    await touchActivity();
    const message = await captureReferralFromUrl();
    if (message) toast(message);
  } catch {
    /* sign-in must never fail because of the wallet */
  }
  await refresh();
}

export function initWallet(): void {
  if (bound) return;
  bound = true;

  $("activateMonetizationButton").onclick = async () => {
    if (busyNow) return;
    busyNow = true;
    const button = $<HTMLButtonElement>("activateMonetizationButton");
    busy(button, true, "Activating…");
    const result = await activateMonetization();
    busy(button, false);
    busyNow = false;
    toast(result.message);
    if (result.ok) await refresh();
  };

  $("copyReferralButton").onclick = async () => {
    const input = $<HTMLInputElement>("referralLinkInput");
    if (!input?.value) return toast("Your invitation link is not ready yet.");
    try {
      await navigator.clipboard.writeText(input.value);
      toast("Invitation link copied.");
    } catch {
      input.select();
      toast("Press copy on your keyboard.");
    }
  };

  $("shareReferralButton").onclick = async () => {
    const input = $<HTMLInputElement>("referralLinkInput");
    if (!input?.value) return toast("Your invitation link is not ready yet.");
    const text = "Join me on MY STREET — one street, one people.";
    if (navigator.share) {
      try {
        await navigator.share({ title: "MY STREET", text, url: input.value });
        return;
      } catch {
        /* the user dismissed the sheet */
      }
    }
    window.open(`https://wa.me/?text=${encodeURIComponent(`${text} ${input.value}`)}`, "_blank", "noopener");
  };

  $("withdrawButton").onclick = () => {
    void beginWithdraw();
  };
}
