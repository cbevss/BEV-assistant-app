import { beforeEach, describe, expect, it } from "vitest";
import { app, b64url, sha256, type Env } from "../src/index";
import { cloudOrigin } from "../src/cloudlink";
import { testDb } from "./d1";

const BASE = "https://accounts.example.workers.dev";
const CLOUD = "https://bev-cloud.someone.workers.dev";
const KEY = "a".repeat(64);
let env: Env;
let cloudCalls: Array<{ url: string; auth: string | null; body: any }>;
let cloudAnswer: () => Response;

beforeEach(() => {
  env = { DB: testDb(), DISCORD_CLIENT_ID: "cid", DISCORD_CLIENT_SECRET: "secret" };
  cloudCalls = [];
  cloudAnswer = () => Response.json({ reply: "Two PRs open, sir.", for_pc: ["open Spotify", 5] });
});

const fake = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  if (url.endsWith("/oauth2/token")) return Response.json({ access_token: "dtok" });
  if (url.endsWith("/users/@me")) return Response.json({ id: "123456789", username: "cbev" });
  if (url.startsWith(CLOUD)) {
    cloudCalls.push({ url, auth: new Headers(init?.headers).get("authorization"), body: JSON.parse(String(init?.body)) });
    return cloudAnswer();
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

describe("PC-off mode", () => {
  it("only accepts a workers.dev origin", () => {
    expect(cloudOrigin(CLOUD + "/")).toBe(CLOUD);
    for (const bad of ["http://x.workers.dev", "https://evil.example", "https://x.workers.dev.evil.com", "https://x.workers.dev/api", "https://u:p@x.workers.dev", "https://x.workers.dev:8443", 5, ""]) expect(cloudOrigin(bad)).toBeNull();
  });

  it("links, answers from the cloud and unlinks", async () => {
    const t = await signIn();
    expect(((await (await call("/phone/status", t)).json()) as { cloud: boolean }).cloud).toBe(false);
    expect((await call("/phone/cloud", t, "POST", { text: "hi" })).status).toBe(409);
    expect((await call("/phone/cloud-link", t, "PUT", { url: "https://evil.example", key: KEY })).status).toBe(400);
    expect((await call("/phone/cloud-link", t, "PUT", { url: CLOUD, key: "short" })).status).toBe(400);
    expect((await call("/phone/cloud-link", t, "PUT", { url: CLOUD, key: KEY })).status).toBe(200);
    const row = await env.DB.prepare("SELECT * FROM cloud_links").first<Record<string, string>>();
    expect(JSON.stringify(row)).not.toContain(KEY);
    expect(((await (await call("/phone/status", t)).json()) as { cloud: boolean }).cloud).toBe(true);

    const history = [{ role: "user", content: "earlier" }, { role: "system", content: "x" }, { role: "assistant", content: "ok" }];
    const r = await call("/phone/cloud", t, "POST", { text: " any PRs? ", history });
    expect(await r.json()).toEqual({ reply: "Two PRs open, sir.", for_pc: ["open Spotify"] });
    expect(cloudCalls[0]).toEqual({ url: `${CLOUD}/api/phone-chat`, auth: `Bearer ${KEY}`, body: { text: "any PRs?", history: [history[0], history[2]] } });

    cloudAnswer = () => new Response("unauthorised", { status: 401 });
    expect(((await (await call("/phone/cloud", t, "POST", { text: "x" })).json()) as { error: string }).error).toMatch(/refresh/);
    cloudAnswer = () => Response.json({ error: "Something went wrong in the cloud: anthropic 529" }, { status: 502 });
    expect(((await (await call("/phone/cloud", t, "POST", { text: "x" })).json()) as { error: string }).error).toMatch(/anthropic 529/);

    expect((await call("/phone/cloud-link", t, "DELETE")).status).toBe(200);
    expect((await call("/phone/cloud", t, "POST", { text: "hi" })).status).toBe(409);
  });

  it("keeps each account's link to itself and rate limits", async () => {
    const t = await signIn();
    await call("/phone/cloud-link", t, "PUT", { url: CLOUD, key: KEY });
    // Another account's link is never used.
    await env.DB.prepare("UPDATE cloud_links SET user_id = 'someone-else'").run();
    expect((await call("/phone/cloud", t, "POST", { text: "x" })).status).toBe(409);
    await env.DB.prepare("UPDATE cloud_links SET user_id = (SELECT id FROM users LIMIT 1)").run();
    for (let i = 0; i < 15; i++) expect((await call("/phone/cloud", t, "POST", { text: "x" })).status).toBe(200);
    expect((await call("/phone/cloud", t, "POST", { text: "x" })).status).toBe(429);
    expect((await call("/phone/cloud", t, "POST", { text: "" })).status).toBe(400);
  });

  it("is removed with the account", async () => {
    const t = await signIn();
    await call("/phone/cloud-link", t, "PUT", { url: CLOUD, key: KEY });
    expect((await call("/account", t, "DELETE")).status).toBe(200);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM cloud_links").first()).toEqual({ n: 0 });
  });
});
