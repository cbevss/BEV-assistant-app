import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import { Store } from "../src/db";
import { Brain, cleanHistory } from "../src/brain";
import { ExtraTools, cleanIntegrations, extraTools, loadIntegrations, phoneChatKey, saveIntegrations } from "../src/extras";
import { scriptedChat, testEnv } from "./fakes";

afterEach(() => vi.unstubAllGlobals());
const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
const ADMIN = "Bearer test-admin-key-0123456789abcdef";

function jsonFetch(routes: Record<string, unknown>) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    for (const [k, v] of Object.entries(routes)) if (url.startsWith(k)) return typeof v === "number" ? new Response("x", { status: v }) : Response.json(v);
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  return { fn, calls };
}

describe("integrations", () => {
  it("keeps only sane fields", () => {
    expect(cleanIntegrations({ github_token: "ghp_abc123", bot_url: "https://bevbotdiscord.com/", bot_token: "tok en", home_town: "Scunthorpe<script>", extra: 1 })).toEqual({
      github_token: "ghp_abc123",
      bot_url: "https://bevbotdiscord.com",
      home_town: "Scunthorpescript",
    });
    expect(cleanIntegrations({ bot_url: "http://evil.example", github_token: "a b" })).toEqual({});
    expect(cleanIntegrations(null)).toEqual({});
  });

  it("stores them encrypted and reads them back", async () => {
    const env = testEnv();
    const store = new Store(env.DB);
    await saveIntegrations(env, store, { github_token: "ghp_secret", home_town: "Leeds" });
    expect(await store.get("integrations")).not.toMatch(/ghp_secret|Leeds/);
    expect(await loadIntegrations(env, store)).toEqual({ github_token: "ghp_secret", home_town: "Leeds" });
    // A different admin key can't read them.
    expect(await loadIntegrations(testEnv({ DB: env.DB, ADMIN_KEY: "another-admin-key-0123456789" }), store)).toEqual({});
  });

  it("only offers tools that are set up", () => {
    const env = testEnv({ AI_PROVIDER: "openai" });
    expect(extraTools(env, {}).map((t) => t.name)).toEqual(["get_weather"]);
    expect(extraTools(testEnv(), { github_token: "x", bot_url: "https://b", bot_token: "t" }).map((t) => t.name)).toEqual(
      expect.arrayContaining(["github_notifications", "github_builds", "bev_bot_overview", "get_weather", "web_search"]),
    );
  });

  it("is set by the desktop app with the admin key, and never sent back", async () => {
    const env = testEnv();
    const post = (auth: string) =>
      worker.fetch(new Request("https://c.example/api/integrations", { method: "POST", headers: { authorization: auth }, body: JSON.stringify({ github_token: "ghp_x", home_town: "York" }) }), env, ctx);
    expect((await post("Bearer nope")).status).toBe(401);
    const r = (await (await post(ADMIN)).json()) as { integrations: Record<string, unknown> };
    expect(r.integrations).toEqual({ github: true, bot: false, weather: true, home_town: "York", search: false });
    const st = await (await worker.fetch(new Request("https://c.example/api/status", { headers: { authorization: ADMIN } }), env, ctx)).text();
    expect(st).not.toMatch(/ghp_x/);
  });
});

describe("extra tools", () => {
  const now = Date.parse("2026-12-02T03:00:00Z");
  it("reads GitHub with the token", async () => {
    const f = jsonFetch({
      "https://api.github.com/repos/cbevss/BEV-assistant-app/actions/runs": {
        workflow_runs: [{ name: "Build BEV", head_branch: "main", status: "completed", conclusion: "success", created_at: "2026-12-02T02:00:00Z", display_title: "1.62.1" }],
      },
      "https://api.github.com/repos/cbevss/BEV-assistant-app/pulls/105": { title: "Fix", state: "closed", merged: true, mergeable_state: "clean", head: { sha: "abc" } },
      "https://api.github.com/repos/cbevss/BEV-assistant-app/commits/abc/check-runs": { check_runs: [{ name: "build", status: "completed", conclusion: "failure" }] },
      "https://api.github.com/repos/x/y/releases": 401,
    });
    const t = new ExtraTools(testEnv(), { github_token: "ghp_t" }, f.fn, () => now);
    expect(await t.run("github_builds", { repo: "cbevss/BEV-assistant-app" })).toBe('Build BEV on main ("1.62.1"): success, 1h ago');
    expect(await t.run("github_pr_status", { repo: "cbevss/BEV-assistant-app", number: 105 })).toMatch(/merged, clean\. Checks: 1, 1 failing \(build\)/);
    expect((f.calls[0].init?.headers as Record<string, string>).authorization).toBe("Bearer ghp_t");
    await expect(t.run("github_releases", { repo: "x/y" })).rejects.toThrow(/rejected the token/);
    await expect(t.run("github_issues", { repo: "../etc" })).rejects.toThrow(/owner\/name/);
  });

  it("reports the bot and the weather", async () => {
    const f = jsonFetch({
      "https://bot.example/api/owner/overview": { version: "3.2", online: true, uptime_s: 90000, server_count: 35, member_count: 3680, recent_errors: [{ kind: "TypeError", message: "x is undefined" }] },
      "https://geocoding-api.open-meteo.com": { results: [{ name: "Scunthorpe", country: "United Kingdom", latitude: 53.5, longitude: -0.6 }] },
      "https://api.open-meteo.com": { current: { temperature_2m: 4.2, apparent_temperature: 1, weather_code: 61, wind_speed_10m: 12 }, daily: { time: ["2026-12-02"], weather_code: [3], temperature_2m_max: [6], temperature_2m_min: [1], precipitation_probability_max: [40] } },
    });
    const t = new ExtraTools(testEnv(), { bot_url: "https://bot.example", bot_token: "tok", home_town: "Scunthorpe" }, f.fn, () => now);
    expect(await t.run("bev_bot_overview", {})).toMatch(/^BEV 3\.2: online, up 1d\. 35 servers, 3,680 members\.\nLatest errors: TypeError: x is undefined$/);
    const w = await t.run("get_weather", {});
    expect(w).toMatch(/Scunthorpe, United Kingdom\nNow: 4°C \(feels 1°C\), rain, wind 12 mph\.\n2026-12-02: overcast, 1-6°C, rain 40%/);
  });
});

describe("phone chat", () => {
  it("needs the phone key, which isn't the admin key", async () => {
    const env = testEnv();
    const key = await phoneChatKey(env.ADMIN_KEY);
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    const call = (auth: string) => worker.fetch(new Request("https://c.example/api/phone-chat", { method: "POST", headers: { authorization: auth }, body: JSON.stringify({ text: "thanks" }) }), env, ctx);
    expect((await call(ADMIN)).status).toBe(401);
    const r = await call(`Bearer ${key}`);
    expect(r.status).toBe(200);
    expect(((await r.json()) as { reply: string }).reply).toBeTruthy();
    // ...and the phone key can't use the desktop API.
    expect((await worker.fetch(new Request("https://c.example/api/tasks", { headers: { authorization: `Bearer ${key}` } }), env, ctx)).status).toBe(401);
    const k = await worker.fetch(new Request("https://c.example/api/phone-key", { headers: { authorization: ADMIN } }), env, ctx);
    expect(((await k.json()) as { key: string }).key).toBe(key);
  });

  it("answers with the tools and passes PC jobs on", async () => {
    const env = testEnv();
    const store = new Store(env.DB);
    await saveIntegrations(env, store, { github_token: "ghp_t" });
    const f = jsonFetch({ "https://api.github.com/notifications": [{ reason: "review_requested", repository: { full_name: "cbevss/x" }, subject: { title: "Add thing", type: "PullRequest" } }] });
    const ai = scriptedChat([
      (req) => {
        expect(req.system).toMatch(/PC is OFF/);
        expect(req.system).not.toMatch(/Telegram\. Think/);
        expect(req.tools.map((t) => t.name)).toEqual(expect.arrayContaining(["pass_to_pc", "github_notifications", "add_task"]));
        expect(req.tools.map((t) => t.name)).not.toContain("call_me");
        expect(req.messages[0]).toEqual({ role: "user", content: "earlier" });
        return {
          toolCalls: [
            { id: "1", name: "github_notifications", args: {} },
            { id: "2", name: "pass_to_pc", args: { request: "open Spotify" } },
          ],
        };
      },
      (req) => {
        const tool = req.messages.filter((m) => m.role === "tool").map((m) => m.content);
        expect(tool[0]).toMatch(/cbevss\/x: PullRequest "Add thing"/);
        expect(tool[1]).toMatch(/Queued/);
        return { text: "One review waiting, sir. Spotify will open when the PC's back on." };
      },
    ]);
    const r = await new Brain(env, store, { chat: ai.chat, fetcher: f.fn }).phoneReply("anything on github? and open spotify", [{ role: "user", content: "earlier" }, { role: "assistant", content: "ok" }]);
    expect(r).toEqual({ reply: "One review waiting, sir. Spotify will open when the PC's back on.", for_pc: ["open Spotify"] });
    // The phone chat doesn't go into the Telegram thread.
    expect(await store.recentMessages()).toEqual([]);
  });

  it("cleans the history it's given", () => {
    expect(cleanHistory([{ role: "system", content: "x" }, { role: "user", content: "  " }, { role: "assistant", content: "a".repeat(3000) }, "junk"])).toEqual([{ role: "assistant", content: "a".repeat(2000) }]);
    expect(cleanHistory(Array.from({ length: 20 }, (_, i) => ({ role: "user", content: String(i) }))).length).toBe(12);
  });
});
