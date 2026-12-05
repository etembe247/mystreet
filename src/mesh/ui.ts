/* Shared shell helpers so every MY STREET surface reuses the same MESH look. */
export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export const esc = (v = "") =>
  v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export const initials = (v = "") =>
  v.trim().split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase() ?? "").join("") || "M";

const avatarColors = ["", "purple", "blue", "amber", "coral"];
export const avatarClass = (t = "") =>
  avatarColors[[...t].reduce((a, c) => a + c.charCodeAt(0), 0) % avatarColors.length];

export const fmt = (ts: string) => {
  const d = new Date(ts), now = new Date();
  return d.toDateString() === now.toDateString()
    ? d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
    : d.toLocaleDateString([], { month: "short", day: "numeric" });
};

export const money = (value: number, currency = "NGN") => {
  const amount = Number.isFinite(value) ? value : 0;
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency, maximumFractionDigits: 2 }).format(amount);
  } catch {
    return `${currency} ${amount.toFixed(2)}`;
  }
};

let toastTimer: ReturnType<typeof setTimeout> | undefined;
export function toast(msg: string) {
  const t = document.getElementById("toast");
  if (!t) return;
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 2800);
}

let modalLocked = false;
export function openModal(html: string, after?: () => void, locked = false) {
  modalLocked = locked;
  const card = $("modalCard"), backdrop = $("modalBackdrop");
  if (!card || !backdrop) return;
  card.innerHTML = html;
  backdrop.classList.remove("hidden");
  card.querySelector(".modal-close")?.addEventListener("click", closeModal);
  backdrop.onclick = (e) => {
    if (e.target === backdrop && !modalLocked) closeModal();
  };
  after?.();
}
export function closeModal() {
  $("modalBackdrop")?.classList.add("hidden");
  modalLocked = false;
}
export const isModalLocked = () => modalLocked;

/** Promise-based confirmation built from the existing modal card. */
export function confirmAction(title: string, body: string, confirmLabel = "Confirm") {
  return new Promise<boolean>((resolve) => {
    openModal(
      `<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">PLEASE CONFIRM</p><h2>${esc(title)}</h2><p>${esc(body)}</p>
      <div class="modal-actions"><button class="button-secondary" id="confirmNo">Cancel</button><button class="button-primary" id="confirmYes">${esc(confirmLabel)}</button></div>`,
      () => {
        $("confirmNo").onclick = () => {
          closeModal();
          resolve(false);
        };
        $("confirmYes").onclick = () => {
          closeModal();
          resolve(true);
        };
      },
    );
  });
}

export function busy(button: HTMLElement | null, on: boolean, label = "Working…") {
  if (!button) return;
  if (on) {
    button.dataset["previous"] = button.textContent ?? "";
    button.textContent = label;
    (button as HTMLButtonElement).disabled = true;
  } else {
    button.textContent = button.dataset["previous"] ?? button.textContent;
    (button as HTMLButtonElement).disabled = false;
  }
}

export const download = (blob: Blob, filename: string) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
};

export async function shareLink(url: string, title: string) {
  if (navigator.share) {
    try {
      await navigator.share({ title, url });
      return true;
    } catch {
      /* the user dismissed the sheet */
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    toast("Link copied.");
    return true;
  } catch {
    toast("Copy this link: " + url);
    return false;
  }
}

export function timeAgo(ts: string) {
  const diff = Date.now() - new Date(ts).getTime();
  const mins = Math.round(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}
