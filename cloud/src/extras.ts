/**
 * Extra things BEV Cloud can do, so it's useful while the PC is off: GitHub,
 * the BEV Discord bot's status, weather and web search. Used by the Telegram
 * chat and by the phone page (when the PC is off).
 *
 * The desktop app sends the keys these need (POST /api/integrations). They're
 * stored encrypted with a key derived from ADMIN_KEY, and never sent back.
 */
import type { Env } from "./env";
import type { Store } from "./db";
import type { ToolSpec } from "./ai";

export interface Integrations {
  github_token?: string;
  bot_url?: string;
  bot_token?: string;
  home_town?: string;
  brave_key?: string;
}

const KV = "integrations";
const enc = new TextEncoder();
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function sealKey(env: Env): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", enc.encode(env.ADMIN_KEY), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: enc.encode("bev-cloud-integrations-v1") }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

/** Keeps only known, sane fields. Pure; tested. */
export function cleanIntegrations(raw: unknown): Integrations {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const s = (v: unknown, max: number) => (typeof v === "string" && v.trim() && v.length <= max ? v.trim() : undefined);
  const out: Integrations = {};
  const gh = s(r.github_token, 300);
  if (gh && /^[A-Za-z0-9_]+$/.test(gh)) out.github_token = gh;
  const url = s(r.bot_url, 200);
  if (url && /^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(url.replace(/\/+$/, ""))) out.bot_url = url.replace(/\/+$/, "");
  const bt = s(r.bot_token, 300);
  if (bt && /^[\x21-\x7e]+$/.test(bt)) out.bot_token = bt;
  const town = s(r.home_town, 60);
  if (town) out.home_town = town.replace(/[^\p{L}\p{N} ,.'-]/gu, "");
  const brave = s(r.brave_key, 200);
  if (brave && /^[\x21-\x7e]+$/.test(brave)) out.brave_key = brave;
  return out;
}

export async function saveIntegrations(env: Env, store: Store, raw: unknown): Promise<Integrations> {
  const clean = cleanIntegrations(raw);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await sealKey(env), enc.encode(JSON.stringify(clean))));
  await store.set(KV, JSON.stringify({ iv: b64(iv), ct: b64(ct) }));
  return clean;
}

export async function loadIntegrations(env: Env, store: Store): Promise<Integrations> {
  const raw = await store.get(KV);
  if (!raw) return {};
  try {
    const { iv, ct } = JSON.parse(raw) as { iv: string; ct: string };
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv) }, await sealKey(env), unb64(ct));
    return cleanIntegrations(JSON.parse(new TextDecoder().decode(pt)));
  } catch {
    return {};
  }
}

/** What's set up, without any keys. */
export const integrationsSummary = (i: Integrations) => ({
  github: !!i.github_token,
  bot: !!(i.bot_url && i.bot_token),
  weather: true,
  home_town: i.home_town ?? null,
  search: !!i.brave_key,
});

const obj = (properties: Record<string, unknown> = {}, required: string[] = []): ToolSpec["parameters"] => ({ type: "object", properties, required });
const REPO = { type: "string", description: "owner/name, e.g. cbevss/BEV-assistant-app" };

/** The tools that exist given what's set up. */
export function extraTools(env: Env, i: Integrations): ToolSpec[] {
  const t: ToolSpec[] = [];
  if (i.github_token) {
    t.push(
      { name: "github_notifications", description: "Unread GitHub notifications (reviews, mentions, CI, issues).", parameters: obj() },
      { name: "github_my_repos", description: "The user's GitHub repositories, most recently pushed first.", parameters: obj() },
      {
        name: "github_issues",
        description: "Open (or closed) issues and pull requests in a repository, newest activity first.",
        parameters: obj({ repo: REPO, state: { type: "string", enum: ["open", "closed", "all"] } }, ["repo"]),
      },
      {
        name: "github_pr_status",
        description: "One pull request: state, mergeability and its checks.",
        parameters: obj({ repo: REPO, number: { type: "integer" } }, ["repo", "number"]),
      },
      {
        name: "github_builds",
        description: "Latest GitHub Actions runs in a repository (builds, deploys, releases) with their results.",
        parameters: obj({ repo: REPO, branch: { type: "string" } }, ["repo"]),
      },
      { name: "github_releases", description: "Latest releases of a repository.", parameters: obj({ repo: REPO }, ["repo"]) },
    );
  }
  if (i.bot_url && i.bot_token) {
    t.push({
      name: "bev_bot_overview",
      description: "The user's own Discord bot, BEV ('my bot', 'the bev bot'): online or not, version, uptime, servers, members, latest errors.",
      parameters: obj(),
    });
  }
  t.push({
    name: "get_weather",
    description: `Weather now and for the next few days (up to 7) for a place${i.home_town ? `, or their home town (${i.home_town}) if none is named` : ""}.`,
    parameters: obj({ place: { type: "string" }, days: { type: "integer" } }),
  });
  if (i.brave_key || (env.AI_PROVIDER ?? "anthropic") === "anthropic") {
    t.push({ name: "web_search", description: "Search the web for current information (news, prices, facts, opening times). Then read_webpage for detail.", parameters: obj({ query: { type: "string" } }, ["query"]) });
  }
  return t;
}

export const EXTRA_NAMES = new Set([
  "github_notifications",
  "github_my_repos",
  "github_issues",
  "github_pr_status",
  "github_builds",
  "github_releases",
  "bev_bot_overview",
  "get_weather",
  "web_search",
]);

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const ago = (iso: string, now: number) => {
  const m = Math.round((now - Date.parse(iso)) / 60_000);
  return m < 60 ? `${Math.max(1, m)}m ago` : m < 2880 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`;
};

function repoArg(v: unknown): string {
  const r = String(v ?? "").trim();
  if (!/^[\w.-]+\/[\w.-]+$/.test(r) || r.split("/").some((p) => /^\.+$/.test(p))) throw new Error('repo must look like "owner/name"');
  return r;
}

export class ExtraTools {
  constructor(
    private env: Env,
    private i: Integrations,
    private fetcher: typeof fetch = fetch,
    private now: () => number = Date.now,
  ) {}

  private async gh<T>(path: string): Promise<T> {
    if (!this.i.github_token) throw new Error("GitHub isn't set up in BEV on the PC (Integrations → GitHub).");
    const r = await this.fetcher(`https://api.github.com${path}`, {
      headers: { authorization: `Bearer ${this.i.github_token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "BEV-Cloud" },
    });
    if (r.status === 404) throw new Error("GitHub couldn't find that (check the repo name).");
    if (r.status === 401) throw new Error("GitHub rejected the token. Update it in BEV on the PC.");
    if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
    return (await r.json()) as T;
  }

  async run(name: string, a: Record<string, unknown>): Promise<string> {
    const now = this.now();
    switch (name) {
      case "github_notifications": {
        const n = await this.gh<Array<{ reason: string; repository: { full_name: string }; subject: { title: string; type: string } }>>("/notifications?per_page=20");
        return n.length ? n.map((x) => `${x.repository.full_name}: ${x.subject.type} "${clip(x.subject.title, 100)}" (${x.reason})`).join("\n") : "No unread notifications.";
      }
      case "github_my_repos": {
        const r = await this.gh<Array<{ full_name: string; private: boolean; pushed_at: string; open_issues_count: number }>>("/user/repos?sort=pushed&per_page=15");
        return r.map((x) => `${x.full_name}${x.private ? " (private)" : ""}: pushed ${ago(x.pushed_at, now)}, ${x.open_issues_count} open issues/PRs`).join("\n") || "No repositories.";
      }
      case "github_issues": {
        const state = ["open", "closed", "all"].includes(String(a.state)) ? String(a.state) : "open";
        const items = await this.gh<Array<{ number: number; title: string; pull_request?: unknown; user?: { login: string }; updated_at: string }>>(`/repos/${repoArg(a.repo)}/issues?state=${state}&sort=updated&per_page=15`);
        return items.length ? items.map((i) => `#${i.number} ${i.pull_request ? "PR" : "issue"} "${clip(i.title, 100)}" by ${i.user?.login ?? "?"}, updated ${ago(i.updated_at, now)}`).join("\n") : "Nothing found.";
      }
      case "github_pr_status": {
        const repo = repoArg(a.repo);
        const pr = await this.gh<{ title: string; state: string; merged: boolean; mergeable_state?: string; draft?: boolean; head: { sha: string } }>(`/repos/${repo}/pulls/${Number(a.number)}`);
        const c = await this.gh<{ check_runs: Array<{ name: string; status: string; conclusion: string | null }> }>(`/repos/${repo}/commits/${pr.head.sha}/check-runs?per_page=30`).catch(() => ({ check_runs: [] }));
        const failing = c.check_runs.filter((x) => x.conclusion && !["success", "skipped", "neutral"].includes(x.conclusion));
        const running = c.check_runs.filter((x) => x.status !== "completed");
        return `"${pr.title}": ${pr.merged ? "merged" : pr.state}${pr.draft ? " (draft)" : ""}, ${pr.mergeable_state ?? "mergeability unknown"}. Checks: ${c.check_runs.length}, ${failing.length} failing${failing.length ? ` (${failing.map((f) => f.name).join(", ")})` : ""}, ${running.length} running.`;
      }
      case "github_builds": {
        const branch = typeof a.branch === "string" && /^[\w./-]{1,100}$/.test(a.branch) ? `&branch=${encodeURIComponent(a.branch)}` : "";
        const r = await this.gh<{ workflow_runs: Array<{ name: string; head_branch: string; status: string; conclusion: string | null; created_at: string; display_title: string }> }>(`/repos/${repoArg(a.repo)}/actions/runs?per_page=10${branch}`);
        return r.workflow_runs.map((w) => `${w.name} on ${w.head_branch} ("${clip(w.display_title, 60)}"): ${w.status === "completed" ? w.conclusion : w.status}, ${ago(w.created_at, now)}`).join("\n") || "No runs.";
      }
      case "github_releases": {
        const r = await this.gh<Array<{ tag_name: string; name: string | null; published_at: string; draft: boolean; assets: unknown[] }>>(`/repos/${repoArg(a.repo)}/releases?per_page=5`);
        return r.map((x) => `${x.tag_name}${x.name && x.name !== x.tag_name ? ` "${clip(x.name, 60)}"` : ""}: ${x.draft ? "draft" : `published ${ago(x.published_at, now)}`}, ${x.assets.length} files`).join("\n") || "No releases.";
      }
      case "bev_bot_overview": {
        if (!this.i.bot_url || !this.i.bot_token) throw new Error("The BEV bot isn't linked in BEV on the PC.");
        const r = await this.fetcher(`${this.i.bot_url}/api/owner/overview`, { headers: { authorization: `Bearer ${this.i.bot_token}`, "user-agent": "BEV-Cloud" } });
        if (!r.ok) return r.status >= 500 ? `The bot's website answered ${r.status}: it may be down or restarting.` : `The bot refused the request (${r.status}).`;
        const o = (await r.json()) as { version?: string; online?: boolean; uptime_s?: number; latency_ms?: number; server_count?: number; member_count?: number; global_off?: string[]; recent_errors?: Array<{ kind: string; message: string }> };
        const up = (o.uptime_s ?? 0) >= 86400 ? `${Math.floor((o.uptime_s ?? 0) / 86400)}d` : `${Math.floor((o.uptime_s ?? 0) / 3600)}h`;
        const lines = [`BEV ${o.version ?? "?"}: ${o.online ? "online" : "OFFLINE"}, up ${up}${o.latency_ms ? `, ${o.latency_ms} ms` : ""}. ${o.server_count ?? 0} servers, ${(o.member_count ?? 0).toLocaleString("en-GB")} members.`];
        if (o.global_off?.length) lines.push(`Switched off everywhere: ${o.global_off.join(", ")}`);
        if (o.recent_errors?.length) lines.push(`Latest errors: ${o.recent_errors.slice(0, 5).map((e) => `${e.kind}: ${clip(e.message, 100)}`).join(" | ")}`);
        return lines.join("\n");
      }
      case "get_weather":
        return this.weather(String(a.place ?? "").trim() || this.i.home_town || "", Math.min(7, Math.max(1, Number(a.days) || 3)));
      case "web_search":
        return this.search(String(a.query ?? "").trim().slice(0, 300));
    }
    throw new Error(`unknown tool ${name}`);
  }

  private async weather(place: string, days: number): Promise<string> {
    if (!place) return "Which town? (Tell BEV your home town on the PC and I'll use it.)";
    const g = (await (await this.fetcher(`https://geocoding-api.open-meteo.com/v1/search?count=1&language=en&name=${encodeURIComponent(place)}`)).json()) as { results?: Array<{ name: string; country?: string; latitude: number; longitude: number; timezone?: string }> };
    const p = g.results?.[0];
    if (!p) return `I couldn't find ${place}.`;
    const q = new URLSearchParams({
      latitude: String(p.latitude),
      longitude: String(p.longitude),
      current: "temperature_2m,apparent_temperature,weather_code,wind_speed_10m,precipitation",
      daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max",
      timezone: p.timezone ?? "auto",
      forecast_days: String(days),
      wind_speed_unit: "mph",
    });
    const w = (await (await this.fetcher(`https://api.open-meteo.com/v1/forecast?${q}`)).json()) as {
      current?: { temperature_2m: number; apparent_temperature: number; weather_code: number; wind_speed_10m: number };
      daily?: { time: string[]; weather_code: number[]; temperature_2m_max: number[]; temperature_2m_min: number[]; precipitation_probability_max: number[] };
    };
    const lines = [`${p.name}${p.country ? `, ${p.country}` : ""}`];
    if (w.current) lines.push(`Now: ${Math.round(w.current.temperature_2m)}°C (feels ${Math.round(w.current.apparent_temperature)}°C), ${sky(w.current.weather_code)}, wind ${Math.round(w.current.wind_speed_10m)} mph.`);
    const d = w.daily;
    if (d) d.time.forEach((day, k) => lines.push(`${day}: ${sky(d.weather_code[k])}, ${Math.round(d.temperature_2m_min[k])}-${Math.round(d.temperature_2m_max[k])}°C, rain ${d.precipitation_probability_max[k] ?? 0}%`));
    return lines.join("\n");
  }

  private async search(query: string): Promise<string> {
    if (!query) throw new Error("query is required");
    if (this.i.brave_key) {
      const r = await this.fetcher(`https://api.search.brave.com/res/v1/web/search?count=6&q=${encodeURIComponent(query)}`, { headers: { accept: "application/json", "x-subscription-token": this.i.brave_key } });
      if (!r.ok) throw new Error(`Search answered ${r.status}`);
      const j = (await r.json()) as { web?: { results?: Array<{ title: string; url: string; description?: string; age?: string }> } };
      const res = j.web?.results ?? [];
      return res.length ? res.map((x) => `${x.title} (${x.url})${x.age ? ` [${x.age}]` : ""}: ${clip((x.description ?? "").replace(/<[^>]+>/g, ""), 220)}`).join("\n") : "No results.";
    }
    // Claude's own web search (no extra key).
    const r = await this.fetcher("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": this.env.AI_API_KEY, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({
        model: this.env.AI_MODEL || "claude-sonnet-5-5",
        max_tokens: 700,
        tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 3 }],
        messages: [{ role: "user", content: `Search the web and answer briefly with the key facts and their source sites: ${query}` }],
      }),
    });
    if (!r.ok) throw new Error(`Search answered ${r.status}`);
    const j = (await r.json()) as { content: Array<{ type: string; text?: string; content?: unknown }> };
    const urls: string[] = [];
    let text = "";
    for (const b of j.content) {
      if (b.type === "text" && b.text) text += b.text;
      if (b.type === "web_search_tool_result" && Array.isArray(b.content)) for (const x of b.content as Array<{ url?: string }>) if (x.url && urls.length < 5) urls.push(x.url);
    }
    return `${text.trim() || "No answer."}${urls.length ? `\nSources: ${urls.join(" ")}` : ""}`;
  }
}

function sky(code: number): string {
  if (code === 0) return "clear";
  if (code <= 2) return "partly cloudy";
  if (code === 3) return "overcast";
  if (code <= 48) return "fog";
  if (code <= 57) return "drizzle";
  if (code <= 67) return "rain";
  if (code <= 77) return "snow";
  if (code <= 82) return "showers";
  if (code <= 86) return "snow showers";
  return "thunderstorms";
}

/** The phone page's key for /api/phone-chat: derived from ADMIN_KEY, so it can't do anything else. */
export async function phoneChatKey(adminKey: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", enc.encode(adminKey), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode("bev-phone-chat-v1")));
  return [...sig].map((b) => b.toString(16).padStart(2, "0")).join("");
}
