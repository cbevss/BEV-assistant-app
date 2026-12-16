import { beforeEach, describe, expect, it } from "vitest";
import { app, b64url, cleanup, sha256, type Env } from "../src/index";
import { derToRaw, parseAuthData } from "../src/passkeys";
import { testDb } from "./d1";

const BASE = "https://accounts.example.workers.dev";
const RP = "accounts.example.workers.dev";
const enc = new TextEncoder();

let env: Env;
beforeEach(() => {
  env = { DB: testDb(), DISCORD_CLIENT_ID: "cid", DISCORD_CLIENT_SECRET: "secret" };
});

const discord = (async (input: RequestInfo | URL) => {
  const url = String(input);
  if (url.endsWith("/oauth2/token")) return Response.json({ access_token: "dtok" });
  if (url.endsWith("/users/@me")) return Response.json({ id: "123456789", username: "cbev", global_name: "Cbev", avatar: null });
  return new Response("?", { status: 404 });
}) as typeof fetch;
const h = app(discord);

async function signIn(): Promise<string> {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const start = await h(new Request(`${BASE}/auth/discord?redirect=${encodeURIComponent(`${BASE}/phone`)}&state=state-1234567890abc&challenge=${await sha256(verifier)}`), env);
  const id = new URL(start.headers.get("location")!).searchParams.get("state");
  const cb = await h(new Request(`${BASE}/auth/discord/callback?code=x&state=${id}`), env);
  const code = new URL(cb.headers.get("location")!).searchParams.get("code");
  const r = await h(new Request(`${BASE}/auth/token`, { method: "POST", body: JSON.stringify({ code, verifier, device: "Phone" }) }), env);
  return ((await r.json()) as { token: string }).token;
}

const call = (path: string, token: string | null, method = "GET", body?: unknown) =>
  h(
    new Request(`${BASE}${path}`, {
      method,
      headers: token ? { authorization: `Bearer ${token}` } : {},
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    env,
  );

function rawToDer(raw: Uint8Array): Uint8Array {
  const int = (v: Uint8Array) => {
    let i = 0;
    while (i < v.length - 1 && v[i] === 0) i++;
    v = v.subarray(i);
    if (v[0] & 0x80) v = Uint8Array.from([0, ...v]);
    return [0x02, v.length, ...v];
  };
  const body = [...int(raw.subarray(0, 32)), ...int(raw.subarray(32))];
  return Uint8Array.from([0x30, body.length, ...body]);
}

/** A pretend phone authenticator holding one ES256 passkey. */
async function authenticator(origin = BASE, rp = RP) {
  const keys = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const credId = crypto.getRandomValues(new Uint8Array(32));
  const id = b64url(credId);
  const rpHash = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(rp)));
  let counter = 0;
  const cd = (type: string, challenge: string) => b64url(enc.encode(JSON.stringify({ type, challenge, origin })));
  return {
    id,
    async create(challenge: string, flags = 0x45) {
      const ad = new Uint8Array(37 + 16 + 2 + credId.length + 4);
      ad.set(rpHash);
      ad[32] = flags;
      ad[53] = 0;
      ad[54] = credId.length;
      ad.set(credId, 55);
      return {
        id,
        clientDataJSON: cd("webauthn.create", challenge),
        authenticatorData: b64url(ad),
        publicKey: b64url(new Uint8Array(await crypto.subtle.exportKey("spki", keys.publicKey))),
        alg: -7,
        name: "iPhone",
      };
    },
    async get(challenge: string, opts: { flags?: number; count?: number; userHandle?: string } = {}) {
      const ad = new Uint8Array(37);
      ad.set(rpHash);
      ad[32] = opts.flags ?? 0x05;
      const n = opts.count ?? counter;
      ad[33] = (n >>> 24) & 255;
      ad[34] = (n >>> 16) & 255;
      ad[35] = (n >>> 8) & 255;
      ad[36] = n & 255;
      const clientDataJSON = cd("webauthn.get", challenge);
      const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", Uint8Array.from(atob(clientDataJSON.replace(/-/g, "+").replace(/_/g, "/") + "==".slice(0, (4 - (clientDataJSON.length % 4)) % 4)), (c) => c.charCodeAt(0))));
      const signed = new Uint8Array(37 + 32);
      signed.set(ad);
      signed.set(hash, 37);
      const raw = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, keys.privateKey, signed));
      return { id, clientDataJSON, authenticatorData: b64url(ad), signature: b64url(rawToDer(raw)), userHandle: opts.userHandle ?? null };
    },
  };
}

async function addPasskey(token: string, a: Awaited<ReturnType<typeof authenticator>>, extra: Record<string, unknown> = {}) {
  const opts = (await (await call("/passkeys/options", token, "POST")).json()) as { challenge: string; rp: { id: string }; user: { id: string } };
  return call("/passkeys", token, "POST", { ...(await a.create(opts.challenge)), ...extra });
}

async function passkeySignIn(a: Awaited<ReturnType<typeof authenticator>>, opts = {}) {
  const o = (await (await call("/auth/passkey/options", null, "POST")).json()) as { challenge: string; rpId: string };
  expect(o.rpId).toBe(RP);
  return call("/auth/passkey", null, "POST", { assertion: await a.get(o.challenge, opts), device: "Phone (passkey)" });
}

describe("passkeys", () => {
  it("reads DER signatures and authenticator data", () => {
    const raw = new Uint8Array(64).map((_, i) => (i === 0 || i === 32 ? 0x80 : i));
    expect([...derToRaw(rawToDer(raw))!]).toEqual([...raw]);
    const short = new Uint8Array(64).map((_, i) => (i < 2 ? 0 : i));
    expect([...derToRaw(rawToDer(short))!]).toEqual([...short]);
    expect(derToRaw(new Uint8Array([1, 2, 3]))).toBeNull();
    expect(parseAuthData(new Uint8Array(10))).toBeNull();
  });

  it("adds a passkey to a signed-in account, then signs in with it", async () => {
    const token = await signIn();
    const a = await authenticator();
    const opts = (await (await call("/passkeys/options", token, "POST")).json()) as { rp: { id: string }; user: { id: string; name: string } };
    expect(opts.rp.id).toBe(RP);
    expect(opts.user.name).toBe("Cbev");
    const add = await addPasskey(token, a);
    expect(add.status).toBe(200);
    const list = (await (await call("/passkeys", token)).json()) as { passkeys: { id: string; name: string; unlocks: boolean }[] };
    expect(list.passkeys).toEqual([expect.objectContaining({ id: a.id, name: "iPhone", unlocks: false })]);

    const r = await passkeySignIn(a);
    expect(r.status).toBe(200);
    const j = (await r.json()) as { token: string; user: { name: string } };
    expect(j.user.name).toBe("Cbev");
    const me = (await (await call("/me", j.token)).json()) as { devices: { device: string; current: boolean }[] };
    expect(me.devices.find((d) => d.current)?.device).toBe("Phone (passkey)");
    expect((await (await call("/passkeys", j.token)).json()) as unknown).toMatchObject({ passkeys: [{ last_used: expect.any(Number) }] });
  });

  it("refuses challenges used twice, from another site, or without Face ID", async () => {
    const token = await signIn();
    const a = await authenticator();
    expect((await addPasskey(token, a)).status).toBe(200);
    const o = (await (await call("/auth/passkey/options", null, "POST")).json()) as { challenge: string };
    const assertion = await a.get(o.challenge);
    expect((await call("/auth/passkey", null, "POST", { assertion })).status).toBe(200);
    expect((await call("/auth/passkey", null, "POST", { assertion })).status).toBe(400); // replay

    const evil = await authenticator("https://evil.example");
    const o2 = (await (await call("/auth/passkey/options", null, "POST")).json()) as { challenge: string };
    const fake = { ...(await evil.get(o2.challenge)), id: a.id };
    expect(((await (await call("/auth/passkey", null, "POST", { assertion: fake })).json()) as { error: string }).error).toMatch(/another site/);

    expect((await passkeySignIn(a, { flags: 0x01 })).status).toBe(400); // no user verification
  });

  it("rejects a signature from a different key and an unknown passkey", async () => {
    const token = await signIn();
    const a = await authenticator();
    const b = await authenticator();
    expect((await addPasskey(token, a)).status).toBe(200);
    const o = (await (await call("/auth/passkey/options", null, "POST")).json()) as { challenge: string };
    const forged = { ...(await b.get(o.challenge)), id: a.id };
    expect(((await (await call("/auth/passkey", null, "POST", { assertion: forged })).json()) as { error: string }).error).toMatch(/signature/);
    expect((await passkeySignIn(b)).status).toBe(400);
  });

  it("refuses a counter that goes backwards", async () => {
    const token = await signIn();
    const a = await authenticator();
    expect((await addPasskey(token, a)).status).toBe(200);
    expect((await passkeySignIn(a, { count: 5 })).status).toBe(200);
    expect((await passkeySignIn(a, { count: 5 })).status).toBe(400);
    expect((await passkeySignIn(a, { count: 6 })).status).toBe(200);
  });

  it("can't register a passkey for someone else's challenge", async () => {
    const mine = await signIn();
    const a = await authenticator();
    const opts = (await (await call("/passkeys/options", mine, "POST")).json()) as { challenge: string };
    // Second account (different Discord user) tries to use the first one's challenge.
    const other = app((async (input: RequestInfo | URL) =>
      String(input).endsWith("/users/@me") ? Response.json({ id: "999999999", username: "x" }) : Response.json({ access_token: "t" })) as typeof fetch);
    const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
    const start = await other(new Request(`${BASE}/auth/discord?redirect=${encodeURIComponent(`${BASE}/phone`)}&state=state-1234567890abc&challenge=${await sha256(verifier)}`), env);
    const cb = await other(new Request(`${BASE}/auth/discord/callback?code=x&state=${new URL(start.headers.get("location")!).searchParams.get("state")}`), env);
    const tok = (await (await other(new Request(`${BASE}/auth/token`, { method: "POST", body: JSON.stringify({ code: new URL(cb.headers.get("location")!).searchParams.get("code"), verifier }) }), env)).json()) as { token: string };
    const r = await call("/passkeys", tok.token, "POST", await a.create(opts.challenge));
    expect(r.status).toBe(400);
  });

  it("stores an unlock blob, gives it back after sign-in, renames and removes", async () => {
    const token = await signIn();
    const a = await authenticator();
    const unlock = { v: 1, iv: "AAAAAAAAAAAAAAAA", ct: "Y2lwaGVydGV4dA" };
    expect((await addPasskey(token, a, { unlock })).status).toBe(200);
    const j = (await (await passkeySignIn(a)).json()) as { unlock: unknown; passkey: { unlocks: boolean } };
    expect(j.unlock).toEqual(unlock);
    expect(j.passkey.unlocks).toBe(true);

    expect((await call(`/passkeys/${a.id}`, token, "PATCH", { name: "Work phone <script>" })).status).toBe(200);
    expect((await call(`/passkeys/${a.id}`, token, "PATCH", { unlock: { v: 1, iv: "!", ct: "x" } })).status).toBe(400);
    const list = (await (await call("/passkeys", token)).json()) as { passkeys: { name: string }[] };
    expect(list.passkeys[0].name).toBe("Work phone script");
    expect((await call(`/passkeys/${a.id}`, token, "DELETE")).status).toBe(200);
    expect((await passkeySignIn(a)).status).toBe(400);
  });

  it("checks it's you for the app lock, only with this account's passkeys", async () => {
    const token = await signIn();
    expect((await call("/passkeys/check/options", token, "POST")).status).toBe(409);
    const a = await authenticator();
    expect((await addPasskey(token, a)).status).toBe(200);
    const o = (await (await call("/passkeys/check/options", token, "POST")).json()) as { challenge: string; allow: string[] };
    expect(o.allow).toEqual([a.id]);
    expect((await call("/passkeys/check", token, "POST", { assertion: await a.get(o.challenge) })).status).toBe(200);
    // A sign-in challenge can't be used as a check, or the other way round.
    const s = (await (await call("/auth/passkey/options", null, "POST")).json()) as { challenge: string };
    expect((await call("/passkeys/check", token, "POST", { assertion: await a.get(s.challenge) })).status).toBe(400);
  });

  it("signs out every other device, and passkeys go with the account", async () => {
    const token = await signIn();
    const other = await signIn();
    const a = await authenticator();
    expect((await addPasskey(token, a)).status).toBe(200);
    expect((await call("/sessions", token, "DELETE")).status).toBe(200);
    expect((await call("/me", other)).status).toBe(401);
    expect((await call("/me", token)).status).toBe(200);
    expect((await call("/account", token, "DELETE")).status).toBe(200);
    expect((await passkeySignIn(a)).status).toBe(400);
  });

  it("caps passkeys per account and tidies old challenges", async () => {
    const token = await signIn();
    for (let i = 0; i < 10; i++) expect((await addPasskey(token, await authenticator())).status).toBe(200);
    expect((await call("/passkeys/options", token, "POST")).status).toBe(409);
    await call("/auth/passkey/options", null, "POST");
    await cleanup(env, Date.now() + 11 * 60_000);
    const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM webauthn_challenges").first<{ n: number }>();
    expect(n?.n).toBe(0);
  });
});
