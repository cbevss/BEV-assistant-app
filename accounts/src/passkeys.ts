/**
 * Passkeys (WebAuthn) for BEV accounts: sign in with Face ID, a fingerprint or
 * a security key instead of going through Discord every time.
 *
 * An account is still created with Discord; once signed in, a device can add
 * passkeys to it. Sign-in with a passkey then hands back a session the same
 * way the Discord sign-in does.
 *
 * The phone page can also store an "unlock blob" with a passkey: the phone's
 * encryption key, sealed in the browser with a secret only that passkey can
 * produce (the WebAuthn PRF extension). The server can't open it; it only
 * gives it back after a passkey sign-in, so Face ID can unlock BEV too.
 *
 * Routes (all JSON):
 *   POST   /auth/passkey/options              → { challenge, rpId }                  sign-in, no session needed
 *   POST   /auth/passkey   { assertion, device } → { token, user, unlock? }
 *   POST   /passkeys/options   (Bearer)       → { challenge, rp, user, exclude }      to add one
 *   POST   /passkeys           (Bearer)       { id, clientDataJSON, authenticatorData, publicKey, alg, name }
 *   GET    /passkeys           (Bearer)       → { passkeys: [...] }
 *   PATCH  /passkeys/:id       (Bearer)       { name?, unlock? }
 *   DELETE /passkeys/:id       (Bearer)
 *   POST   /passkeys/check/options (Bearer)   → { challenge, rpId, allow }           app lock
 *   POST   /passkeys/check     (Bearer)       { assertion } → { ok }
 */

export const PASSKEY_LIMITS = {
  perUser: 10,
  challengeTtl: 5 * 60_000,
  /** Unauthenticated sign-in challenges handed out per minute, across everyone. */
  signInPerMinute: 300,
  unlockBytes: 1024,
};

/** COSE algorithm ids we accept: ES256 and RS256 (what passkeys use). */
const ALGS = new Set([-7, -257]);
const enc = new TextEncoder();

export function fromB64url(s: string): Uint8Array {
  const b = s.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(b + "=".repeat((4 - (b.length % 4)) % 4)), (c) => c.charCodeAt(0));
}

function toB64url(u8: Uint8Array): string {
  let s = "";
  for (const x of u8) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const B64URL = /^[A-Za-z0-9_-]+$/;
const isB64url = (s: unknown, max = 4096): s is string => typeof s === "string" && s.length > 0 && s.length <= max && B64URL.test(s);
export const CRED_ID = /^[A-Za-z0-9_-]{16,1400}$/;

/** WebAuthn ECDSA signatures are DER; WebCrypto wants r‖s, 32 bytes each. */
export function derToRaw(der: Uint8Array): Uint8Array | null {
  let i = 0;
  if (der[i++] !== 0x30) return null;
  let len = der[i++];
  if (len & 0x80) i += len & 0x7f; // long form (never for P-256, but be safe)
  const out = new Uint8Array(64);
  for (let part = 0; part < 2; part++) {
    if (der[i++] !== 0x02) return null;
    len = der[i++];
    let v = der.subarray(i, i + len);
    i += len;
    while (v.length > 32 && v[0] === 0) v = v.subarray(1);
    if (v.length > 32) return null;
    out.set(v, part * 32 + (32 - v.length));
  }
  return out;
}

interface AuthData {
  rpIdHash: Uint8Array;
  up: boolean;
  uv: boolean;
  counter: number;
  credId?: Uint8Array;
}

export function parseAuthData(a: Uint8Array): AuthData | null {
  if (a.length < 37) return null;
  const flags = a[32];
  const counter = ((a[33] << 24) >>> 0) + (a[34] << 16) + (a[35] << 8) + a[36];
  const out: AuthData = { rpIdHash: a.subarray(0, 32), up: !!(flags & 1), uv: !!(flags & 4), counter };
  if (flags & 0x40) {
    // attested credential data: aaguid(16) | idLen(2) | id | key…
    if (a.length < 55) return null;
    const n = (a[53] << 8) + a[54];
    if (a.length < 55 + n) return null;
    out.credId = a.subarray(55, 55 + n);
  }
  return out;
}

const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

async function importKey(spki: Uint8Array, alg: number): Promise<CryptoKey> {
  return alg === -7
    ? crypto.subtle.importKey("spki", spki, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"])
    : crypto.subtle.importKey("spki", spki, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
}

interface Ctx {
  db: D1Database;
  origin: string;
  rpId: string;
  now: number;
}

/** Hands out a one-time challenge. userId is set when the person is already signed in. */
async function newChallenge(c: Ctx, purpose: "register" | "signin" | "check", userId: string | null): Promise<string> {
  const ch = toB64url(crypto.getRandomValues(new Uint8Array(32)));
  await c.db.prepare("INSERT INTO webauthn_challenges (challenge, user_id, purpose, created_at) VALUES (?, ?, ?, ?)").bind(ch, userId, purpose, c.now).run();
  return ch;
}

/** Checks clientDataJSON and uses up its challenge. Returns the challenge's owner, or an error. */
async function checkClientData(
  c: Ctx,
  clientDataJSON: string,
  type: "webauthn.create" | "webauthn.get",
  purpose: string,
): Promise<{ owner: string | null } | { error: string }> {
  let cd: { type?: string; challenge?: string; origin?: string; crossOrigin?: boolean };
  try {
    cd = JSON.parse(new TextDecoder().decode(fromB64url(clientDataJSON)));
  } catch {
    return { error: "bad passkey response" };
  }
  if (cd.type !== type) return { error: "bad passkey response" };
  if (cd.origin !== c.origin || cd.crossOrigin) return { error: "that passkey response came from another site" };
  if (!isB64url(cd.challenge, 128)) return { error: "bad passkey response" };
  const row = await c.db
    .prepare("SELECT user_id, purpose, created_at FROM webauthn_challenges WHERE challenge = ?")
    .bind(cd.challenge)
    .first<{ user_id: string | null; purpose: string; created_at: number }>();
  // One use only, whatever happens next.
  await c.db.prepare("DELETE FROM webauthn_challenges WHERE challenge = ?").bind(cd.challenge).run();
  if (!row || row.purpose !== purpose || c.now - row.created_at > PASSKEY_LIMITS.challengeTtl) return { error: "that took too long; try again" };
  return { owner: row.user_id };
}

export interface PasskeyRow {
  id: string;
  user_id: string;
  public_key: string;
  alg: number;
  counter: number;
  name: string;
  unlock: string | null;
  created_at: number;
  last_used: number | null;
}

export interface Assertion {
  id?: string;
  clientDataJSON?: string;
  authenticatorData?: string;
  signature?: string;
  userHandle?: string | null;
}

/** Verifies a passkey assertion. Returns the passkey used, or an error for the person. */
async function verifyAssertion(c: Ctx, a: Assertion | undefined, purpose: "signin" | "check", userId?: string): Promise<PasskeyRow | { error: string }> {
  if (!a || !isB64url(a.id, 1400) || !CRED_ID.test(a.id) || !isB64url(a.clientDataJSON) || !isB64url(a.authenticatorData) || !isB64url(a.signature, 1024)) {
    return { error: "bad passkey response" };
  }
  const cd = await checkClientData(c, a.clientDataJSON, "webauthn.get", purpose);
  if ("error" in cd) return cd;
  if (purpose === "check" && cd.owner !== userId) return { error: "that passkey check wasn't for this account" };
  const pk = await c.db.prepare("SELECT * FROM passkeys WHERE id = ?").bind(a.id).first<PasskeyRow>();
  if (!pk || (userId && pk.user_id !== userId)) return { error: "that passkey isn't on a BEV account any more" };
  if (a.userHandle && a.userHandle !== toB64url(enc.encode(pk.user_id))) return { error: "that passkey isn't on a BEV account any more" };
  const authData = fromB64url(a.authenticatorData);
  const ad = parseAuthData(authData);
  if (!ad) return { error: "bad passkey response" };
  if (!same(ad.rpIdHash, new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(c.rpId))))) return { error: "that passkey is for another site" };
  if (!ad.up || !ad.uv) return { error: "the passkey didn't check it was you; try again" };
  const signed = new Uint8Array(authData.length + 32);
  signed.set(authData);
  signed.set(new Uint8Array(await crypto.subtle.digest("SHA-256", fromB64url(a.clientDataJSON))), authData.length);
  let sig = fromB64url(a.signature);
  const key = await importKey(fromB64url(pk.public_key), pk.alg);
  if (pk.alg === -7) {
    const raw = derToRaw(sig);
    if (!raw) return { error: "bad passkey response" };
    sig = raw;
  }
  const ok = await crypto.subtle.verify(pk.alg === -7 ? { name: "ECDSA", hash: "SHA-256" } : { name: "RSASSA-PKCS1-v1_5" }, key, sig, signed);
  if (!ok) return { error: "that passkey's signature didn't check out" };
  // A counter that goes backwards means a copied key: refuse. (Synced passkeys always send 0.)
  if (ad.counter !== 0 || pk.counter !== 0) {
    if (ad.counter <= pk.counter) return { error: "that passkey looks copied; remove it in Settings and add it again" };
  }
  await c.db.prepare("UPDATE passkeys SET counter = ?, last_used = ? WHERE id = ?").bind(ad.counter, c.now, pk.id).run();
  return { ...pk, counter: ad.counter, last_used: c.now };
}

/** Only ever sent to the passkey's own account. The unlock blob is useless without the passkey itself. */
const publicPasskey = (p: PasskeyRow) => ({ id: p.id, name: p.name, created_at: p.created_at, last_used: p.last_used, unlocks: !!p.unlock, unlock: p.unlock ? JSON.parse(p.unlock) : null });

async function list(c: Ctx, userId: string) {
  const r = await c.db.prepare("SELECT * FROM passkeys WHERE user_id = ? ORDER BY created_at").bind(userId).all<PasskeyRow>();
  return r.results;
}

function cleanName(s: unknown): string {
  return (typeof s === "string" ? s : "").replace(/[^\p{L}\p{N} ._()'’-]/gu, "").trim().slice(0, 40) || "Passkey";
}

function cleanUnlock(u: unknown): string | null | undefined {
  if (u === null) return null;
  if (!u || typeof u !== "object") return undefined;
  const { iv, ct, v } = u as { iv?: unknown; ct?: unknown; v?: unknown };
  if (!isB64url(iv, 32) || !isB64url(ct, 256) || v !== 1) return undefined;
  return JSON.stringify({ v: 1, iv, ct });
}

type Json = (data: unknown, status?: number) => Response;

/** Routes that need no session: passkey sign-in. Returns null when the path isn't ours. */
export async function passkeySignIn(
  req: Request,
  url: URL,
  path: string,
  db: D1Database,
  json: Json,
  body: <T>(req: Request, max?: number) => Promise<T | null>,
  issue: (userId: string, device: string) => Promise<{ token: string; user: unknown }>,
): Promise<Response | null> {
  if (req.method !== "POST") return null;
  const c: Ctx = { db, origin: url.origin, rpId: url.hostname, now: Date.now() };
  if (path === "/auth/passkey/options") {
    const recent = await db
      .prepare("SELECT COUNT(*) AS n FROM webauthn_challenges WHERE purpose = 'signin' AND created_at > ?")
      .bind(c.now - 60_000)
      .first<{ n: number }>();
    if ((recent?.n ?? 0) >= PASSKEY_LIMITS.signInPerMinute) return json({ error: "too many sign-ins right now; wait a moment" }, 429);
    return json({ challenge: await newChallenge(c, "signin", null), rpId: c.rpId });
  }
  if (path === "/auth/passkey") {
    const b = await body<{ assertion?: Assertion; device?: string }>(req, 16 * 1024);
    const pk = await verifyAssertion(c, b?.assertion, "signin");
    if ("error" in pk) return json({ error: pk.error }, 400);
    const s = await issue(pk.user_id, b?.device ?? "Passkey");
    return json({ ...s, unlock: pk.unlock ? JSON.parse(pk.unlock) : null, passkey: publicPasskey(pk) });
  }
  return null;
}

/** Signed-in passkey routes. Returns null when the path isn't ours. */
export async function passkeyApi(
  req: Request,
  url: URL,
  path: string,
  db: D1Database,
  user: { id: string; name: string },
  json: Json,
  body: <T>(req: Request, max?: number) => Promise<T | null>,
): Promise<Response | null> {
  const c: Ctx = { db, origin: url.origin, rpId: url.hostname, now: Date.now() };
  if (req.method === "GET" && path === "/passkeys") return json({ passkeys: (await list(c, user.id)).map(publicPasskey) });
  if (req.method === "POST" && path === "/passkeys/options") {
    const mine = await list(c, user.id);
    if (mine.length >= PASSKEY_LIMITS.perUser) return json({ error: `you can have up to ${PASSKEY_LIMITS.perUser} passkeys; remove one first` }, 409);
    return json({
      challenge: await newChallenge(c, "register", user.id),
      rp: { id: c.rpId, name: "BEV" },
      user: { id: toB64url(enc.encode(user.id)), name: user.name, displayName: user.name },
      exclude: mine.map((p) => p.id),
    });
  }
  if (req.method === "POST" && path === "/passkeys") {
    const b = await body<{ id?: string; clientDataJSON?: string; authenticatorData?: string; publicKey?: string; alg?: number; name?: string; unlock?: unknown }>(req, 16 * 1024);
    if (!b || !isB64url(b.id, 1400) || !CRED_ID.test(b.id) || !isB64url(b.clientDataJSON) || !isB64url(b.authenticatorData, 8192) || !isB64url(b.publicKey, 2048)) {
      return json({ error: "bad passkey" }, 400);
    }
    if (!ALGS.has(Number(b.alg))) return json({ error: "this passkey uses a kind of key BEV doesn't support" }, 400);
    const cd = await checkClientData(c, b.clientDataJSON, "webauthn.create", "register");
    if ("error" in cd) return json({ error: cd.error }, 400);
    if (cd.owner !== user.id) return json({ error: "that passkey was started on another account" }, 400);
    const ad = parseAuthData(fromB64url(b.authenticatorData));
    if (!ad || !ad.credId || !same(ad.credId, fromB64url(b.id))) return json({ error: "bad passkey" }, 400);
    if (!same(ad.rpIdHash, new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(c.rpId))))) return json({ error: "that passkey is for another site" }, 400);
    if (!ad.up || !ad.uv) return json({ error: "the passkey didn't check it was you; try again" }, 400);
    try {
      await importKey(fromB64url(b.publicKey), Number(b.alg));
    } catch {
      return json({ error: "that passkey's key couldn't be read" }, 400);
    }
    if ((await list(c, user.id)).length >= PASSKEY_LIMITS.perUser) return json({ error: `you can have up to ${PASSKEY_LIMITS.perUser} passkeys` }, 409);
    if (await db.prepare("SELECT 1 AS x FROM passkeys WHERE id = ?").bind(b.id).first()) return json({ error: "that passkey is already added" }, 409);
    const unlock = cleanUnlock(b.unlock) ?? null;
    await db
      .prepare("INSERT INTO passkeys (id, user_id, public_key, alg, counter, name, unlock, created_at, last_used) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)")
      .bind(b.id, user.id, b.publicKey, Number(b.alg), ad.counter, cleanName(b.name), unlock, c.now)
      .run();
    return json({ ok: true, passkeys: (await list(c, user.id)).map(publicPasskey) });
  }
  const one = /^\/passkeys\/([A-Za-z0-9_-]{16,1400})$/.exec(path);
  if (one && (req.method === "PATCH" || req.method === "DELETE")) {
    const pk = await db.prepare("SELECT * FROM passkeys WHERE id = ? AND user_id = ?").bind(one[1], user.id).first<PasskeyRow>();
    if (!pk) return json({ error: "no such passkey" }, 404);
    if (req.method === "DELETE") {
      await db.prepare("DELETE FROM passkeys WHERE id = ? AND user_id = ?").bind(pk.id, user.id).run();
    } else {
      const b = await body<{ name?: string; unlock?: unknown }>(req, PASSKEY_LIMITS.unlockBytes + 512);
      if (!b) return json({ error: "expected { name } or { unlock }" }, 400);
      if (b.name !== undefined) await db.prepare("UPDATE passkeys SET name = ? WHERE id = ?").bind(cleanName(b.name), pk.id).run();
      if (b.unlock !== undefined) {
        const u = cleanUnlock(b.unlock);
        if (u === undefined) return json({ error: "bad unlock" }, 400);
        await db.prepare("UPDATE passkeys SET unlock = ? WHERE id = ?").bind(u, pk.id).run();
      }
    }
    return json({ ok: true, passkeys: (await list(c, user.id)).map(publicPasskey) });
  }
  if (req.method === "POST" && path === "/passkeys/check/options") {
    const mine = await list(c, user.id);
    if (!mine.length) return json({ error: "add a passkey first" }, 409);
    return json({ challenge: await newChallenge(c, "check", user.id), rpId: c.rpId, allow: mine.map((p) => p.id) });
  }
  if (req.method === "POST" && path === "/passkeys/check") {
    const b = await body<{ assertion?: Assertion }>(req, 16 * 1024);
    const pk = await verifyAssertion(c, b?.assertion, "check", user.id);
    if ("error" in pk) return json({ error: pk.error }, 400);
    return json({ ok: true, unlock: pk.unlock ? JSON.parse(pk.unlock) : null });
  }
  return null;
}
