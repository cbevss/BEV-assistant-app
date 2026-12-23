import { beforeEach, describe, expect, it } from "vitest";
import { app, b64url, cleanup, redirectAllowed, sha256, LIMITS, type Env } from "../src/index";
import { testDb } from "./d1";

const BASE = "https://accounts.example.workers.dev";
const LOOPBACK = "http://127.0.0.1:51234/callback";

function fakeDiscord(user = { id: "123456789", username: "cbev", global_name: "Cbev", avatar: "abc" }) {
  const calls: string[] = [];
  const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push(url);
    if (url.endsWith("/oauth2/token")) {
      const p = new URLSearchParams(String(init?.body));
      return p.get("code") === "discord-ok" ? Response.json({ access_token: "dtok" }) : new Response("bad", { status: 400 });
    }
    if (url.endsWith("/users/@me")) return Response.json(user);
    return new Response("?", { status: 404 });
  }) as typeof fetch;
  return { f, calls };
}

let env: Env;
beforeEach(() => {
  env = { DB: testDb(), DISCORD_CLIENT_ID: "cid", DISCORD_CLIENT_SECRET: "secret", WEB_ORIGINS: "https://app.bev.test" };
});

async function pkce() {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  return { verifier, challenge: await sha256(verifier) };
}

/** Run the whole sign-in and return a session token. */
async function signIn(handler = app(fakeDiscord().f), device = "Desktop PC") {
  const { verifier, challenge } = await pkce();
  const state = "app-state-1234567890";
  const start = await handler(new Request(`${BASE}/auth/discord?redirect=${encodeURIComponent(LOOPBACK)}&state=${state}&challenge=${challenge}`), env);
  expect(start.status).toBe(302);
  const toDiscord = new URL(start.headers.get("location")!);
  expect(toDiscord.origin).toBe("https://discord.com");
  expect(toDiscord.searchParams.get("scope")).toBe("identify");
  const cb = await handler(new Request(`${BASE}/auth/discord/callback?code=discord-ok&state=${toDiscord.searchParams.get("state")}`), env);
  const back = new URL(cb.headers.get("location")!);
  expect(back.origin + back.pathname).toBe(LOOPBACK);
  expect(back.searchParams.get("state")).toBe(state);
  const code = back.searchParams.get("code")!;
  const tok = await handler(new Request(`${BASE}/auth/token`, { method: "POST", body: JSON.stringify({ code, verifier, device }) }), env);
  expect(tok.status).toBe(200);
  const j = (await tok.json()) as { token: string; user: { name: string; avatar: string } };
  return { token: j.token, user: j.user, code, verifier };
}

const req = (path: string, token: string, init: RequestInit = {}) =>
  new Request(`${BASE}${path}`, { ...init, headers: { authorization: `Bearer ${token}`, ...(init.headers ?? {}) } });

describe("sign-in with Discord", () => {
  it("signs in through the loopback redirect and returns a session", async () => {
    const { token, user } = await signIn();
    expect(token.length).toBeGreaterThan(30);
    expect(user.name).toBe("Cbev");
    expect(user.avatar).toContain("cdn.discordapp.com/avatars/123456789/abc.png");
    const me = (await (await app()(req("/me", token), env)).json()) as { devices: { device: string; current: boolean }[] };
    expect(me.devices).toEqual([expect.objectContaining({ device: "Desktop PC", current: true })]);
  });

  it("only redirects to the app on this PC or a configured web origin", () => {
    expect(redirectAllowed(LOOPBACK, env)).toBe(true);
    expect(redirectAllowed("http://localhost:5000/cb", env)).toBe(true);
    expect(redirectAllowed("https://app.bev.test/auth", env)).toBe(true);
    expect(redirectAllowed("https://evil.example/cb", env)).toBe(false);
    expect(redirectAllowed("http://127.0.0.1/cb", env)).toBe(false); // no port: not the app's listener
    expect(redirectAllowed("not a url", env)).toBe(false);
  });

  it("refuses a code used twice or with the wrong verifier", async () => {
    const handler = app(fakeDiscord().f);
    const { code, verifier } = await signIn(handler);
    const again = await handler(new Request(`${BASE}/auth/token`, { method: "POST", body: JSON.stringify({ code, verifier }) }), env);
    expect(again.status).toBe(400);

    // A fresh sign-in, but someone else's verifier.
    const { challenge } = await pkce();
    const start = await handler(new Request(`${BASE}/auth/discord?redirect=${encodeURIComponent(LOOPBACK)}&state=abcdefghijklmnop&challenge=${challenge}`), env);
    const st = new URL(start.headers.get("location")!).searchParams.get("state");
    const cb = await handler(new Request(`${BASE}/auth/discord/callback?code=discord-ok&state=${st}`), env);
    const c2 = new URL(cb.headers.get("location")!).searchParams.get("code");
    const wrong = await handler(new Request(`${BASE}/auth/token`, { method: "POST", body: JSON.stringify({ code: c2, verifier: "x".repeat(43) }) }), env);
    expect(wrong.status).toBe(400);
  });

  it("sends the user back with an error when they cancel at Discord", async () => {
    const handler = app(fakeDiscord().f);
    const { challenge } = await pkce();
    const start = await handler(new Request(`${BASE}/auth/discord?redirect=${encodeURIComponent(LOOPBACK)}&state=abcdefghijklmnop&challenge=${challenge}`), env);
    const st = new URL(start.headers.get("location")!).searchParams.get("state");
    const cb = await handler(new Request(`${BASE}/auth/discord/callback?error=access_denied&state=${st}`), env);
    expect(new URL(cb.headers.get("location")!).searchParams.get("error")).toBe("cancelled");
  });

  it("is the same account when the same Discord user signs in on another device", async () => {
    const a = await signIn(app(fakeDiscord().f), "Desktop");
    const b = await signIn(app(fakeDiscord().f), "Laptop");
    expect(a.user).toEqual(b.user);
    const me = (await (await app()(req("/me", b.token), env)).json()) as { devices: unknown[] };
    expect(me.devices).toHaveLength(2);
  });

  it("rejects requests without a valid session", async () => {
    expect((await app()(new Request(`${BASE}/me`), env)).status).toBe(401);
    expect((await app()(req("/me", "x".repeat(43)), env)).status).toBe(401);
  });
});

describe("encrypted vault and sync", () => {
  it("stores the wrapped key once and refuses to overwrite it by accident", async () => {
    const { token } = await signIn();
    expect((await app()(req("/vault", token), env)).status).toBe(404);
    const vault = { v: 1, kdf: "PBKDF2-SHA256", wrapped: { passphrase: "aaa", recovery: "bbb" } };
    const put = (b: unknown) => app()(req("/vault", token, { method: "PUT", body: JSON.stringify(b) }), env);
    expect((await put({ vault })).status).toBe(200);
    expect((await put({ vault: { ...vault, v: 2 } })).status).toBe(409);
    expect((await put({ vault: { ...vault, v: 2 }, replace: true })).status).toBe(200);
    const got = (await (await app()(req("/vault", token), env)).json()) as { vault: { v: number } };
    expect(got.vault.v).toBe(2);
  });

  it("pushes and pulls changes in order, including deletions", async () => {
    const { token } = await signIn();
    const push = (items: unknown[]) => app()(req("/sync/push", token, { method: "POST", body: JSON.stringify({ items }) }), env);
    const pull = async (since: number) => (await (await app()(req(`/sync/pull?since=${since}`, token), env)).json()) as { items: { id: string; deleted: boolean; ct?: string }[]; cursor: number; more: boolean };

    expect((await push([{ id: "mem-aaaaaaaa", kind: "memory", iv: "iv1", ct: "ct1" }, { id: "note-bbbbbbbb", kind: "note", iv: "iv2", ct: "ct2" }])).status).toBe(200);
    const first = await pull(0);
    expect(first.items.map((i) => i.id)).toEqual(["mem-aaaaaaaa", "note-bbbbbbbb"]);
    expect(first.cursor).toBe(2);

    await push([{ id: "mem-aaaaaaaa", kind: "memory", deleted: true }]);
    const next = await pull(first.cursor);
    expect(next.items).toEqual([{ id: "mem-aaaaaaaa", kind: "memory", deleted: true }]);
    expect((await pull(next.cursor)).items).toEqual([]);
  });

  it("validates pushes", async () => {
    const { token } = await signIn();
    const push = (items: unknown) => app()(req("/sync/push", token, { method: "POST", body: JSON.stringify({ items }) }), env);
    expect((await push([{ id: "x", kind: "memory", iv: "a", ct: "b" }])).status).toBe(400);
    expect((await push([{ id: "mem-aaaaaaaa", kind: "passwords", iv: "a", ct: "b" }])).status).toBe(400);
    expect((await push([{ id: "mem-aaaaaaaa", kind: "memory" }])).status).toBe(400);
    expect((await push([{ id: "mem-aaaaaaaa", kind: "memory", iv: "a", ct: "x".repeat(LIMITS.itemBytes + 1) }])).status).toBe(413);
  });

  it("keeps each account's data apart", async () => {
    const a = await signIn(app(fakeDiscord().f));
    const b = await signIn(app(fakeDiscord({ id: "987654321", username: "other", global_name: null, avatar: null } as never).f));
    await app()(req("/sync/push", a.token, { method: "POST", body: JSON.stringify({ items: [{ id: "mem-aaaaaaaa", kind: "memory", iv: "i", ct: "c" }] }) }), env);
    const other = (await (await app()(req("/sync/pull?since=0", b.token), env)).json()) as { items: unknown[] };
    expect(other.items).toEqual([]);
  });
});

describe("devices, export and deletion", () => {
  it("signs out this device or another one", async () => {
    const a = await signIn(app(fakeDiscord().f), "Desktop");
    const b = await signIn(app(fakeDiscord().f), "Laptop");
    const me = (await (await app()(req("/me", a.token), env)).json()) as { devices: { id: string; device: string }[] };
    const laptop = me.devices.find((d) => d.device === "Laptop")!;
    await app()(req(`/sessions/${laptop.id}`, a.token, { method: "DELETE" }), env);
    expect((await app()(req("/me", b.token), env)).status).toBe(401);
    await app()(req("/auth/logout", a.token, { method: "POST" }), env);
    expect((await app()(req("/me", a.token), env)).status).toBe(401);
  });

  it("exports everything and erases the account on request", async () => {
    const { token } = await signIn();
    await app()(req("/vault", token, { method: "PUT", body: JSON.stringify({ vault: { v: 1 } }) }), env);
    await app()(req("/sync/push", token, { method: "POST", body: JSON.stringify({ items: [{ id: "mem-aaaaaaaa", kind: "memory", iv: "i", ct: "c" }] }) }), env);
    const ex = (await (await app()(req("/export", token), env)).json()) as { vault: unknown; items: unknown[] };
    expect(ex.vault).toEqual({ v: 1 });
    expect(ex.items).toHaveLength(1);

    expect((await app()(req("/account", token, { method: "DELETE" }), env)).status).toBe(200);
    expect((await app()(req("/me", token), env)).status).toBe(401);
    for (const t of ["users", "items", "vaults", "sessions", "counters"]) {
      const n = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${t}`).first<{ n: number }>();
      expect(n?.n).toBe(0);
    }
  });

  it("erases synced data but keeps the account, telling other devices to delete their copies", async () => {
    const { token } = await signIn();
    const push = (items: unknown[]) => app()(req("/sync/push", token, { method: "POST", body: JSON.stringify({ items }) }), env);
    await push([
      { id: "mem-aaaaaaaa", kind: "memory", iv: "i", ct: "secret1" },
      { id: "note-bbbbbbbb", kind: "note", iv: "i", ct: "secret2" },
    ]);
    const erase = (kinds?: string[]) => app()(req("/data/erase", token, { method: "POST", body: JSON.stringify(kinds ? { kinds } : {}) }), env);
    const r = (await (await erase(["memory"])).json()) as { erased: number };
    expect(r.erased).toBe(1);
    const pulled = (await (await app()(req("/sync/pull?since=2", token), env)).json()) as { items: unknown[] };
    expect(pulled.items).toEqual([{ id: "mem-aaaaaaaa", kind: "memory", deleted: true }]);
    await erase();
    const left = await env.DB.prepare("SELECT COUNT(*) AS n FROM items WHERE ct != ''").first<{ n: number }>();
    expect(left?.n).toBe(0);
    expect((await app()(req("/me", token), env)).status).toBe(200);
    expect((await erase(["passwords"])).status).toBe(400);
  });

  it("answers the web version's preflight only for configured origins", async () => {
    const ok = await app()(new Request(`${BASE}/me`, { method: "OPTIONS", headers: { origin: "https://app.bev.test" } }), env);
    expect(ok.headers.get("access-control-allow-origin")).toBe("https://app.bev.test");
    const no = await app()(new Request(`${BASE}/me`, { method: "OPTIONS", headers: { origin: "https://evil.example" } }), env);
    expect(no.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("cleans up stale sign-ins", async () => {
    const { challenge } = await pkce();
    await app(fakeDiscord().f)(new Request(`${BASE}/auth/discord?redirect=${encodeURIComponent(LOOPBACK)}&state=abcdefghijklmnop&challenge=${challenge}`), env);
    await cleanup(env, Date.now() + 11 * 60_000);
    const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM pending_logins").first<{ n: number }>();
    expect(n?.n).toBe(0);
  });
});

describe("phone control", () => {
  const msg = (dir: string, ct = "QUJDREVGR0g=") => ({ method: "POST", body: JSON.stringify({ dir, iv: "AAAAAAAAAAAAAAAA", ct }) });

  it("serves the phone page with a strict content security policy", async () => {
    const r = await app()(new Request(`${BASE}/phone`), env);
    expect(r.status).toBe(200);
    const csp = r.headers.get("content-security-policy")!;
    expect(csp).toMatch(/default-src 'none'/);
    const nonce = /script-src 'nonce-([^']+)'/.exec(csp)![1];
    const html = await r.text();
    expect(html).toContain(`<script nonce="${nonce}">`);
    expect(html).not.toContain("__NONCE__");
    expect(html).not.toMatch(/innerHTML/);
    // The logo's spin class must not be one the page already styles (it once borrowed .live, the live panel's).
    expect(html).not.toMatch(/mark\.live|big live|toggle\("live"/);
  });

  it("lets the phone page sign in on this service, nowhere else", () => {
    expect(redirectAllowed(`${BASE}/phone`, env, BASE)).toBe(true);
    expect(redirectAllowed(`${BASE}/phone?x=1`, env, BASE)).toBe(false);
    expect(redirectAllowed(`${BASE}/other`, env, BASE)).toBe(false);
    expect(redirectAllowed("https://evil.example/phone", env, BASE)).toBe(false);
  });

  it("runs a live screen feed only while the phone is watching", async () => {
    const { token } = await signIn();
    const h = app();
    const post = (path: string, b: unknown) => h(req(path, token, { method: "POST", body: JSON.stringify(b) }), env);
    const frame = { iv: "AAAAAAAAAAAAAAAA", ct: "QUJDREVGR0g=" };
    // Nobody watching: frames are refused and the PC isn't told to stream.
    expect((await post("/phone/frame", frame)).status).toBe(409);
    let inbox = (await (await h(req("/phone/messages?dir=to_pc&since=0", token), env)).json()) as { live_until?: number };
    expect(inbox.live_until).toBeUndefined();
    // The phone starts watching: the PC's next poll says so, with the display.
    expect((await post("/phone/live", { on: true, display: "all" })).status).toBe(200);
    inbox = (await (await h(req("/phone/messages?dir=to_pc&since=0", token), env)).json()) as { live_until?: number; live_display?: string };
    expect(inbox.live_until).toBeGreaterThan(Date.now());
    expect((inbox as { live_display?: string }).live_display).toBe("all");
    // A particular monitor is kept as asked; anything else falls back to the main one.
    await post("/phone/live", { on: true, display: "display:1" });
    inbox = (await (await h(req("/phone/messages?dir=to_pc&since=0", token), env)).json()) as { live_until?: number };
    expect((inbox as { live_display?: string }).live_display).toBe("display:1");
    await post("/phone/live", { on: true, display: "display:999; drop" });
    inbox = (await (await h(req("/phone/messages?dir=to_pc&since=0", token), env)).json()) as { live_until?: number };
    expect((inbox as { live_display?: string }).live_display).toBe("primary");
    // A frame goes up and comes down once.
    const up = (await (await post("/phone/frame", frame)).json()) as { seq: number };
    expect(up.seq).toBe(1);
    const got = (await (await h(req("/phone/frame?after=0", token), env)).json()) as { seq: number; ct?: string };
    expect(got.seq).toBe(1);
    expect(got.ct).toBe(frame.ct);
    const same = (await (await h(req("/phone/frame?after=1", token), env)).json()) as { ct?: string };
    expect(same.ct).toBeUndefined();
    // Too fast is refused; too big is refused.
    expect((await post("/phone/frame", frame)).status).toBe(429);
    expect((await post("/phone/frame", { iv: frame.iv, ct: "A".repeat(LIMITS.phoneScreen + 4) })).status).toBe(413);
    // Stopping clears the frame and refuses more.
    expect((await post("/phone/live", { on: false })).status).toBe(200);
    expect((await post("/phone/frame", frame)).status).toBe(409);
    const gone = (await (await h(req("/phone/frame?after=0", token), env)).json()) as { ct?: string };
    expect(gone.ct).toBeUndefined();
  });

  it("passes live-video set-up messages between the PC and the phone, each side seeing only its own", async () => {
    const { token } = await signIn();
    const h = app();
    const post = (b: unknown) => h(req("/phone/rtc", token, { method: "POST", body: JSON.stringify(b) }), env);
    const sealed = { iv: "AAAAAAAAAAAAAAAA", ct: "QUJDREVGR0g=" };
    expect((await h(new Request(`${BASE}/phone/rtc?for=pc`), env)).status).toBe(401);
    expect((await post({ to: "pc", ...sealed })).status).toBe(200);
    expect((await post({ to: "phone", ...sealed })).status).toBe(200);
    expect((await post({ to: "nobody", ...sealed })).status).toBe(400);
    expect((await post({ to: "pc", iv: "x", ct: "<script>" })).status).toBe(400);
    const forPc = (await (await h(req("/phone/rtc?for=pc&after=0", token), env)).json()) as { messages: { id: number }[]; latest: number };
    expect(forPc.messages).toHaveLength(1);
    const later = (await (await h(req(`/phone/rtc?for=pc&after=${forPc.messages[0].id}`, token), env)).json()) as { messages: unknown[] };
    expect(later.messages).toHaveLength(0);
    // No TURN key set: STUN only.
    const ice = (await (await h(req("/phone/ice", token), env)).json()) as { iceServers: unknown[]; relay: boolean };
    expect(ice.relay).toBe(false);
    expect(ice.iceServers.length).toBeGreaterThan(0);
  });

  it("relays ciphertext both ways and marks the PC online when it listens", async () => {
    const { token } = await signIn();
    const h = app();
    expect((await h(new Request(`${BASE}/phone/messages?dir=to_pc`), env)).status).toBe(401);
    expect((await h(req("/phone/messages", token, msg("to_pc")), env)).status).toBe(200);
    expect((await h(req("/phone/messages", token, msg("to_phone")), env)).status).toBe(200);
    let st = (await (await h(req("/phone/status", token), env)).json()) as { pc_last_seen: number | null };
    expect(st.pc_last_seen).toBeNull();
    const toPc = (await (await h(req("/phone/messages?dir=to_pc&since=0", token), env)).json()) as { messages: { id: number; ct: string }[]; latest: number };
    expect(toPc.messages).toHaveLength(1);
    expect(toPc.latest).toBe(toPc.messages[0].id);
    st = (await (await h(req("/phone/status", token), env)).json()) as { pc_last_seen: number | null };
    expect(st.pc_last_seen).toBeGreaterThan(0);
    const after = (await (await h(req(`/phone/messages?dir=to_pc&since=${toPc.latest}`, token), env)).json()) as { messages: unknown[] };
    expect(after.messages).toHaveLength(0);
    const skip = (await (await h(req("/phone/messages?dir=to_pc&since=-1", token), env)).json()) as { messages: unknown[]; latest: number };
    expect(skip).toEqual({ messages: [], latest: toPc.latest });
  });

  it("rejects bad messages, big ones to the PC, and floods", async () => {
    const { token } = await signIn();
    const h = app();
    expect((await h(req("/phone/messages", token, msg("sideways")), env)).status).toBe(400);
    expect((await h(req("/phone/messages", token, { method: "POST", body: JSON.stringify({ dir: "to_pc", iv: "x", ct: "<script>" }) }), env)).status).toBe(400);
    // Pictures and files from the phone can be big, up to the screenshot limit.
    expect((await h(req("/phone/messages", token, msg("to_pc", "A".repeat(LIMITS.phoneMessage + 4))), env)).status).toBe(200);
    expect((await h(req("/phone/messages", token, msg("to_pc", "A".repeat(LIMITS.phoneUpload + 4))), env)).status).toBe(413);
    // A screenshot can go to the phone; only the newest few are kept.
    for (let i = 0; i < 4; i++) expect((await h(req("/phone/messages", token, msg("to_phone", "A".repeat(LIMITS.phoneMessage + 4))), env)).status).toBe(200);
    const got = (await (await h(req("/phone/messages?dir=to_phone&since=0", token), env)).json()) as { messages: unknown[] };
    expect(got.messages).toHaveLength(LIMITS.phoneScreensKeep);
    let last = 200;
    for (let i = 0; i < LIMITS.phonePerMinute; i++) last = (await h(req("/phone/messages", token, msg("to_pc")), env)).status;
    expect(last).toBe(429);
  });

  it("other accounts can't read your messages, and they go with the account", async () => {
    const a = await signIn();
    const b = await signIn(app(fakeDiscord({ id: "987654321", username: "other", global_name: "Other", avatar: "x" }).f));
    const h = app();
    await h(req("/phone/messages", a.token, msg("to_pc")), env);
    const theirs = (await (await h(req("/phone/messages?dir=to_pc&since=0", b.token), env)).json()) as { messages: unknown[] };
    expect(theirs.messages).toHaveLength(0);
    await h(req("/account", a.token, { method: "DELETE" }), env);
    const left = await env.DB.prepare("SELECT COUNT(*) AS n FROM phone_messages").first<{ n: number }>();
    expect(left?.n).toBe(0);
  });

  it("old messages are cleaned up", async () => {
    const { token } = await signIn();
    await app()(req("/phone/messages", token, msg("to_pc")), env);
    await cleanup(env, Date.now() + LIMITS.phoneTtl + 1000);
    const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM phone_messages").first<{ n: number }>();
    expect(n?.n).toBe(0);
  });
});

describe("phone icons", () => {
  it("serves the home-screen icons and manifest", async () => {
    const icon = await app()(new Request(`${BASE}/phone/icon-180.png`), env);
    expect(icon.status).toBe(200);
    expect(icon.headers.get("content-type")).toBe("image/png");
    const bytes = new Uint8Array(await icon.arrayBuffer());
    expect([...bytes.slice(1, 4)].map((c) => String.fromCharCode(c)).join("")).toBe("PNG");
    const m = (await (await app()(new Request(`${BASE}/phone/manifest.webmanifest`), env)).json()) as { name: string; icons: unknown[] };
    expect(m.name).toBe("BEV");
    expect(m.icons).toHaveLength(2);
    expect((await app()(new Request(`${BASE}/phone/nope.png`), env)).status).not.toBe(200);
  });
});
