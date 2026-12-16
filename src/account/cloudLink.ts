/**
 * PC-off mode. When phone control and "Answer from the cloud" are on and BEV
 * Cloud is connected, this:
 * - links the BEV account to BEV Cloud, so the phone page can reach it while
 *   the PC is off (with a key that's only good for answering the phone);
 * - gives BEV Cloud the keys it needs to check GitHub, the BEV bot, the weather
 *   and the web on its own.
 * Turning it off unlinks. Runs at start-up, when the settings change and every
 * few hours (so a new GitHub token reaches the cloud).
 */
import { create } from "zustand";
import { useSettings } from "@/state/settings";
import { native } from "@/lib/native";
import { bevCloud, CLOUD_KEY_SECRET } from "@/lib/bevCloud";
import { GH_TOKEN } from "@/integrations/github";
import { BEVBOT_TOKEN, botUrl } from "@/integrations/bevbot";
import { BRAVE_KEY } from "@/research/search";
import { useAccount, accountSecrets } from "./account";
import { api } from "./client";

export interface CloudLinkState {
  state: "off" | "linked" | "needs-cloud" | "error";
  error: string | null;
  at: number | null;
}
export const useCloudLink = create<CloudLinkState>(() => ({ state: "off", error: null, at: null }));

const REFRESH_MS = 6 * 3600_000;

/** Pure: what should happen, from the settings. Tested. */
export function cloudLinkWanted(s: { phoneControl: boolean; phoneCloud?: boolean; bevCloudUrl: string }, hasCloudKey: boolean): "link" | "unlink" | "needs-cloud" {
  if (!s.phoneControl || s.phoneCloud === false) return "unlink";
  if (!s.bevCloudUrl || !hasCloudKey) return "needs-cloud";
  return "link";
}

/** Pure: the keys BEV Cloud gets, leaving out anything not set. Tested. */
export function integrationsFor(v: { github?: string | null; botUrl?: string; botToken?: string | null; homeTown?: string; brave?: string | null }): Record<string, string> {
  const out: Record<string, string> = {};
  if (v.github) out.github_token = v.github;
  if (v.botUrl && v.botToken) {
    out.bot_url = v.botUrl;
    out.bot_token = v.botToken;
  }
  if (v.homeTown?.trim()) out.home_town = v.homeTown.trim();
  if (v.brave) out.brave_key = v.brave;
  return out;
}

let running: Promise<void> | null = null;
let linked = false;

export async function syncCloudLink(): Promise<void> {
  if (running) return running;
  running = (async () => {
    const s = useSettings.getState().settings;
    const secrets = await accountSecrets();
    if (!secrets) return;
    const hasKey = !!(await native.getSecret(CLOUD_KEY_SECRET).catch(() => null));
    const want = cloudLinkWanted(s, hasKey);
    try {
      if (want !== "link") {
        if (linked || useCloudLink.getState().state === "linked") await api.cloudUnlink(secrets.token).catch(() => {});
        linked = false;
        useCloudLink.setState({ state: want === "needs-cloud" ? "needs-cloud" : "off", error: null, at: Date.now() });
        return;
      }
      const get = (n: string) => native.getSecret(n).catch(() => null);
      await bevCloud.pushIntegrations(
        integrationsFor({ github: await get(GH_TOKEN), botUrl: botUrl(), botToken: await get(BEVBOT_TOKEN), homeTown: s.homePlace, brave: await get(BRAVE_KEY) }),
      );
      await api.cloudLink(secrets.token, s.bevCloudUrl, await bevCloud.phoneKey());
      linked = true;
      useCloudLink.setState({ state: "linked", error: null, at: Date.now() });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      useCloudLink.setState({ state: "error", error: /404|not found/i.test(msg) ? "BEV Cloud needs updating: it updates itself when a new BEV is released." : msg, at: Date.now() });
    }
  })().finally(() => {
    running = null;
  });
  return running;
}

/** Keeps the link in step with the settings. */
export function startCloudLink() {
  let last = "";
  const check = () => {
    const s = useSettings.getState().settings;
    const k = [s.phoneControl, s.phoneCloud, s.bevCloudUrl, s.homePlace, s.integrations.bevbot?.url ?? "", useAccount.getState().status].join("|");
    if (k === last) return;
    last = k;
    void syncCloudLink();
  };
  useSettings.subscribe(check);
  useAccount.subscribe(check);
  setInterval(() => void syncCloudLink(), REFRESH_MS);
  check();
}
