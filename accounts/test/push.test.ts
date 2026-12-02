import { beforeEach, describe, expect, it } from "vitest";
import { app, b64url, sha256, type Env } from "../src/index";
import { encryptPush, pushEndpoint, vapid, vapidHeader } from "../src/push";
import { phoneServiceWorker } from "../src/phone";
import { testDb } from "./d1";

const BASE = "https://accounts.example.workers.dev";
const EP = "https://fcm.googleapis.com/fcm/send/abc123";
const enc = new TextEncoder();
const unb64url = (s: string) => {
  const b = s.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(b + "=".repeat((4 - (b.length % 4)) % 4)), (c) => c.charCodeAt(0));
};

let env: Env;
let pushed: Array<{ url: string; headers: Headers; body: Uint8Array }>;
let pushStatus = 201;
beforeEach(() => {
  env = { DB: testDb(), DISCORD_CLIENT_ID: "cid", DISCORD_CLIENT_SECRET: "secret" };
  pushed = [];
  pushStatus = 201;
});
const fake = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  if (url.endsWith("/oauth2/token")) return Response.json({ access_token: "d" });
  if (url.endsWith("/users/@me")) return Response.json({ id: "123456789", username: "cbev" });
  if (url.startsWith("https://fcm.googleapis.com/")) {
    pushed.push({ url, headers: new Headers(init?.headers), body: init?.body as Uint8Array });
    return new Response("", { status: pushStatus });
  }
  return new Response("?", { status: 404 });
}) as typeof fetch;
const h = app(fake);

async function signIn(): Promise<string> {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const start = await h(new Request(`${BASE}/auth/discord?redirect=${encodeURIComponent(`${BASE}/phone`)}&state=state-1234567890abc&challenge=${await sha256(verifier)}`), env);
  const cb = await h(new Request(`${BASE}/auth/discord/callback?code=x&state=${new URL(start.headers.get("location")!).searchParams.get("state")}`), env);
  const r = await h(new Request(`${BASE}/auth/token`, { method: "POST", body: JSON.stringify({ code: new URL(cb.headers.get("location")!).searchParams.get("code"), verifier }) }), env);
  return ((await r.json()) as { token: string }).token;
}
const call = (path: string, token: string, method = "GET", body?: unknown) =>
  h(new Request(`${BASE}${path}`, { method, headers: { authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body) }), env);

/** A pretend phone's push keys, and decryption as the phone's browser does it (RFC 8291). */
async function phoneKeys() {
  const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const pub = new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer);
  const auth = crypto.getRandomValues(new Uint8Array(16));
  const hk = async (salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, n: number) =>
    new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]), n * 8));
  return {
    keys: { p256dh: b64url(pub), auth: b64url(auth) },
    async open(body: Uint8Array): Promise<string> {
      const salt = body.slice(0, 16);
      const idlen = body[20];
      const asPub = body.slice(21, 21 + idlen);
      const ct = body.slice(21 + idlen);
      const as = await crypto.subtle.importKey("raw", asPub, { name: "ECDH", namedCurve: "P-256" }, false, []);
      const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: as } as any, pair.privateKey, 256));
      const info = new Uint8Array([...enc.encode("WebPush: info\0"), ...pub, ...asPub]);
      const ikm = await hk(auth, ecdh, info, 32);
      const cek = await hk(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
      const nonce = await hk(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
      const pt = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["decrypt"]), ct));
      expect(pt[pt.length - 1]).toBe(2);
      return new TextDecoder().decode(pt.slice(0, -1));
    },
  };
}

describe("push notifications", () => {
  it("only sends to real push services", () => {
    expect(pushEndpoint(EP)).toBe(EP);
    expect(pushEndpoint("https://web.push.apple.com/QGuQ")).toBeTruthy();
    expect(pushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/x")).toBeTruthy();
    for (const bad of ["http://fcm.googleapis.com/x", "https://evil.example/x", "https://fcm.googleapis.com.evil.com/x", "https://push.apple.com.evil.com/", 5]) expect(pushEndpoint(bad)).toBeNull();
  });

  it("encrypts so the phone can open it", async () => {
    const p = await phoneKeys();
    const body = await encryptPush(enc.encode('{"k":"reply"}'), p.keys.p256dh, p.keys.auth);
    expect(body.length).toBeGreaterThan(86);
    expect(await p.open(body)).toBe('{"k":"reply"}');
  });

  it("makes one VAPID key and signs with it", async () => {
    const a = await vapid(env.DB, "secret");
    const b = await vapid(env.DB, "secret");
    expect(a.publicKey).toBe(b.publicKey);
    const row = await env.DB.prepare("SELECT value FROM server_keys").first<{ value: string }>();
    expect(row!.value).not.toMatch(/"d":/);
    const header = await vapidHeader(a, EP, Date.parse("2026-12-02T03:00:00Z"), `${BASE}/phone`);
    const [, jwt, k] = /^vapid t=([^,]+), k=(.+)$/.exec(header)!;
    expect(k).toBe(a.publicKey);
    const [h64, p64, s64] = jwt.split(".");
    expect(JSON.parse(new TextDecoder().decode(unb64url(p64)))).toEqual({ aud: "https://fcm.googleapis.com", exp: Date.parse("2026-12-02T15:00:00Z") / 1000, sub: `${BASE}/phone` });
    const pub = await crypto.subtle.importKey("raw", unb64url(a.publicKey), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    expect(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pub, unb64url(s64), enc.encode(`${h64}.${p64}`))).toBe(true);
  });

  it("subscribes a phone, sends the PC's sealed text, respects kinds and open page", async () => {
    const t = await signIn();
    const p = await phoneKeys();
    expect(((await (await call("/push/key", t)).json()) as { key: string }).key).toMatch(/^[A-Za-z0-9_-]{87}$/);
    expect((await call("/push/subscribe", t, "POST", { endpoint: "https://evil.example/x", keys: p.keys })).status).toBe(400);
    expect((await call("/push/subscribe", t, "POST", { endpoint: EP, keys: { p256dh: "x", auth: "y" } })).status).toBe(400);
    expect((await call("/push/subscribe", t, "POST", { endpoint: EP, keys: p.keys, kinds: ["approval", "alert", "nonsense"] })).status).toBe(200);

    const r = await call("/phone/notify", t, "POST", { kind: "approval", iv: "AAAAAAAAAAAAAAAA", ct: "c2VhbGVk+/=" });
    expect(await r.json()).toEqual({ ok: true, sent: 1 });
    expect(pushed[0].headers.get("urgency")).toBe("high");
    expect(pushed[0].headers.get("content-encoding")).toBe("aes128gcm");
    expect(pushed[0].headers.get("authorization")).toMatch(/^vapid t=/);
    expect(JSON.parse(await p.open(pushed[0].body))).toEqual({ k: "approval", iv: "AAAAAAAAAAAAAAAA", ct: "c2VhbGVk+/=" });

    // Replies are switched off on this phone.
    expect(await (await call("/phone/notify", t, "POST", { kind: "reply", iv: "AAAA", ct: "AAAA" })).json()).toEqual({ ok: true, sent: 0 });
    // The page is open in front: no buzz.
    await call("/phone/messages?dir=to_phone&since=0&visible=1", t);
    expect(await (await call("/phone/notify", t, "POST", { kind: "alert", iv: "AAAA", ct: "AAAA" })).json()).toEqual({ ok: true, sent: 0, open: true });
    expect((await call("/phone/notify", t, "POST", { kind: "shout", iv: "AAAA", ct: "AAAA" })).status).toBe(400);
  });

  it("forgets phones that unsubscribed, and test notifications", async () => {
    const t = await signIn();
    const p = await phoneKeys();
    await call("/push/subscribe", t, "POST", { endpoint: EP, keys: p.keys });
    const r = await call("/push/test", t, "POST", { endpoint: EP });
    expect(r.status).toBe(200);
    expect(JSON.parse(await p.open(pushed[0].body)).body).toMatch(/working/);
    pushStatus = 410;
    expect(await (await call("/phone/notify", t, "POST", { kind: "reply", iv: "AAAA", ct: "AAAA" })).json()).toEqual({ ok: true, sent: 0 });
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM push_subs").first()).toEqual({ n: 0 });
  });

  it("moves an endpoint to whoever subscribes it, unsubscribes, rate limits, and goes with the account", async () => {
    const a = await signIn();
    const p = await phoneKeys();
    await call("/push/subscribe", a, "POST", { endpoint: EP, keys: p.keys });
    expect((await call("/push/subscribe", a, "DELETE", { endpoint: EP })).status).toBe(200);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM push_subs").first()).toEqual({ n: 0 });
    await call("/push/subscribe", a, "POST", { endpoint: EP, keys: p.keys });
    for (let i = 0; i < 30; i++) expect((await call("/phone/notify", a, "POST", { kind: "reply", iv: "AAAA", ct: "AAAA" })).status).toBe(200);
    expect((await call("/phone/notify", a, "POST", { kind: "reply", iv: "AAAA", ct: "AAAA" })).status).toBe(429);
    expect((await call("/account", a, "DELETE")).status).toBe(200);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM push_subs").first()).toEqual({ n: 0 });
  });

  it("serves a service worker that parses", async () => {
    const r = phoneServiceWorker();
    expect(r.headers.get("content-type")).toMatch(/javascript/);
    const js = await r.text();
    expect(() => new Function(js)).not.toThrow();
    expect(js).toContain("bev-phone:notify:");
    expect((await h(new Request(`${BASE}/phone-sw.js`), env)).status).toBe(200);
  });
});
