import { describe, it, expect, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-store", () => ({ load: vi.fn() }));
vi.mock("@tauri-apps/plugin-notification", () => ({ isPermissionGranted: vi.fn(), requestPermission: vi.fn(), sendNotification: vi.fn() }));
vi.mock("@/voice/sounds", () => ({ playChime: vi.fn() }));
import { step, holds, needs, describeWatch, happened, paceOf, due, similarity, pageText, type Watch, type Sample } from "./watches";
import { parseJudgement } from "./screenjudge";

const w = (kind: Watch["kind"], extra: Partial<Watch> = {}): Watch => ({ id: kind, kind, created: 0, expires: 1e15, ...extra });
const run = (watch: Watch, samples: Sample[]) => {
  const bases = new Map<string, Sample>();
  const streaks = new Map<string, number>();
  return samples.map((s) => step([watch], s, bases, streaks).length > 0);
};

describe("watches", () => {
  it("an app closing", () => {
    expect(run(w("app_closes", { app: "Blender" }), [{ apps: ["blender.exe", "steam.exe"] }, { apps: ["blender.exe"] }, { apps: ["steam.exe"] }])).toEqual([false, false, true]);
    // Already closed when set: waits for it to open, then close.
    expect(run(w("app_closes", { app: "steam" }), [{ apps: [] }, { apps: [] }, { apps: ["Steam.exe"] }, { apps: [] }])).toEqual([false, false, false, true]);
  });

  it("downloads finishing, including ones that start after asking", () => {
    expect(run(w("download_done"), [{ downloadsInProgress: 2 }, { downloadsInProgress: 1 }, { downloadsInProgress: 0 }])).toEqual([false, false, true]);
    expect(run(w("download_done"), [{ downloadsInProgress: 0 }, { downloadsInProgress: 0 }, { downloadsInProgress: 1 }, { downloadsInProgress: 0 }])).toEqual([false, false, false, true]);
  });

  it("thresholds must hold, so blips don't count", () => {
    const cpu = w("cpu_below", { value: 20 });
    expect(run(cpu, [{ cpu: 95 }, { cpu: 10 }, { cpu: 80 }, { cpu: 10 }, { cpu: 9 }, { cpu: 8 }, { cpu: 7 }])).toEqual([false, false, false, false, false, false, true]);
    expect(run(w("gpu_temp_above", { value: 90 }), [{ gpuTemp: 91 }, { gpuTemp: 92 }])).toEqual([false, true]);
    expect(holds(w("gpu_temp_above"), { gpuTemp: null }, undefined)).toBeUndefined();
  });

  it("games ending only after one was running", () => {
    expect(run(w("game_ends"), [{ game: null }, { game: "Halo" }, { game: null }])).toEqual([false, false, true]);
    expect(run(w("game_starts"), [{ game: null }, { game: "Halo" }])).toEqual([false, true]);
  });

  it("only fetches what's needed, and reads naturally", () => {
    expect(needs([w("app_opens", { app: "x" }), w("gpu_temp_above")])).toMatchObject({ apps: true, gpu: true, stats: false, net: false, downloads: false });
    expect(describeWatch(w("gpu_temp_above", { value: 88 }))).toBe("when the GPU goes over 88°C");
    expect(happened(w("disk_free_below"), { minDiskFreeGb: { mount: "C:\\", free: 4.25 } })).toBe("C:\\ has 4.3 GB free.");
  });

  it("screen text going away, e.g. Claude's usage limit clearing", () => {
    const lim = w("screen_hides", { text: "Out of usage credits", app: "Claude" });
    const k = "app:claude";
    expect(run(lim, [{ ocr: { [k]: "Out of usage credits\nTry again" } }, { ocr: { [k]: "Outof usage credits" } }, { ocr: { [k]: "Looks good" } }, { ocr: { [k]: "Looks good" } }])).toEqual([false, false, false, true]);
    // A closed window can't say the text went.
    expect(run(lim, [{ ocr: { [k]: "Out of usage credits" } }, { ocr: { [k]: null } }, { ocr: { [k]: null } }])).toEqual([false, false, false]);
  });

  it("screen text appearing only counts once it's new", () => {
    const sh = w("screen_shows", { text: "Render complete" });
    expect(run(sh, [{ ocr: { "*": "rendering 40%" } }, { ocr: { "*": "RENDER COMPLETE" } }])).toEqual([false, true]);
    expect(run(sh, [{ ocr: { "*": "Render complete" } }, { ocr: { "*": "Render complete" } }, { ocr: { "*": "new job" } }, { ocr: { "*": "Render complete" } }])).toEqual([false, false, false, true]);
  });

  it("screen changes, window titles, idle and coming back", () => {
    expect(similarity("a line here\nanother line", "a line here\nanother line")).toBe(1);
    expect(run(w("screen_changes"), [{ ocr: { "*": "one two three\nfour five six" } }, { ocr: { "*": "one two three\nfour five six" } }, { ocr: { "*": "totally new\ncontent now" } }])).toEqual([false, false, true]);
    expect(run(w("window_title_has", { text: "(1)" }), [{ windows: ["Discord"] }, { windows: ["(1) Discord"] }])).toEqual([false, true]);
    expect(run(w("user_idle", { value: 5 }), [{ idleSecs: 10 }, { idleSecs: 400 }])).toEqual([false, true]);
    expect(run(w("user_back"), [{ idleSecs: 5 }, { idleSecs: 300 }, { idleSecs: 2 }])).toEqual([false, false, true]);
  });

  it("an app going quiet, files, clipboard, web pages", () => {
    const b = w("app_cpu_below", { app: "blender", value: 5 });
    const busy = { appCpu: { blender: 90 } };
    const calm = { appCpu: { blender: 1 } };
    expect(run(b, [busy, busy, calm, calm, calm, calm, calm, calm])).toEqual([false, false, false, false, false, false, false, true]);
    const f = w("file_appears", { path: "C:\\out", text: "mp4" });
    expect(run(f, [{ dirs: { "C:\\out": [{ name: "a.mp4", modified: 1, size: 1 }] } }, { dirs: { "C:\\out": [{ name: "a.mp4", modified: 1, size: 1 }, { name: "b.mp4.part", modified: 2, size: 1 }] } }, { dirs: { "C:\\out": [{ name: "a.mp4", modified: 1, size: 1 }, { name: "b.mp4", modified: 3, size: 9 }] } }])).toEqual([false, false, true]);
    expect(run(w("clipboard_has", { text: "http" }), [{ clipboard: "http://old" }, { clipboard: "http://old" }, { clipboard: "see https://new" }])).toEqual([false, false, true]);
    expect(pageText("<p>In <b>stock</b></p><script>x()</script>")).toBe("In stock");
    expect(run(w("web_has", { url: "u", text: "in stock" }), [{ web: { u: "Sold out" } }, { web: { u: "In stock now" } }])).toEqual([false, true]);
  });

  it("AI screen checks: pace, answers, and repeating", () => {
    const c = w("screen_check", { question: "done?", every: 10 });
    expect(paceOf(c)).toBe(600);
    expect(paceOf(w("screen_check", { every: 0.1 }))).toBe(60);
    expect(due([c], 1_000_000, new Map([[c.id, 1_000_000 - 300_000]]))).toEqual([]);
    expect(due([c], 1_000_000, new Map([[c.id, 1_000_000 - 600_000]]))).toEqual([c]);
    expect(parseJudgement('{"yes": true, "seen": "Claude is idle"}', "check")).toEqual({ yes: true, seen: "Claude is idle" });
    expect(parseJudgement("No, still working", "check")).toEqual({ yes: false, seen: "still working" });
    expect(parseJudgement("Claude is writing tests.", "report")).toEqual({ yes: true, seen: "Claude is writing tests." });
    expect(run(c, [{ judged: { [c.id]: { yes: false, seen: "" } } }, { judged: { [c.id]: { yes: true, seen: "done" } } }])).toEqual([false, true]);
    // Repeating: tells again only after it stopped being true.
    const r = w("cpu_above", { value: 50, repeat: true });
    const bases = new Map<string, Sample>();
    const streaks = new Map<string, number>();
    const off = new Set<string>();
    const go = (cpu: number) => {
      const f = step([r], { cpu }, bases, streaks, off);
      if (f.length) off.add(r.id);
      return f.length > 0;
    };
    expect([90, 90, 90, 90, 90, 10, 90, 90, 90].map(go)).toEqual([false, false, true, false, false, false, false, false, true]);
    expect(describeWatch(w("screen_report", { question: "what is Claude doing", app: "Claude", every: 10 }))).toBe("every 10 min: what is Claude doing in Claude");
    expect(happened(c, { judged: { [c.id]: { yes: true, seen: "Claude has finished." } } })).toBe("Claude has finished.");
    expect(needs([c, w("screen_hides", { text: "x", app: "Claude" })])).toMatchObject({ ocr: ["Claude"], judge: [c] });
  });
});
