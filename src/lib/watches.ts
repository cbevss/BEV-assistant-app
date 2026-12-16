/**
 * "Tell me when…" / "keep an eye on…": watches the user sets by asking BEV.
 * Checked while BEV is open, only fetching what the due watches need. Each
 * kind has its own pace: cheap ones every 5 s, reading the screen every 20 s,
 * web pages every 5 min, and asking the AI about a screenshot every 10 min
 * (all adjustable with `every`). Thresholds have to hold for a little while
 * before they count, so a blip doesn't set them off.
 *
 * A watch is one-off unless `repeat` is set (then it tells the user every
 * time the condition comes true again), or it's a screen_report (which
 * reports on a schedule until it expires). It can also run actions when it
 * fires (`then`), under the same rules as a routine step.
 */
import { load, type Store } from "@tauri-apps/plugin-store";
import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import { native } from "./native";
import { gpuApi, useGaming } from "./gaming";
import { filesApi, type FileEntry } from "./files";
import { alertUser } from "./alerts";
import { matchWindow } from "./windows";

export type WatchKind =
  | "app_closes"
  | "app_opens"
  | "app_focused"
  | "app_cpu_below"
  | "app_ram_above"
  | "download_done"
  | "game_ends"
  | "game_starts"
  | "cpu_below"
  | "cpu_above"
  | "gpu_below"
  | "gpu_temp_above"
  | "ram_above"
  | "disk_free_below"
  | "internet_back"
  | "internet_down"
  | "ping_above"
  | "screen_shows"
  | "screen_hides"
  | "screen_changes"
  | "screen_check"
  | "screen_report"
  | "window_title_has"
  | "window_closes"
  | "user_idle"
  | "user_back"
  | "clipboard_has"
  | "file_appears"
  | "file_changes"
  | "web_has"
  | "web_changes"
  | "device_problem";

export const WATCH_KINDS: Record<WatchKind, string> = {
  app_closes: "an app closes (app)",
  app_opens: "an app starts (app)",
  app_focused: "the user switches to an app (app)",
  app_cpu_below: "one app's CPU use drops below value % for a while, e.g. Blender/HandBrake/a compile finishing (app)",
  app_ram_above: "one app's memory goes over value MB (app)",
  download_done: "downloads in the Downloads folder finish",
  game_ends: "the current game is closed",
  game_starts: "a game starts",
  cpu_below: "CPU use drops below value % (e.g. a render or install finishing)",
  cpu_above: "CPU use goes over value %",
  gpu_below: "GPU use drops below value %",
  gpu_temp_above: "GPU temperature goes over value °C",
  ram_above: "memory use goes over value %",
  disk_free_below: "free space on any drive drops below value GB",
  internet_back: "the internet comes back",
  internet_down: "the internet drops",
  ping_above: "internet ping goes over value ms",
  screen_shows:
    "text appears on screen (text; optional app to read only that app's window). Read on this PC, free. e.g. \"Render complete\", \"Your turn\", \"Download finished\"",
  screen_hides:
    "text disappears from the screen (text; optional app). e.g. Claude's \"Out of usage credits\" going away = the limit has reset; \"Uploading\" vanishing = upload done",
  screen_changes: "what an app's window (or the screen) shows changes noticeably: a chat replying, a page updating, a queue moving (optional app)",
  screen_check:
    "BEV looks at a screenshot every `every` minutes (default 10) and judges a condition you can't express as exact text (question, e.g. \"is Claude finished working?\", \"has the usage limit cleared?\"; optional app). Uses the AI",
  screen_report:
    "every `every` minutes (default 10) BEV looks at the screen and reports what it sees, answering question (e.g. \"what is Claude doing?\"; optional app). Keeps reporting until it expires. Uses the AI",
  window_title_has: "any window's title contains text (text), e.g. a tab or video title, \"(1) new message\"",
  window_closes: "a window whose title contains text closes (text)",
  user_idle: "the user has been away from the keyboard and mouse for value minutes (default 10)",
  user_back: "the user comes back to the PC after being away",
  clipboard_has: "something containing text is copied (text)",
  file_appears: "a new file shows up in a folder (path = folder; optional text = part of its name), e.g. a render, export or screenshot",
  file_changes: "a file in a folder is saved/modified (path = folder; optional text = part of its name)",
  web_has: "a web page contains text (url, text), checked every `every` minutes (default 5): stock back in, a result posted",
  web_changes: "a web page's content changes (url), checked every `every` minutes (default 5)",
  device_problem: "a device on the PC develops a problem or disconnects badly (controller, USB, audio)",
};

export interface ThenStep {
  tool: string;
  args?: Record<string, unknown>;
}

export interface Watch {
  id: string;
  kind: WatchKind;
  app?: string;
  value?: number;
  /** Text to look for (screen, window titles, clipboard, file names, web pages). */
  text?: string;
  /** Folder for the file_ kinds. */
  path?: string;
  url?: string;
  /** For screen_check / screen_report: what to judge or report on. */
  question?: string;
  /** Minutes between checks, for the kinds that can be slow or cost something. */
  every?: number;
  /** Keep watching after it fires and tell the user each time. */
  repeat?: boolean;
  /** Tools to run when it fires (same rules as a routine step). */
  then?: ThenStep[];
  /** What to say when it happens (the user's words, if they gave any). */
  message?: string;
  created: number;
  expires: number;
  /** How many times it has fired (repeating watches). */
  fired?: number;
}

/** What the AI made of a screenshot. */
export interface Judged {
  yes: boolean;
  seen: string;
}

/** One look at the PC, with only the fields due watches asked for. */
export interface Sample {
  apps?: string[];
  downloadsInProgress?: number;
  game?: string | null;
  cpu?: number;
  gpu?: number | null;
  gpuTemp?: number | null;
  ram?: number;
  minDiskFreeGb?: { mount: string; free: number } | null;
  online?: boolean;
  pingMs?: number | null;
  /** Screen text by ocrKey(); null when the app's window isn't readable (closed/minimised). */
  ocr?: Record<string, string | null>;
  windows?: string[];
  focused?: { title: string; process: string } | null;
  idleSecs?: number;
  clipboard?: string;
  /** Folder listings by path. */
  dirs?: Record<string, Array<Pick<FileEntry, "name" | "modified" | "size">> | null>;
  /** Per-app CPU % and memory MB, by lower-case name without .exe. */
  appCpu?: Record<string, number>;
  appMem?: Record<string, number>;
  /** Page text by url; null when it couldn't be fetched. */
  web?: Record<string, string | null>;
  devProblems?: string[];
  /** AI judgements by watch id. */
  judged?: Record<string, Judged | null>;
}

/** How many looks in a row a threshold must hold. */
const HOLD: Partial<Record<WatchKind, number>> = {
  cpu_below: 4,
  gpu_below: 4,
  cpu_above: 3,
  ram_above: 3,
  gpu_temp_above: 2,
  internet_down: 3,
  internet_back: 1,
  ping_above: 3,
  app_cpu_below: 6,
  app_ram_above: 2,
  screen_hides: 2,
  screen_changes: 1,
  window_closes: 2,
};

/** Default and minimum seconds between checks, per kind (5 s when not listed). */
const PACE: Partial<Record<WatchKind, { def: number; min: number }>> = {
  screen_shows: { def: 20, min: 5 },
  screen_hides: { def: 20, min: 5 },
  screen_changes: { def: 30, min: 10 },
  screen_check: { def: 600, min: 60 },
  screen_report: { def: 600, min: 60 },
  web_has: { def: 300, min: 60 },
  web_changes: { def: 300, min: 60 },
  file_appears: { def: 10, min: 5 },
  file_changes: { def: 10, min: 5 },
  ping_above: { def: 10, min: 5 },
  device_problem: { def: 60, min: 30 },
};

/** Pure: seconds between checks for this watch. */
export function paceOf(w: Pick<Watch, "kind" | "every">): number {
  const p = PACE[w.kind] ?? { def: 5, min: 5 };
  return typeof w.every === "number" && w.every > 0 ? Math.max(p.min, Math.round(w.every * 60)) : p.def;
}

/**
 * Kinds that must see the opposite first: something going away needs it to be
 * there, and new text appearing shouldn't fire for text already showing.
 */
const GONE: ReadonlySet<WatchKind> = new Set(["app_closes", "screen_hides", "window_closes", "game_ends", "screen_shows", "window_title_has"]);

const appName = (a: string) => a.toLowerCase().replace(/\.exe$/, "").trim();
const hasApp = (apps: string[], want: string) => {
  const w = appName(want);
  return apps.some((a) => {
    const n = appName(a);
    return n === w || n.includes(w) || (w.length > 3 && w.includes(n) && n.length > 3);
  });
};
/** Squash text for forgiving matching (OCR drops spaces and misreads punctuation). */
export const squash = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
const contains = (hay: string, needle: string) => {
  const n = squash(needle);
  return n.length > 0 && squash(hay).includes(n);
};
export const ocrKey = (w: Pick<Watch, "app">) => (w.app ? `app:${w.app.toLowerCase().trim()}` : "*");
const appValue = (m: Record<string, number> | undefined, app: string | undefined): number | undefined => {
  if (!m || !app) return undefined;
  const want = appName(app);
  let total: number | undefined;
  for (const [k, v] of Object.entries(m)) if (k === want || k.includes(want) || (want.length > 3 && want.includes(k) && k.length > 3)) total = (total ?? 0) + v;
  return total ?? 0;
};
const nameMatch = (w: Watch, name: string) => !w.text || contains(name, w.text);

/** Pure: how alike two blocks of screen text are, 0..1 (by lines). */
export function similarity(a: string, b: string): number {
  const la = new Set(a.split("\n").map(squash).filter((x) => x.length > 2));
  const lb = new Set(b.split("\n").map(squash).filter((x) => x.length > 2));
  if (!la.size && !lb.size) return 1;
  let both = 0;
  for (const x of la) if (lb.has(x)) both++;
  return both / Math.max(la.size, lb.size);
}

/** Pure: the readable text of a web page. */
export function pageText(html: string): string {
  return html
    .replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Pure: is the condition true in this sample? `base` is the first sample
 * after the watch was set, for "changes" like an app closing. Undefined
 * when the sample can't tell.
 */
export function holds(w: Watch, s: Sample, base: Sample | undefined): boolean | undefined {
  switch (w.kind) {
    case "app_closes":
      return s.apps && w.app ? !hasApp(s.apps, w.app) : undefined;
    case "app_opens":
      return s.apps && w.app ? hasApp(s.apps, w.app) : undefined;
    case "app_focused":
      if (s.focused === undefined || !w.app) return undefined;
      return s.focused ? hasApp([s.focused.process], w.app) || contains(s.focused.title, w.app) : false;
    case "app_cpu_below": {
      const v = appValue(s.appCpu, w.app);
      // Not running at all counts as finished only if it was running when set.
      if (v === undefined) return undefined;
      if (v === 0 && !(appValue(base?.appCpu, w.app) ?? 0)) return undefined;
      return v < (w.value ?? 5);
    }
    case "app_ram_above": {
      const v = appValue(s.appMem, w.app);
      return v === undefined ? undefined : v > (w.value ?? 4000);
    }
    case "download_done":
      // Done once something was downloading and nothing is now.
      if (s.downloadsInProgress === undefined) return undefined;
      return (base?.downloadsInProgress ?? 0) > 0 || w.value === 1 ? s.downloadsInProgress === 0 : undefined;
    case "game_ends":
      return s.game === undefined ? undefined : s.game === null;
    case "game_starts":
      return s.game === undefined ? undefined : s.game !== null;
    case "cpu_below":
      return s.cpu === undefined ? undefined : s.cpu < (w.value ?? 15);
    case "cpu_above":
      return s.cpu === undefined ? undefined : s.cpu > (w.value ?? 90);
    case "gpu_below":
      return s.gpu == null ? undefined : s.gpu < (w.value ?? 15);
    case "gpu_temp_above":
      return s.gpuTemp == null ? undefined : s.gpuTemp > (w.value ?? 85);
    case "ram_above":
      return s.ram === undefined ? undefined : s.ram > (w.value ?? 90);
    case "disk_free_below":
      return s.minDiskFreeGb == null ? undefined : s.minDiskFreeGb.free < (w.value ?? 10);
    case "internet_back":
      return s.online === undefined ? undefined : s.online;
    case "internet_down":
      return s.online === undefined ? undefined : !s.online;
    case "ping_above":
      return s.pingMs == null ? undefined : s.pingMs > (w.value ?? 150);
    case "screen_shows": {
      const t = s.ocr?.[ocrKey(w)];
      if (t === undefined || !w.text) return undefined;
      return t === null ? false : contains(t, w.text);
    }
    case "screen_hides": {
      const t = s.ocr?.[ocrKey(w)];
      // A closed or minimised window can't say whether the text went away.
      if (t == null || !w.text) return undefined;
      return !contains(t, w.text);
    }
    case "screen_changes": {
      const t = s.ocr?.[ocrKey(w)];
      const b = base?.ocr?.[ocrKey(w)];
      if (t == null || b == null) return undefined;
      return similarity(t, b) < (w.value !== undefined ? 1 - w.value / 100 : 0.8);
    }
    case "screen_check": {
      const j = s.judged?.[w.id];
      return j == null ? undefined : j.yes;
    }
    case "screen_report":
      return s.judged?.[w.id] ? true : undefined;
    case "window_title_has":
      return s.windows && w.text ? s.windows.some((t) => contains(t, w.text!)) : undefined;
    case "window_closes":
      return s.windows && w.text ? !s.windows.some((t) => contains(t, w.text!)) : undefined;
    case "user_idle":
      return s.idleSecs === undefined ? undefined : s.idleSecs >= (w.value ?? 10) * 60;
    case "user_back":
      if (s.idleSecs === undefined) return undefined;
      // Only once they've actually been away (2 min+) since it was set.
      return (base?.idleSecs ?? 0) >= 120 ? s.idleSecs < 15 : undefined;
    case "clipboard_has":
      if (s.clipboard === undefined || !w.text) return undefined;
      return s.clipboard !== base?.clipboard && contains(s.clipboard, w.text);
    case "file_appears": {
      const now = w.path ? s.dirs?.[w.path] : undefined;
      const was = w.path ? base?.dirs?.[w.path] : undefined;
      if (!now || !was) return undefined;
      const old = new Set(was.map((e) => e.name));
      return now.some((e) => !old.has(e.name) && !DOWNLOADING.test(e.name) && nameMatch(w, e.name));
    }
    case "file_changes": {
      const now = w.path ? s.dirs?.[w.path] : undefined;
      const was = w.path ? base?.dirs?.[w.path] : undefined;
      if (!now || !was) return undefined;
      const old = new Map(was.map((e) => [e.name, e]));
      return now.some((e) => {
        if (!nameMatch(w, e.name) || DOWNLOADING.test(e.name)) return false;
        const o = old.get(e.name);
        return !o || o.modified !== e.modified || o.size !== e.size;
      });
    }
    case "web_has": {
      const t = w.url ? s.web?.[w.url] : undefined;
      if (t == null || !w.text) return undefined;
      return contains(t, w.text);
    }
    case "web_changes": {
      const t = w.url ? s.web?.[w.url] : undefined;
      const b = w.url ? base?.web?.[w.url] : undefined;
      if (t == null || b == null) return undefined;
      // By sentence, so a ticking clock or a rotating advert alone doesn't count.
      const lines = (x: string) => x.replace(/([.!?])\s+/g, "$1\n");
      return t !== b && similarity(lines(t), lines(b)) < 0.95;
    }
    case "device_problem":
      if (!s.devProblems || !base?.devProblems) return undefined;
      return s.devProblems.some((d) => !base.devProblems!.includes(d));
  }
}

/** Pure: what to fetch for these watches. */
export function needs(ws: Watch[]) {
  const k = new Set(ws.map((w) => w.kind));
  const has = (...xs: WatchKind[]) => xs.some((x) => k.has(x));
  return {
    apps: has("app_closes", "app_opens"),
    appStats: has("app_cpu_below", "app_ram_above"),
    downloads: has("download_done"),
    game: has("game_ends", "game_starts"),
    stats: has("cpu_below", "cpu_above", "ram_above"),
    gpu: has("gpu_below", "gpu_temp_above"),
    disks: has("disk_free_below"),
    net: has("internet_back", "internet_down", "ping_above"),
    ocr: [...new Set(ws.filter((w) => w.kind === "screen_shows" || w.kind === "screen_hides" || w.kind === "screen_changes").map((w) => w.app?.trim() || ""))],
    windows: has("window_title_has", "window_closes"),
    focused: has("app_focused"),
    idle: has("user_idle", "user_back"),
    clipboard: has("clipboard_has"),
    dirs: [...new Set(ws.filter((w) => (w.kind === "file_appears" || w.kind === "file_changes") && w.path).map((w) => w.path!))],
    web: [...new Set(ws.filter((w) => (w.kind === "web_has" || w.kind === "web_changes") && w.url).map((w) => w.url!))],
    devices: has("device_problem"),
    judge: ws.filter((w) => w.kind === "screen_check" || w.kind === "screen_report"),
  };
}

const inApp = (w: Watch) => (w.app ? ` in ${w.app}` : " on screen");

/** Pure: a one-line description of a watch. */
export function describeWatch(w: Watch): string {
  const v = w.value;
  const what: Record<WatchKind, string> = {
    app_closes: `${w.app} closes`,
    app_opens: `${w.app} starts`,
    app_focused: `you switch to ${w.app}`,
    app_cpu_below: `${w.app} settles below ${v ?? 5}% CPU`,
    app_ram_above: `${w.app} uses over ${v ?? 4000} MB of memory`,
    download_done: "your downloads finish",
    game_ends: "you stop playing",
    game_starts: "a game starts",
    cpu_below: `CPU use drops below ${v ?? 15}%`,
    cpu_above: `CPU use goes over ${v ?? 90}%`,
    gpu_below: `GPU use drops below ${v ?? 15}%`,
    gpu_temp_above: `the GPU goes over ${v ?? 85}°C`,
    ram_above: `memory use goes over ${v ?? 90}%`,
    disk_free_below: `a drive gets below ${v ?? 10} GB free`,
    internet_back: "the internet comes back",
    internet_down: "the internet drops",
    ping_above: `ping goes over ${v ?? 150} ms`,
    screen_shows: `"${w.text}" appears${inApp(w)}`,
    screen_hides: `"${w.text}" goes away${inApp(w)}`,
    screen_changes: `what's${inApp(w)} changes`,
    screen_check: `${w.question ?? "the condition"} (checking${inApp(w)} every ${Math.round(paceOf(w) / 60)} min)`,
    screen_report: `every ${Math.round(paceOf(w) / 60)} min: ${w.question ?? "what's"}${inApp(w)}`,
    window_title_has: `a window titled "${w.text}" appears`,
    window_closes: `the "${w.text}" window closes`,
    user_idle: `you've been away for ${v ?? 10} min`,
    user_back: "you're back at the PC",
    clipboard_has: `you copy something with "${w.text}"`,
    file_appears: `a new ${w.text ? `"${w.text}" ` : ""}file lands in ${w.path}`,
    file_changes: `${w.text ? `"${w.text}"` : "a file"} in ${w.path} changes`,
    web_has: `${w.url} shows "${w.text}"`,
    web_changes: `${w.url} changes`,
    device_problem: "a device has a problem",
  };
  const extra = `${w.repeat && w.kind !== "screen_report" ? " (every time)" : ""}${w.then?.length ? `, then ${w.then.map((t) => t.tool).join(", ")}` : ""}`;
  return w.kind === "screen_report" ? `${what[w.kind]}${extra}` : `when ${what[w.kind]}${extra}`;
}

/** Pure: what was seen, for the alert. */
export function happened(w: Watch, s: Sample): string {
  switch (w.kind) {
    case "app_closes":
      return `${w.app} has closed.`;
    case "app_opens":
      return `${w.app} has started.`;
    case "app_focused":
      return `You're in ${w.app}.`;
    case "app_cpu_below":
      return `${w.app} has gone quiet (${Math.round(appValue(s.appCpu, w.app) ?? 0)}% CPU), so it looks finished.`;
    case "app_ram_above":
      return `${w.app} is using ${Math.round(appValue(s.appMem, w.app) ?? 0)} MB of memory.`;
    case "download_done":
      return "Your downloads have finished.";
    case "game_ends":
      return "Your game has closed.";
    case "game_starts":
      return `${s.game ?? "A game"} has started.`;
    case "cpu_below":
      return `CPU use is down to ${Math.round(s.cpu ?? 0)}%.`;
    case "cpu_above":
      return `CPU use is up at ${Math.round(s.cpu ?? 0)}%.`;
    case "gpu_below":
      return `GPU use is down to ${Math.round(s.gpu ?? 0)}%.`;
    case "gpu_temp_above":
      return `The GPU is at ${Math.round(s.gpuTemp ?? 0)}°C.`;
    case "ram_above":
      return `Memory use is at ${Math.round(s.ram ?? 0)}%.`;
    case "disk_free_below":
      return `${s.minDiskFreeGb?.mount ?? "A drive"} has ${s.minDiskFreeGb?.free.toFixed(1)} GB free.`;
    case "internet_back":
      return "The internet is back.";
    case "internet_down":
      return "The internet has dropped.";
    case "ping_above":
      return `Ping is up at ${Math.round(s.pingMs ?? 0)} ms.`;
    case "screen_shows":
      return `"${w.text}" is showing${inApp(w)}.`;
    case "screen_hides":
      return `"${w.text}" has gone${inApp(w)}.`;
    case "screen_changes":
      return `Something changed${inApp(w)}.`;
    case "screen_check":
    case "screen_report":
      return s.judged?.[w.id]?.seen || (w.kind === "screen_check" ? "That's happened." : "Nothing to report.");
    case "window_title_has": {
      const t = s.windows?.find((x) => contains(x, w.text ?? ""));
      return `"${t ?? w.text}" is open.`;
    }
    case "window_closes":
      return `The "${w.text}" window has closed.`;
    case "user_idle":
      return `You've been away for ${Math.round((s.idleSecs ?? 0) / 60)} minutes.`;
    case "user_back":
      return "Welcome back.";
    case "clipboard_has":
      return `You copied: ${(s.clipboard ?? "").slice(0, 120)}`;
    case "file_appears":
    case "file_changes": {
      const e = w.path ? s.dirs?.[w.path]?.filter((x) => nameMatch(w, x.name)).sort((a, b) => b.modified - a.modified)[0] : undefined;
      return w.kind === "file_appears" ? `New file: ${e?.name ?? "something"} in ${w.path}.` : `${e?.name ?? "A file"} in ${w.path} has changed.`;
    }
    case "web_has":
      return `${w.url} now shows "${w.text}".`;
    case "web_changes":
      return `${w.url} has changed.`;
    case "device_problem":
      return `Device problem: ${s.devProblems?.[0] ?? "a device"}.`;
  }
}

// ---------------------------------------------------------------------------

const DOWNLOADING = /\.(crdownload|part|partial|download|opdownload|!ut|tmp)$/i;

/** The text on screen (or in one app's window) now; null if that window isn't readable. */
export const previewScreenText = (app?: string) => readOcr(app ?? "");

async function readOcr(app: string): Promise<string | null> {
  let target: "all" | `window:${number}` = "all";
  if (app) {
    const win = matchWindow(await native.listWindows(), app);
    // Never restore a minimised window from the background: that would steal focus.
    if (!win || win.minimized) return null;
    target = `window:${win.hwnd}`;
  }
  const r = await native.screenOcr(target);
  return r.lines.map((l) => l.text).join("\n");
}

async function sample(ws: Watch[]): Promise<Sample> {
  const n = needs(ws);
  const s: Sample = {};
  const jobs: Promise<unknown>[] = [];
  const quiet = (p: Promise<unknown>) => jobs.push(p.catch(() => {}));
  if (n.apps) quiet(native.listProcesses().then((ps) => (s.apps = [...new Set(ps.map((p) => p.name))])));
  if (n.appStats)
    quiet(
      native.getRunningApps(500).then((ps) => {
        s.appCpu = {};
        s.appMem = {};
        for (const p of ps) {
          const k = appName(p.name);
          s.appCpu[k] = (s.appCpu[k] ?? 0) + p.cpu;
          s.appMem[k] = (s.appMem[k] ?? 0) + p.mem_mb;
        }
      }),
    );
  if (n.downloads)
    quiet(filesApi.list("%USERPROFILE%\\Downloads").then((r) => (s.downloadsInProgress = r.entries.filter((e) => !e.dir && DOWNLOADING.test(e.name)).length)));
  if (n.game) s.game = useGaming.getState().game?.name ?? null;
  if (n.stats || n.disks)
    quiet(
      native.diagSystem().then((f) => {
        s.cpu = f.cpu;
        s.ram = f.mem_total_mb ? (100 * f.mem_used_mb) / f.mem_total_mb : undefined;
        const d = [...f.disks].filter((x) => x.total_gb > 1).sort((a, b) => a.free_gb - b.free_gb)[0];
        s.minDiskFreeGb = d ? { mount: d.mount, free: d.free_gb } : null;
      }),
    );
  if (n.gpu)
    quiet(
      gpuApi.stats().then((g) => {
        s.gpu = g.usage;
        s.gpuTemp = g.hotspot_c ?? g.temp_c;
      }),
    );
  if (n.net)
    quiet(
      native.diagNetwork().then((f) => {
        s.online = f.dns.ok || f.direct.some(([, p]) => p.ok);
        const ms = f.direct.map(([, p]) => (p.ok ? p.ms : null)).filter((x): x is number => typeof x === "number");
        s.pingMs = ms.length ? Math.min(...ms) : null;
      }),
    );
  if (n.ocr.length) {
    s.ocr = {};
    // One at a time: text recognition is the heaviest thing here.
    quiet(
      (async () => {
        for (const app of n.ocr) {
          const key = ocrKey({ app: app || undefined });
          s.ocr![key] = await readOcr(app).catch(() => null);
        }
      })(),
    );
  }
  if (n.windows) quiet(native.listWindows().then((l) => (s.windows = l.map((w) => w.title).filter(Boolean))));
  if (n.focused) quiet(native.foregroundWindow().then((f) => (s.focused = f)));
  if (n.idle) quiet(invoke<number>("idle_seconds").then((x) => (s.idleSecs = x)));
  if (n.clipboard) quiet(invoke<string>("clipboard_read").then((x) => (s.clipboard = x ?? "")));
  if (n.dirs.length) {
    s.dirs = {};
    for (const p of n.dirs)
      jobs.push(
        filesApi
          .list(p)
          .then((r) => (s.dirs![p] = r.entries.filter((e) => !e.dir).map((e) => ({ name: e.name, modified: e.modified, size: e.size }))))
          .catch(() => (s.dirs![p] = null)),
      );
  }
  if (n.web.length) {
    s.web = {};
    for (const u of n.web)
      jobs.push(
        native
          .webFetch(u)
          .then((r) => (s.web![u] = r.status < 400 ? pageText(r.body) : null))
          .catch(() => (s.web![u] = null)),
      );
  }
  if (n.devices) quiet(native.diagDevices().then((d) => (s.devProblems = d.problems.map((p) => `${p.name} (${p.status})`))));
  if (n.judge.length) {
    s.judged = {};
    const { judgeScreen } = await import("./screenjudge");
    for (const w of n.judge) s.judged[w.id] = await judgeScreen(w.question ?? "", w.kind === "screen_report" ? "report" : "check", w.app).catch(() => null);
  }
  await Promise.all(jobs);
  return s;
}

let kv: Store | null = null;
const store = async () => (kv ??= await load("watches.json", { autoSave: true }));

export type NewWatch = Omit<Watch, "id" | "created" | "expires" | "fired"> & { hours?: number };

interface WatchState {
  watches: Watch[];
  loaded: boolean;
  load(): Promise<void>;
  add(w: NewWatch): Promise<Watch>;
  remove(ids: string[]): Promise<void>;
  bump(id: string): Promise<void>;
}

/** Longest a watch can run: a week, or a month for repeating ones. */
const maxHours = (w: Pick<Watch, "repeat" | "kind">) => (w.repeat || w.kind === "screen_report" ? 24 * 30 : 24 * 7);

export const useWatches = create<WatchState>((set, get) => ({
  watches: [],
  loaded: false,
  async load() {
    if (get().loaded) return;
    try {
      const all = (await (await store()).get<Watch[]>("watches")) ?? [];
      set({ watches: all.filter((w) => w.expires > Date.now()), loaded: true });
    } catch {
      set({ loaded: true });
    }
  },
  async add({ hours, ...w }) {
    const now = Date.now();
    const h = Math.min(Math.max(hours ?? 24, 0.1), maxHours(w));
    const watch: Watch = { ...w, id: Math.random().toString(36).slice(2, 7), created: now, expires: now + h * 3600_000 };
    const watches = [...get().watches, watch];
    set({ watches });
    await save(watches);
    return watch;
  },
  async remove(ids) {
    const watches = get().watches.filter((w) => !ids.includes(w.id));
    set({ watches });
    await save(watches);
  },
  async bump(id) {
    const watches = get().watches.map((w) => (w.id === id ? { ...w, fired: (w.fired ?? 0) + 1 } : w));
    set({ watches });
    await save(watches);
  },
}));

async function save(ws: Watch[]) {
  await store()
    .then((s) => s.set("watches", ws))
    .catch(() => {});
}

const bases = new Map<string, Sample>();
const streaks = new Map<string, number>();
/** Repeating watches that fired and are waiting for the condition to go false again. */
const disarmed = new Set<string>();
const lastLook = new Map<string, number>();

/** Pure: which watches are due a look now. */
export function due(ws: Watch[], now: number, last: Map<string, number>): Watch[] {
  return ws.filter((w) => now - (last.get(w.id) ?? 0) >= paceOf(w) * 1000 - 1000);
}

/** Pure-ish step: which watches fire on this sample (updates streaks/bases). */
export function step(ws: Watch[], s: Sample, baseMap: Map<string, Sample>, streakMap: Map<string, number>, off: Set<string> = new Set()): Watch[] {
  const fired: Watch[] = [];
  for (const w of ws) {
    if (!baseMap.has(w.id)) {
      baseMap.set(w.id, s);
      // "Tell me when Steam closes" while it's already closed: wait for it to open and close.
      if (GONE.has(w.kind) && holds(w, s, s) === true) continue;
    }
    const base = baseMap.get(w.id)!;
    if (GONE.has(w.kind) && holds(w, base, base) === true) {
      // It was already gone when set: re-base once it's seen there.
      if (holds(w, s, base) === false) baseMap.set(w.id, s);
      continue;
    }
    if (w.kind === "download_done" && (base?.downloadsInProgress ?? 0) === 0 && (s.downloadsInProgress ?? 0) > 0) baseMap.set(w.id, s);
    if (w.kind === "user_back" && (base?.idleSecs ?? 0) < 120 && (s.idleSecs ?? 0) >= 120) baseMap.set(w.id, s);
    if (w.kind === "app_cpu_below" && !(appValue(base?.appCpu, w.app) ?? 0) && (appValue(s.appCpu, w.app) ?? 0) > 0) baseMap.set(w.id, s);
    const ok = holds(w, s, baseMap.get(w.id));
    if (off.has(w.id)) {
      // Repeating: wait for it to stop being true before telling again.
      if (ok === false) off.delete(w.id);
      streakMap.set(w.id, 0);
      continue;
    }
    const n = ok ? (streakMap.get(w.id) ?? 0) + 1 : 0;
    streakMap.set(w.id, n);
    if (n >= (HOLD[w.kind] ?? 1)) fired.push(w);
  }
  return fired;
}

/** Kinds whose "it happened again" means a fresh comparison from now. */
const REBASE_ON_REPEAT: ReadonlySet<WatchKind> = new Set(["screen_changes", "file_appears", "file_changes", "web_changes", "clipboard_has", "device_problem", "user_back", "download_done"]);

async function runThen(w: Watch, said: string): Promise<string> {
  if (!w.then?.length) return "";
  try {
    const [{ runRoutine, summariseRun }, { useAssistant }] = await Promise.all([import("@/routines/engine"), import("@/state/assistant")]);
    const report = await runRoutine(
      {
        id: `watch-${w.id}`,
        name: `After: ${said.replace(/\.$/, "")}`,
        triggers: [],
        enabled: true,
        steps: w.then.map((t, i) => ({ id: `${w.id}-${i}`, tool: t.tool, args: t.args ?? {} })),
      },
      { requestApproval: (d) => useAssistant.getState().requestApproval?.(d) ?? Promise.resolve(false) },
    );
    return summariseRun(report);
  } catch (e) {
    return `Couldn't do the follow-up: ${e instanceof Error ? e.message : String(e)}`;
  }
}

let timer: ReturnType<typeof setInterval> | null = null;
let busy = false;

export function startWatches() {
  if (timer) return;
  void useWatches.getState().load();
  timer = setInterval(async () => {
    const st = useWatches.getState();
    if (busy || !st.loaded) return;
    const now = Date.now();
    const expired = st.watches.filter((w) => w.expires <= now);
    if (expired.length) await st.remove(expired.map((w) => w.id));
    const live = due(useWatches.getState().watches, now, lastLook);
    if (!live.length) return;
    busy = true;
    try {
      for (const w of live) lastLook.set(w.id, now);
      const s = await sample(live);
      const fired = step(live, s, bases, streaks, disarmed);
      for (const w of fired) {
        const keep = w.repeat || w.kind === "screen_report";
        const text = happened(w, s);
        if (keep) {
          await useWatches.getState().bump(w.id);
          streaks.delete(w.id);
          if (REBASE_ON_REPEAT.has(w.kind)) bases.set(w.id, s);
          else if (w.kind !== "screen_report") disarmed.add(w.id);
        } else {
          await useWatches.getState().remove([w.id]);
          bases.delete(w.id);
          streaks.delete(w.id);
          lastLook.delete(w.id);
        }
        const title = w.message ? w.message : w.kind === "screen_report" ? (w.question ?? "Screen report") : text.replace(/\.$/, "");
        const body = w.message || w.kind === "screen_report" ? text : "";
        await alertUser(title, body, { speak: w.message ? `${w.message}. ${text}` : text, toolName: "watch_done" });
        const after = await runThen(w, text);
        if (after) await alertUser("Done", after, { speak: after, toolName: "watch_done" });
      }
    } finally {
      busy = false;
    }
  }, 5000);
}
