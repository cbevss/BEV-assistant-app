/**
 * Phone control encryption, shared with the phone page (accounts/src/phone.ts):
 * AES-GCM with a key derived (HKDF, "bev-phone-v1") from the account's data
 * key, bound to the direction and the account (AAD), so the relay can't read,
 * alter, swap direction or move messages between accounts.
 */
import { fromB64, toB64 } from "./crypto";

const te = new TextEncoder();
const td = new TextDecoder();
/** "frame" is the live screen feed, sealed apart so a frame can't pass as a message. */
export type PhoneDir = "to_pc" | "to_phone" | "frame" | "rtc_pc" | "rtc_phone" | "notify";

export async function phoneKey(dek: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", dek, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(new ArrayBuffer(0)), info: te.encode("bev-phone-v1") }, base, { name: "AES-GCM", length: 256 }, false, [
    "encrypt",
    "decrypt",
  ]);
}

const aad = (dir: PhoneDir, userId: string) => te.encode(`bev-phone:${dir}:${userId}`);

export async function sealPhone(key: CryptoKey, dir: PhoneDir, userId: string, payload: unknown): Promise<{ iv: string; ct: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(12)));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad(dir, userId) }, key, te.encode(JSON.stringify(payload)));
  return { iv: toB64(iv), ct: toB64(ct) };
}

export async function openPhone<T>(key: CryptoKey, dir: PhoneDir, userId: string, iv: string, ct: string): Promise<T> {
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64(iv), additionalData: aad(dir, userId) }, key, fromB64(ct));
  return JSON.parse(td.decode(pt)) as T;
}

/** A picture or file attached on the phone: base64 bytes. */
export interface PhoneFile {
  name: string;
  mime: string;
  data: string;
}
export const MAX_PHONE_FILES = 4;

/** Pure: the attachments of an "ask", or null if any is malformed. */
export function phoneFiles(v: unknown): PhoneFile[] | null {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > MAX_PHONE_FILES) return null;
  const out: PhoneFile[] = [];
  for (const f of v) {
    if (!f || typeof f !== "object") return null;
    const { name, mime, data } = f as Record<string, unknown>;
    if (typeof name !== "string" || !name.trim() || name.length > 200) return null;
    if (typeof mime !== "string" || mime.length > 100) return null;
    if (typeof data !== "string" || !/^[A-Za-z0-9+/=]+$/.test(data)) return null;
    out.push({ name: name.trim(), mime, data });
  }
  return out;
}

/** What the phone sends. */
export interface CloudLogItem {
  id: string;
  role: "user" | "assistant" | "tool";
  text: string;
  label?: string;
  at: number;
}

export type FromPhone =
  | { type: "ask"; id: string; t: number; text: string; files?: PhoneFile[] }
  /** Sent while the PC was off: runs when it's back (up to a day later). */
  | { type: "later"; id: string; t: number; text: string; files?: PhoneFile[] }
  /** A chat the phone had with BEV Cloud while the PC was off, for the record. */
  | { type: "cloud_log"; id: string; t: number; items: CloudLogItem[] }
  | { type: "approve"; id: string; t: number; re: string; allow: boolean }
  | { type: "screen"; id: string; t: number }
  /** The Unlock PC button, or "unlock my PC" caught on the phone. */
  | { type: "unlock"; id: string; t: number }
  /** Save (value) or forget (no value) the PC password. Typed on the phone, never shown in the chat. */
  | { type: "pc_password"; id: string; t: number; value?: string }
  /** "Trust my requests" from the phone: turn it on or off, or (no value) just ask whether it's on. */
  | { type: "trust"; id: string; t: number; on?: boolean };

const MAX_AGE = 10 * 60_000;
/** Requests and cloud chats from while the PC was off wait up to a day (the relay keeps messages that long). */
export const LATER_MAX_AGE = 24 * 3600_000;
/** An unlock request older than this is dropped. */
export const UNLOCK_MAX_AGE = 2 * 60_000;

/**
 * Pure: is this a well-formed, fresh message we haven't handled? Old or
 * repeated messages are dropped, so a replayed one does nothing.
 */
export function acceptFromPhone(p: unknown, now: number, seen: ReadonlySet<string>): FromPhone | null {
  if (!p || typeof p !== "object") return null;
  const m = p as Record<string, unknown>;
  if (typeof m.id !== "string" || !/^[A-Za-z0-9_-]{8,64}$/.test(m.id) || seen.has(m.id)) return null;
  const later = m.type === "later" || m.type === "cloud_log";
  if (typeof m.t !== "number" || m.t > now + 60_000 || now - m.t > (later ? LATER_MAX_AGE : MAX_AGE)) return null;
  if ((m.type === "ask" || m.type === "later") && typeof m.text === "string" && m.text.length <= 4000) {
    const files = phoneFiles(m.files);
    if (!files || (!m.text.trim() && !files.length)) return null;
    return files.length ? { type: m.type, id: m.id, t: m.t, text: m.text.trim(), files } : { type: m.type, id: m.id, t: m.t, text: m.text.trim() };
  }
  if (m.type === "cloud_log" && Array.isArray(m.items) && m.items.length && m.items.length <= 10) {
    const items: CloudLogItem[] = [];
    for (const x of m.items as Array<Record<string, unknown>>) {
      if (!x || typeof x.id !== "string" || !/^[A-Za-z0-9_-]{8,80}$/.test(x.id)) return null;
      if (x.role !== "user" && x.role !== "assistant" && x.role !== "tool") return null;
      if (typeof x.text !== "string" || x.text.length > 8000 || typeof x.at !== "number") return null;
      items.push({ id: x.id, role: x.role, text: x.text, at: x.at, ...(typeof x.label === "string" ? { label: x.label.slice(0, 100) } : {}) });
    }
    return { type: "cloud_log", id: m.id, t: m.t, items };
  }
  if (m.type === "approve" && typeof m.re === "string" && typeof m.allow === "boolean") return { type: "approve", id: m.id, t: m.t, re: m.re, allow: m.allow };
  if (m.type === "screen") return { type: "screen", id: m.id, t: m.t };
  // An unlock is only good for a couple of minutes: a delayed one could open the PC when you're not expecting it.
  if (m.type === "unlock") return now - m.t <= UNLOCK_MAX_AGE ? { type: "unlock", id: m.id, t: m.t } : null;
  if (m.type === "trust") {
    if (m.on === undefined) return { type: "trust", id: m.id, t: m.t };
    if (typeof m.on !== "boolean") return null;
    // Turning it on is only good for a couple of minutes: a delayed one shouldn't loosen approvals later.
    if (m.on && now - m.t > UNLOCK_MAX_AGE) return null;
    return { type: "trust", id: m.id, t: m.t, on: m.on };
  }
  if (m.type === "pc_password") {
    if (m.value === undefined) return { type: "pc_password", id: m.id, t: m.t };
    if (typeof m.value === "string" && m.value.length > 0 && [...m.value].length <= 256 && !/[\u0000-\u001f\u007f]/.test(m.value)) return { type: "pc_password", id: m.id, t: m.t, value: m.value };
    return null;
  }
  return null;
}
