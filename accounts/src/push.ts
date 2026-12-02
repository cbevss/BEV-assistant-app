/**
 * Push notifications for the phone page (Web Push: works on Android, and on
 * iPhone once BEV is added to the home screen).
 *
 * The PC decides when to notify (BEV needs your OK, BEV replied, an alert went
 * off) and sends POST /phone/notify with the text sealed with the phone key,
 * so this service can't read it. It's sent on, encrypted again for each
 * subscribed phone (RFC 8291), and the phone's service worker opens it.
 *
 * VAPID keys are made on first use and kept in D1, sealed with a key derived
 * from the worker's secret.
 *
 * Routes (signed in):
 *   GET    /push/key                     → { key }      VAPID public key
 *   POST   /push/subscribe  { endpoint, keys:{p256dh,auth}, kinds }
 *   DELETE /push/subscribe  { endpoint }
 *   POST   /push/test       { endpoint }  a test notification to that phone
 *   POST   /phone/notify    { kind, iv, ct }   from the PC
 *   GET    /phone/messages?…&visible=1    (the phone page marks itself as open)
 */
export const PUSH_LIMITS = { perUser: 10, perMinute: 30, sealedChars: 4000, openMs: 12_000 };
export const KINDS = ["approval", "reply", "alert"] as const;
export type Kind = (typeof KINDS)[number];

const enc = new TextEncoder();
const b64url = (u: Uint8Array) => btoa(String.fromCharCode(...u)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64url = (s: string) => {
  const b = s.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(b + "=".repeat((4 - (b.length % 4)) % 4)), (c) => c.charCodeAt(0));
};
const B64URL = /^[A-Za-z0-9_-]+$/;
const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let i = 0;
  for (const p of parts) {
    out.set(p, i);
    i += p.length;
  }
  return out;
};

/** Push services we send to (stops this being used to reach anything else). */
export function pushEndpoint(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 1024) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password || u.port) return null;
  const h = u.hostname;
  const ok =
    h === "fcm.googleapis.com" ||
    h === "updates.push.services.mozilla.com" ||
    h.endsWith(".push.apple.com") ||
    h.endsWith(".notify.windows.com") ||
    h === "push.services.mozilla.com";
  return ok ? u.href : null;
}

// ---- VAPID

async function sealKey(secret: string): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", enc.encode(secret), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: enc.encode("bev-vapid-v1") }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export interface Vapid {
  publicKey: string;
  privateKey: CryptoKey;
}

export async function vapid(db: D1Database, secret: string): Promise<Vapid> {
  let row = await db.prepare("SELECT value FROM server_keys WHERE name = 'vapid'").first<{ value: string }>();
  if (!row) {
    const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
    const pub = b64url(new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer));
    const jwk = JSON.stringify(await crypto.subtle.exportKey("jwk", pair.privateKey));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await sealKey(secret), enc.encode(jwk)));
    // Two first requests at once: the first one in wins, and both use it.
    await db.prepare("INSERT OR IGNORE INTO server_keys (name, value) VALUES ('vapid', ?)").bind(JSON.stringify({ pub, iv: b64url(iv), ct: b64url(ct) })).run();
    row = await db.prepare("SELECT value FROM server_keys WHERE name = 'vapid'").first<{ value: string }>();
  }
  const v = JSON.parse(row!.value) as { pub: string; iv: string; ct: string };
  const jwk = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64url(v.iv) }, await sealKey(secret), unb64url(v.ct))));
  return { publicKey: v.pub, privateKey: await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]) };
}

export async function vapidHeader(v: Vapid, endpoint: string, now: number, subject: string): Promise<string> {
  const head = b64url(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const body = b64url(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })));
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, v.privateKey, enc.encode(`${head}.${body}`)));
  return `vapid t=${head}.${body}.${b64url(sig)}, k=${v.publicKey}`;
}

// ---- RFC 8291 payload encryption (aes128gcm)

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, bytes: number): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, k, bytes * 8));
}

export async function encryptPush(payload: Uint8Array, p256dh: string, auth: string, opts: { salt?: Uint8Array; local?: CryptoKeyPair } = {}): Promise<Uint8Array> {
  const uaPublic = unb64url(p256dh);
  const authSecret = unb64url(auth);
  const local = opts.local ?? ((await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair);
  const asPublic = new Uint8Array((await crypto.subtle.exportKey("raw", local.publicKey)) as ArrayBuffer);
  const ua = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: ua } as unknown as SubtleCryptoDeriveKeyAlgorithm, local.privateKey, 256));
  const ikm = await hkdf(authSecret, ecdh, concat(enc.encode("WebPush: info\0"), uaPublic, asPublic), 32);
  const salt = opts.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, concat(payload, new Uint8Array([2]))));
  const rs = new Uint8Array([0, 0, 0x10, 0]); // 4096
  return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, ct);
}

// ---- routes

interface Sub {
  endpoint: string;
  p256dh: string;
  auth: string;
  kinds: string;
}
type Json = (data: unknown, status?: number) => Response;
interface Ctx {
  db: D1Database;
  secret: string;
  userId: string;
  json: Json;
  fetcher: typeof fetch;
  origin: string;
}

function cleanKinds(raw: unknown): Kind[] {
  return Array.isArray(raw) ? KINDS.filter((k) => raw.includes(k)) : [...KINDS];
}

/** Sends one push. Returns false when the phone has unsubscribed (so it's removed). */
async function sendOne(c: Ctx, v: Vapid, s: Sub, payload: unknown, urgent: boolean): Promise<boolean | null> {
  try {
    const body = await encryptPush(enc.encode(JSON.stringify(payload)), s.p256dh, s.auth);
    const r = await c.fetcher(s.endpoint, {
      method: "POST",
      headers: {
        authorization: await vapidHeader(v, s.endpoint, Date.now(), `${c.origin}/phone`),
        "content-encoding": "aes128gcm",
        "content-type": "application/octet-stream",
        ttl: urgent ? "300" : "3600",
        urgency: urgent ? "high" : "normal",
      },
      body,
      redirect: "manual",
    });
    if (r.status === 404 || r.status === 410) return false;
    return r.ok;
  } catch {
    return null;
  }
}

async function sendAll(c: Ctx, subs: Sub[], payload: unknown, urgent: boolean): Promise<number> {
  if (!subs.length) return 0;
  const v = await vapid(c.db, c.secret);
  let sent = 0;
  for (const s of subs) {
    const ok = await sendOne(c, v, s, payload, urgent);
    if (ok === false) await c.db.prepare("DELETE FROM push_subs WHERE endpoint = ?").bind(s.endpoint).run();
    if (ok) sent++;
  }
  return sent;
}

export async function pushApi(req: Request, path: string, c: Ctx, read: <T>(req: Request, max?: number) => Promise<T | null>): Promise<Response | null> {
  const { db, json } = c;
  if (path === "/push/key" && req.method === "GET") return json({ key: (await vapid(db, c.secret)).publicKey });

  if (path === "/push/subscribe" && (req.method === "POST" || req.method === "DELETE")) {
    const b = await read<{ endpoint?: string; keys?: { p256dh?: string; auth?: string }; kinds?: unknown }>(req, 8192);
    const endpoint = pushEndpoint(b?.endpoint);
    if (!endpoint) return json({ error: "that phone's push address isn't one BEV can use" }, 400);
    if (req.method === "DELETE") {
      await db.prepare("DELETE FROM push_subs WHERE endpoint = ? AND user_id = ?").bind(endpoint, c.userId).run();
      return json({ ok: true });
    }
    const p = b?.keys?.p256dh, a = b?.keys?.auth;
    const len = (x: unknown) => {
      try {
        return typeof x === "string" && B64URL.test(x) ? unb64url(x).length : -1;
      } catch {
        return -1;
      }
    };
    if (len(p) !== 65 || len(a) !== 16) return json({ error: "bad push keys" }, 400);
    const n = await db.prepare("SELECT COUNT(*) AS n FROM push_subs WHERE user_id = ? AND endpoint != ?").bind(c.userId, endpoint).first<{ n: number }>();
    if ((n?.n ?? 0) >= PUSH_LIMITS.perUser) {
      // Drop the oldest phone rather than refusing a new one.
      await db.prepare("DELETE FROM push_subs WHERE endpoint = (SELECT endpoint FROM push_subs WHERE user_id = ? ORDER BY created_at LIMIT 1)").bind(c.userId).run();
    }
    // An endpoint belongs to one phone: if another account had it, it moves here.
    await db
      .prepare("INSERT INTO push_subs (endpoint, user_id, p256dh, auth, kinds, created_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, kinds = excluded.kinds")
      .bind(endpoint, c.userId, p as string, a as string, cleanKinds(b?.kinds).join(","), Date.now())
      .run();
    return json({ ok: true, kinds: cleanKinds(b?.kinds) });
  }

  if (path === "/push/test" && req.method === "POST") {
    const b = await read<{ endpoint?: string }>(req, 4096);
    const endpoint = pushEndpoint(b?.endpoint);
    const s = endpoint ? await db.prepare("SELECT * FROM push_subs WHERE endpoint = ? AND user_id = ?").bind(endpoint, c.userId).first<Sub>() : null;
    if (!s) return json({ error: "this phone isn't set up for notifications" }, 404);
    const sent = await sendAll(c, [s], { k: "test", title: "BEV", body: "Notifications are working, sir." }, true);
    return sent ? json({ ok: true }) : json({ error: "the phone's push service didn't accept it; try turning notifications off and on" }, 502);
  }

  if (path === "/phone/notify" && req.method === "POST") {
    const b = await read<{ kind?: string; iv?: string; ct?: string }>(req, 8192);
    const kind = KINDS.find((k) => k === b?.kind);
    const B64 = /^[A-Za-z0-9+/=_-]+$/;
    if (!kind || typeof b?.iv !== "string" || !B64.test(b.iv) || b.iv.length > 32 || typeof b.ct !== "string" || !B64.test(b.ct) || b.ct.length > PUSH_LIMITS.sealedChars) return json({ error: "expected { kind, iv, ct }" }, 400);
    const now = Date.now();
    const minute = Math.floor(now / 60_000);
    const rate = await db.prepare("SELECT minute, n FROM push_rate WHERE user_id = ?").bind(c.userId).first<{ minute: number; n: number }>();
    const count = rate && rate.minute === minute ? rate.n + 1 : 1;
    if (count > PUSH_LIMITS.perMinute) return json({ error: "too many notifications this minute" }, 429);
    await db.prepare("INSERT INTO push_rate (user_id, minute, n) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET minute = excluded.minute, n = excluded.n").bind(c.userId, minute, count).run();
    // The phone page is open and in front: it shows this itself, so don't buzz.
    const open = await db.prepare("SELECT at FROM phone_open WHERE user_id = ?").bind(c.userId).first<{ at: number }>();
    if (open && now - open.at < PUSH_LIMITS.openMs) return json({ ok: true, sent: 0, open: true });
    const subs = (await db.prepare("SELECT * FROM push_subs WHERE user_id = ?").bind(c.userId).all<Sub>()).results.filter((s) => s.kinds.split(",").includes(kind));
    return json({ ok: true, sent: await sendAll(c, subs, { k: kind, iv: b.iv, ct: b.ct }, kind === "approval") });
  }
  return null;
}

/** The phone page says it's open and in front (it polls every few seconds while it is). */
export async function markPhoneOpen(db: D1Database, userId: string, now: number) {
  await db.prepare("INSERT INTO phone_open (user_id, at) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET at = excluded.at").bind(userId, now).run();
}
