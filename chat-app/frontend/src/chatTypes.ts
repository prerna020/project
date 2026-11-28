export interface Member {
  id: string;
  username: string;
}

export interface Reply {
  id: string;
  username: string;
  message: string;
}

export interface Message extends Reply {
  clientId?: string;
  requestId?: string;
  timestamp: string;
  reply?: Reply;
  delivery?: "pending" | "failed";
}

export interface Profile {
  id: string;
  username: string;
}

export interface Room {
  id: string;
  name: string;
  channels: string[];
}

export type Destination = { id: string; channel?: string; invite?: string };
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function parseDestination(url: URL): Destination | undefined {
  const legacy = url.searchParams.get("workspace");
  const id = url.searchParams.get("room") ?? legacy;
  const invite = url.searchParams.get("invite") ?? legacy;
  if (!id || !idPattern.test(id) || (invite && !idPattern.test(invite))) return;
  return { id, channel: url.searchParams.get("channel") ?? undefined, invite: invite ?? undefined };
}

export function roomUrl(roomId?: string, channel?: string, code?: string) {
  const url = new URL(location.href);
  url.search = "";
  url.hash = "";
  if (roomId) url.searchParams.set("room", roomId);
  if (channel) url.searchParams.set("channel", channel);
  if (code) url.searchParams.set("invite", code);
  return url;
}

export type VoiceEvent =
  | { type: "voice-roster"; users: Member[] }
  | { type: "voice-signal"; from: string; description?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit }
  | { type: "voice-reset"; message?: string };

export type VoiceRequest =
  | { type: "voice-join" | "voice-leave" }
  | { type: "voice-signal"; to: string; description?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit };

export function socketUrl() {
  return (!import.meta.env.DEV && import.meta.env.VITE_WS_URL) ||
    new URL("/ws", location.origin.replace(/^http/, "ws")).href;
}

export class ApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function apiRequest<T>(path: string, options: { token?: string; method?: string; body?: object; signal?: AbortSignal } = {}): Promise<T> {
  const apiHost = !import.meta.env.DEV && (import.meta.env.VITE_API_URL || new URL(socketUrl()).origin.replace(/^ws/, "http"));
  const response = await fetch(`${apiHost || ""}/api${path}`, {
    signal: options.signal,
    method: options.method ?? (options.body ? "POST" : "GET"),
    headers: {
      ...(options.body && { "Content-Type": "application/json" }),
      ...(options.token && { Authorization: `Bearer ${options.token}` }),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  }).catch(() => { throw new Error("Could not reach the Nexus server. Check that the backend is running."); });
  if (response.status === 426) {
    throw new ApiError(426, "The frontend reached a WebSocket-only server. Stop the old backend and run npm.cmd run dev from the backend folder.");
  }
  if (response.status === 204) return undefined as T;
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error("The room service is unavailable. Check that the backend is running.");
  }
  if (!response.ok) throw new ApiError(response.status, payload?.error || "The request failed.");
  return payload;
}

export function newId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function readLocal<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null") ?? fallback;
  } catch {
    return fallback;
  }
}

export function writeLocal(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // The current session still works when local storage is unavailable.
  }
}
