/**
 * "PC is off" mode. The desktop app links the account to the user's own BEV
 * Cloud (PUT /phone/cloud-link with its address and the phone-chat key, which
 * is only good for BEV Cloud's /api/phone-chat). While the PC is off, the phone
 * page sends a request here (POST /phone/cloud) and this passes it on.
 *
 * Unlike the rest of phone control this isn't end-to-end encrypted: BEV Cloud
 * has to read the request to answer it. The phone page says so.
 */
export const CLOUD_LIMITS = { perMinute: 15, textChars: 4000, historyItems: 12, historyChars: 2000, replyBytes: 64 * 1024, timeoutMs: 55_000 };

/** BEV Cloud runs on workers.dev; only an origin there is accepted (stops this being used to reach anything else). */
export function cloudOrigin(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 200) return null;
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.port || u.username || u.password || (u.pathname !== "/" && u.pathname !== "")) return null;
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)*\.workers\.dev$/.test(u.hostname)) return null;
  return u.origin;
}

async function sealKey(secret: string): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: new TextEncoder().encode("bev-cloud-link-v1") }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

type Json = (data: unknown, status?: number) => Response;
interface Ctx {
  db: D1Database;
  secret: string;
  userId: string;
  json: Json;
  fetcher: typeof fetch;
}

export async function hasCloud(db: D1Database, userId: string): Promise<boolean> {
  return !!(await db.prepare("SELECT 1 AS x FROM cloud_links WHERE user_id = ?").bind(userId).first());
}

export async function cloudApi(req: Request, path: string, c: Ctx, read: <T>(req: Request, max?: number) => Promise<T | null>): Promise<Response | null> {
  const { db, json } = c;
  if (path === "/phone/cloud-link") {
    if (req.method === "GET") {
      const r = await db.prepare("SELECT url, updated_at FROM cloud_links WHERE user_id = ?").bind(c.userId).first<{ url: string; updated_at: number }>();
      return json({ linked: !!r, url: r?.url ?? null, updated_at: r?.updated_at ?? null });
    }
    if (req.method === "DELETE") {
      await db.prepare("DELETE FROM cloud_links WHERE user_id = ?").bind(c.userId).run();
      return json({ ok: true });
    }
    if (req.method === "PUT") {
      const b = await read<{ url?: string; key?: string }>(req, 4096);
      const origin = cloudOrigin(b?.url);
      if (!origin) return json({ error: "BEV Cloud's address must be its https://….workers.dev address" }, 400);
      if (typeof b?.key !== "string" || !/^[0-9a-f]{64}$/.test(b.key)) return json({ error: "bad key" }, 400);
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: new TextEncoder().encode(c.userId) }, await sealKey(c.secret), new TextEncoder().encode(b.key)));
      const now = Date.now();
      await db
        .prepare("INSERT INTO cloud_links (user_id, url, key_iv, key_ct, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET url = excluded.url, key_iv = excluded.key_iv, key_ct = excluded.key_ct, updated_at = excluded.updated_at")
        .bind(c.userId, origin, b64(iv), b64(ct), now)
        .run();
      return json({ ok: true });
    }
    return null;
  }
  if (path === "/phone/cloud" && req.method === "POST") {
    const link = await db.prepare("SELECT url, key_iv, key_ct FROM cloud_links WHERE user_id = ?").bind(c.userId).first<{ url: string; key_iv: string; key_ct: string }>();
    if (!link) return json({ error: "BEV Cloud isn't linked. Turn on “Answer from the cloud” in BEV on your PC." }, 409);
    const b = await read<{ text?: unknown; history?: unknown }>(req, 64 * 1024);
    const text = typeof b?.text === "string" ? b.text.trim() : "";
    if (!text || text.length > CLOUD_LIMITS.textChars) return json({ error: "message is empty or too long" }, 400);
    const history = (Array.isArray(b?.history) ? b.history : [])
      .filter((m: { role?: unknown; content?: unknown }) => (m?.role === "user" || m?.role === "assistant") && typeof m.content === "string")
      .slice(-CLOUD_LIMITS.historyItems)
      .map((m: { role: string; content: string }) => ({ role: m.role, content: m.content.slice(0, CLOUD_LIMITS.historyChars) }));
    const minute = Math.floor(Date.now() / 60_000);
    const rate = await db.prepare("SELECT minute, n FROM cloud_rate WHERE user_id = ?").bind(c.userId).first<{ minute: number; n: number }>();
    const n = rate && rate.minute === minute ? rate.n + 1 : 1;
    if (n > CLOUD_LIMITS.perMinute) return json({ error: "slow down a little; try again in a minute" }, 429);
    await db.prepare("INSERT INTO cloud_rate (user_id, minute, n) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET minute = excluded.minute, n = excluded.n").bind(c.userId, minute, n).run();
    let key: string;
    try {
      key = new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(link.key_iv), additionalData: new TextEncoder().encode(c.userId) }, await sealKey(c.secret), unb64(link.key_ct)));
    } catch {
      return json({ error: "BEV Cloud's link needs refreshing: open BEV on your PC once." }, 409);
    }
    let r: Response;
    try {
      r = await c.fetcher(`${link.url}/api/phone-chat`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
        body: JSON.stringify({ text, history }),
        signal: AbortSignal.timeout(CLOUD_LIMITS.timeoutMs),
        redirect: "manual",
      });
    } catch {
      return json({ error: "BEV Cloud didn't answer in time. Try again." }, 504);
    }
    if (r.status === 401) return json({ error: "BEV Cloud didn't accept the link. Open BEV on your PC once to refresh it." }, 502);
    const raw = await r.text();
    if (raw.length > CLOUD_LIMITS.replyBytes) return json({ error: "BEV Cloud's answer was too long" }, 502);
    let out: { reply?: unknown; for_pc?: unknown; error?: unknown };
    try {
      out = JSON.parse(raw);
    } catch {
      return json({ error: `BEV Cloud answered ${r.status}` }, 502);
    }
    if (!r.ok || typeof out.reply !== "string") return json({ error: typeof out.error === "string" ? out.error.slice(0, 300) : `BEV Cloud answered ${r.status}` }, r.status === 429 ? 429 : 502);
    const forPc = Array.isArray(out.for_pc) ? out.for_pc.filter((x): x is string => typeof x === "string" && !!x.trim()).slice(0, 3).map((x) => x.slice(0, 2000)) : [];
    return json({ reply: out.reply.slice(0, 8000), for_pc: forPc });
  }
  return null;
}
