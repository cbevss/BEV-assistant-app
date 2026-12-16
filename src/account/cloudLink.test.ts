import { describe, expect, it, vi } from "vitest";
vi.mock("@/account/account", () => ({ useAccount: { getState: () => ({ status: "off" }), subscribe: () => () => {} }, accountSecrets: async () => null }));
vi.mock("@/integrations/bevbot", () => ({ BEVBOT_TOKEN: "bevbot_owner_token", botUrl: () => "https://bevbotdiscord.com" }));
vi.mock("@/research/search", () => ({ BRAVE_KEY: "brave_search_key" }));
import { cloudLinkWanted, integrationsFor } from "./cloudLink";
import { acceptFromPhone } from "./phoneCrypto";

describe("PC-off mode", () => {
  it("links only when phone control, the cloud option and BEV Cloud are all there", () => {
    const base = { phoneControl: true, phoneCloud: true, bevCloudUrl: "https://bev-cloud.x.workers.dev" };
    expect(cloudLinkWanted(base, true)).toBe("link");
    expect(cloudLinkWanted({ ...base, phoneCloud: undefined }, true)).toBe("link");
    expect(cloudLinkWanted({ ...base, phoneCloud: false }, true)).toBe("unlink");
    expect(cloudLinkWanted({ ...base, phoneControl: false }, true)).toBe("unlink");
    expect(cloudLinkWanted(base, false)).toBe("needs-cloud");
    expect(cloudLinkWanted({ ...base, bevCloudUrl: "" }, true)).toBe("needs-cloud");
  });

  it("sends BEV Cloud only the keys that are set", () => {
    expect(integrationsFor({ github: "ghp_x", botUrl: "https://b", botToken: null, homeTown: "  Scunthorpe ", brave: null })).toEqual({ github_token: "ghp_x", home_town: "Scunthorpe" });
    expect(integrationsFor({ botUrl: "https://b", botToken: "t" })).toEqual({ bot_url: "https://b", bot_token: "t" });
    expect(integrationsFor({})).toEqual({});
  });

  it("takes requests and cloud chats from while the PC was off, for up to a day", () => {
    const now = Date.now();
    const hours = (n: number) => now - n * 3600_000;
    expect(acceptFromPhone({ type: "ask", id: "abcdefgh1", t: hours(1), text: "x" }, now, new Set())).toBeNull();
    expect(acceptFromPhone({ type: "later", id: "abcdefgh1", t: hours(5), text: "open spotify" }, now, new Set())).toEqual({ type: "later", id: "abcdefgh1", t: hours(5), text: "open spotify" });
    expect(acceptFromPhone({ type: "later", id: "abcdefgh1", t: hours(25), text: "x" }, now, new Set())).toBeNull();
    expect(acceptFromPhone({ type: "later", id: "abcdefgh1", t: hours(1), text: "x" }, now, new Set(["abcdefgh1"]))).toBeNull();
    const log = { type: "cloud_log", id: "abcdefgh2", t: hours(2), items: [{ id: "abcdefgh3", role: "user", text: "any PRs?", at: hours(2) }, { id: "abcdefgh3-r", role: "assistant", text: "Two.", at: hours(2) }] };
    expect(acceptFromPhone(log, now, new Set())).toEqual(log);
    expect(acceptFromPhone({ ...log, items: [{ id: "abcdefgh3", role: "system", text: "x", at: 1 }] }, now, new Set())).toBeNull();
    expect(acceptFromPhone({ ...log, items: [] }, now, new Set())).toBeNull();
  });
});
