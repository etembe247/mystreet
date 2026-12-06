// MY STREET — audio/video calling via Jitsi Meet External API.
// Only used by DM conversations and verified Street Group chats.
// Room names must be validated against Supabase before joining.

import { db } from "@/lib/supabase";

export type CallContext = "dm" | "street";

export type CallSession = {
  id: string;
  call_type: "audio" | "video";
  context_type: CallContext;
  room_name: string;
  caller_id: string;
  recipient_id?: string | null;
  street_id?: string | null;
  status: "ringing" | "accepted" | "declined" | "missed" | "ended" | "expired";
  started_at?: string | null;
  accepted_at?: string | null;
  ended_at?: string | null;
  created_at: string;
};

let jitsiApi: any = null;
let containerEl: HTMLElement | null = null;

function loadJitsiScript(): Promise<void> {
  return new Promise((resolve, reject) => {
    if ((window as any).JitsiMeetExternalAPI) return resolve();
    const existing = document.querySelector('script[data-jitsi="1"]');
    if (existing) {
      existing.addEventListener("load", () => resolve());
      existing.addEventListener("error", () => reject(new Error("Jitsi script failed to load")));
      return;
    }
    const script = document.createElement("script");
    script.src = "https://meet.jit.si/external_api.js";
    script.async = true;
    script.setAttribute("data-jitsi", "1");
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Jitsi script failed to load"));
    document.head.appendChild(script);
  });
}

export async function openJitsiCall(opts: {
  roomName: string;
  audioOnly: boolean;
  displayName?: string;
  onReady?: () => void;
  onHangup?: () => void;
}) {
  await loadJitsiScript();
  const API = (window as any).JitsiMeetExternalAPI;
  if (!API) throw new Error("Jitsi is unavailable on this device");

  const host = document.createElement("div");
  host.id = "jitsi-call-host";
  host.style.position = "fixed";
  host.style.inset = "0";
  host.style.zIndex = "9999";
  host.style.background = "#0b1220";
  document.body.appendChild(host);
  containerEl = host;

  const api = new API("meet.jit.si", {
    roomName: opts.roomName,
    parentNode: host,
    prejoinPageEnabled: false,
    startWithVideoMuted: opts.audioOnly,
    userInfo: { displayName: opts.displayName || "My Street" },
    toolbarButtons: ["microphone", "camera", "hangup", "chat", "tileview"],
    disableDeepLinking: true,
  });
  jitsiApi = api;
  api.addListener("readyToClose", () => {
    closeJitsiCall();
    opts.onHangup?.();
  });
  api.addListener("videoConferenceLeft", () => {
    closeJitsiCall();
    opts.onHangup?.();
  });
  opts.onReady?.();
  return api;
}

export function closeJitsiCall() {
  try {
    jitsiApi?.dispose?.();
  } catch {
    /* ignore */
  }
  jitsiApi = null;
  if (containerEl) {
    containerEl.remove();
    containerEl = null;
  }
}

export function isCallOpen() {
  return Boolean(jitsiApi);
}

export async function createCallSession(params: {
  call_type: "audio" | "video";
  context_type: CallContext;
  caller_id: string;
  recipient_id?: string | null;
  street_id?: string | null;
}): Promise<CallSession | null> {
  const id = crypto.randomUUID();
  const sorted =
    params.context_type === "dm" && params.recipient_id
      ? [params.caller_id, params.recipient_id].sort().join("-")
      : params.street_id || "";
  const roomName =
    params.context_type === "dm"
      ? `app-dm-${sorted}-${id}`
      : `app-street-${params.street_id}-${id}`;
  const { data, error } = await db
    .from("call_sessions")
    .insert({
      id,
      call_type: params.call_type,
      context_type: params.context_type,
      room_name: roomName,
      caller_id: params.caller_id,
      recipient_id: params.recipient_id ?? null,
      street_id: params.street_id ?? null,
      status: "ringing",
    })
    .select()
    .single();
  if (error) {
    console.error("createCallSession", error);
    return null;
  }
  return (data as unknown as CallSession | null) ?? null;
}

export async function updateCallStatus(id: string, status: CallSession["status"]) {
  const patch: Record<string, unknown> = { status };
  if (status === "accepted") patch["accepted_at"] = new Date().toISOString();
  if (status === "ended" || status === "missed" || status === "declined" || status === "expired") {
    patch["ended_at"] = new Date().toISOString();
  }
  await db.from("call_sessions").update(patch).eq("id", id);
}

export async function fetchCallSession(id: string): Promise<CallSession | null> {
  const { data } = await db.from("call_sessions").select("*").eq("id", id).maybeSingle();
  return (data as unknown as CallSession | null) ?? null;
}
