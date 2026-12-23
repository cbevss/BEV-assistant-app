import { describe, it, expect, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { sourceFor, sameShape, LIVE_FPS } from "./liveVideo";

describe("live video", () => {
  it("streams one screen with the fast capture, every screen with BEV's own frames", () => {
    expect(sourceFor("current")).toBe("screen");
    expect(sourceFor("primary")).toBe("screen");
    expect(sourceFor("all")).toBe("frames");
    // A chosen monitor: fast capture only for the main one, which it always shows.
    expect(sourceFor("display:0", "display:0")).toBe("screen");
    expect(sourceFor("display:1", "display:0")).toBe("frames");
    expect(sourceFor("display:1")).toBe("frames");
  });
  it("notices when the fast capture shows the wrong screen", () => {
    expect(sameShape(2560, 1440, 1920, 1080)).toBe(true);
    expect(sameShape(1080, 1920, 1920, 1080)).toBe(false);
    expect(sameShape(3440, 1440, 1920, 1080)).toBe(false);
    expect(LIVE_FPS).toBe(60);
  });
});

import { latestHelloOnly } from "./liveVideo";
describe("live video set-up", () => {
  it("answers only the newest hello in a batch, with its own messages", () => {
    const out = latestHelloOnly([
      { type: "hello", sid: "a" },
      { type: "answer", sid: "a" },
      { type: "hello", sid: "b" },
      { type: "ice", sid: "b" },
    ]);
    expect(out).toEqual([{ type: "hello", sid: "b" }, { type: "ice", sid: "b" }]);
  });
  it("passes messages through when there's no hello", () => {
    const sig = [{ type: "answer", sid: "a" }, { type: "ice", sid: "a" }];
    expect(latestHelloOnly(sig)).toEqual(sig);
  });
});
