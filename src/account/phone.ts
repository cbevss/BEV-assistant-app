/**
 * Phone control, PC side. While it's on (Settings → Account → Phone control)
 * and the account is ready, BEV:
 * - checks the accounts service for messages from the phone page and runs
 *   requests in a "remote" conversation (mouse and keyboard need a phone OK first);
 * - sends anything that needs approval to the phone and waits (5 minutes)
 *   for the user to confirm it there, twice;
 * - mirrors what BEV does (requests, steps, replies, from the phone or at
 *   the PC) to the phone, except in privacy mode;
 * - sends a screenshot only when the phone asks, and says so on the PC.
 *
 * Everything is end-to-end encrypted (phoneCrypto.ts).
 */
import { pcIntent, unlockNow, savePassword, forgetPassword, MASK } from "./pcUnlock";
import { LiveVideo } from "./liveVideo";
import { create } from "zustand";
import { load, type Store } from "@tauri-apps/plugin-store";
import { native } from "@/lib/native";
import { notify } from "@/lib/notify";
import { autoApproveOn, useSettings } from "@/state/settings";
import { useAssistant, type ChatMessage } from "@/state/assistant";
import { toolLabel, summary } from "@/ui/assistant/tools";
import { Orchestrator } from "@/ai/orchestrator";
import { makeAssistantProvider } from "@/ai/factory";
import { useAccount, accountSecrets } from "./account";
import { fromBase64, messageWithAttachments, type Attachment } from "@/lib/attachments";
import { api } from "./client";
import { setPhoneNotifier, phoneText, type PhoneNotifyKind } from "@/lib/phoneNotify";
import { type PhoneFile, acceptFromPhone, openPhone, phoneKey, sealPhone, type FromPhone } from "./phoneCrypto";

const ACTIVE_MS = 2500;
/** Resend the list of monitors to a watching phone this often (it may have reloaded). */
const DISPLAYS_EVERY_MS = 60_000;

/** What the phone asked to watch, as a capture target: one monitor (or the main one). Pure; tested. */
export function liveTarget(display: string): string {
  return /^display:\d{1,2}$/.test(display) ? display : "primary";
}
/** Live screen: frame size and pace (about 1-2 frames a second on a phone connection). */
const LIVE_EDGE = 1280;
const LIVE_BYTES = 260_000;
const LIVE_QUALITY = 0.55;
const LIVE_GAP_MS = 600;
const IDLE_MS = 8000;
/** A round of check-ins that hasn't finished in this long is stuck (requests give up after 20 seconds). */
const TICK_STUCK_MS = 45_000;
/** Longest one live-screen step (capture, shrink, upload) may take, and when a silent loop counts as stuck. */
const LIVE_STEP_MS = 10_000;
const LIVE_STUCK_MS = 35_000;

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${what} took too long`)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}
const ACTIVE_FOR = 10 * 60_000;
const APPROVAL_MS = 5 * 60_000;
const NEW_CONVERSATION_AFTER = 30 * 60_000;
const SEEN_KEEP = 300;

export interface PhoneStatus {
  running: boolean;
  lastCheck: number | null;
  error: string | null;
}
export const usePhone = create<PhoneStatus>(() => ({ running: false, lastCheck: null, error: null }));

/** Pure: a chat message as a feed item for the phone. */
export function feedItem(m: ChatMessage): Record<string, unknown> {
  if (m.role === "tool") return { id: m.id, role: "tool", label: toolLabel(m.toolName ?? ""), text: summary(m.content ?? "", 160), ok: m.ok !== false, at: m.at };
  return {
    id: m.id,
    role: m.role,
    text: m.content,
    at: m.at,
    ...(m.source ? { source: m.source } : {}),
    ...(m.attachments?.length ? { files: m.attachments.map((f) => f.name) } : {}),
  };
}

/** Pure: messages that are new or changed since they were last sent. */
export function changedSince(messages: readonly ChatMessage[], sent: Map<string, string>): ChatMessage[] {
  return messages.filter((m) => sent.get(m.id) !== `${m.content}|${m.ok}`);
}

let kv: Store | null = null;
const store = async () => (kv ??= await load("phone.json", { autoSave: true }));

class PhoneLink {
  private stopped = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private key: CryptoKey | null = null;
  private userId = "";
  private cursor = 0;
  private seen: string[] = [];
  private lastActivity = 0;
  private sent = new Map<string, string>();
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private unsub: (() => void) | null = null;
  private approvals = new Map<string, (allow: boolean) => void>();
  private queue: Promise<void> = Promise.resolve();
  private orch: Orchestrator | null = null;
  private lastAsk = 0;

  async start() {
    const s = await accountSecrets();
    if (!s) throw new Error("sign in to your BEV account first");
    this.key = await phoneKey(s.dek);
    this.userId = s.userId;
    const st = await store();
    this.cursor = (await st.get<number>(`cursor:${s.userId}`)) ?? 0;
    this.seen = (await st.get<string[]>(`seen:${s.userId}`)) ?? [];
    // Only what happens from now on goes to the phone.
    for (const m of useAssistant.getState().messages) this.sent.set(m.id, `${m.content}|${m.ok}`);
    this.unsub = useAssistant.subscribe((a, prev) => {
      if (a.messages !== prev.messages) this.scheduleFlush();
    });
    // Changed at the PC: the phone's switch follows.
    this.unsubTrust = useSettings.subscribe((n, prev) => {
      if (n.settings.autoApproveActions !== prev.settings.autoApproveActions) void this.trust();
    });
    usePhone.setState({ running: true, error: null });
    setPhoneNotifier((kind, title, body) => void this.notifyPhone(kind, title, body));
    void this.tick();
    // The check-ins are what tell the phone this PC is on. If one ever gets stuck, start a fresh round.
    this.watchdog = setInterval(() => {
      if (!this.stopped && Date.now() - this.tickBeat > TICK_STUCK_MS) {
        if (this.timer) clearTimeout(this.timer);
        void this.tick();
      }
    }, 15_000);
  }

  stop() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.watchdog) clearInterval(this.watchdog);
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.unsub?.();
    this.unsubTrust?.();
    setPhoneNotifier(null);
    for (const r of this.approvals.values()) r(false);
    this.approvals.clear();
    usePhone.setState({ running: false });
  }

  private async token() {
    return (await accountSecrets())?.token ?? null;
  }

  /** Buzz the phone. The text is sealed for the phone; the BEV service only passes it on. Not in privacy mode. */
  private async notifyPhone(kind: PhoneNotifyKind, title: string, body: string) {
    if (this.stopped || useAssistant.getState().privacyMode) return;
    const t = await this.token();
    if (!t || !this.key) return;
    const e = await sealPhone(this.key, "notify", this.userId, { ...phoneText(title, body), t: Date.now() });
    await api.phoneNotify(t, kind, e.iv, e.ct).catch(() => {});
  }

  private async send(payload: Record<string, unknown>) {
    const t = await this.token();
    if (!t || !this.key) return;
    const e = await sealPhone(this.key, "to_phone", this.userId, { ...payload, t: Date.now() });
    await api.phoneSend(t, "to_phone", e.iv, e.ct);
  }

  private watchdog: ReturnType<typeof setInterval> | null = null;
  /** When the current round of check-ins started, and which round it is (a stuck round is left to finish on its own). */
  private tickBeat = Date.now();
  private tickRun = 0;

  private async tick() {
    if (this.stopped) return;
    const run = ++this.tickRun;
    this.tickBeat = Date.now();
    try {
      const t = await this.token();
      if (t && this.key) {
        const r = await api.phoneInbox(t, this.cursor);
        for (const m of r.messages) {
          this.cursor = Math.max(this.cursor, m.id);
          const p = await openPhone<unknown>(this.key, "to_pc", this.userId, m.iv, m.ct).catch(() => null);
          const msg = acceptFromPhone(p, Date.now(), new Set(this.seen));
          if (msg) {
            this.seen = [...this.seen, msg.id].slice(-SEEN_KEEP);
            this.lastActivity = Date.now();
            this.handle(msg);
          }
        }
        if (r.messages.length) {
          const st = await store();
          await st.set(`cursor:${this.userId}`, this.cursor);
          await st.set(`seen:${this.userId}`, this.seen);
        }
        this.setLive(r.live_until ?? 0, r.live_display ?? "current");
        usePhone.setState({ lastCheck: Date.now(), error: null });
      }
    } catch (e) {
      usePhone.setState({ error: e instanceof Error ? e.message : String(e) });
    }
    if (run !== this.tickRun) return;      // the watchdog already started a newer round
    const busy = Date.now() - this.lastActivity < ACTIVE_FOR || this.liveUntil > Date.now();
    if (!this.stopped) this.timer = setTimeout(() => void this.tick(), busy ? ACTIVE_MS : IDLE_MS);
  }

  // ---- live screen: frames go up while the phone keeps asking for them

  private liveUntil = 0;
  private liveDisplay = "primary";
  private streaming = false;
  /** Last time the live loop got round (a capture or upload that never returns would otherwise block it for good). */
  private liveBeat = 0;
  private liveRun = 0;

  /** Real video to the phone (WebRTC); while it's flowing, the picture-every-second loop rests. */
  private videoOn = false;
  private video = new LiveVideo({
    token: () => this.token(),
    key: () => this.key,
    userId: () => this.userId,
    until: () => this.liveUntil,
    onVideo: (on) => {
      this.videoOn = on;
    },
    log: (text) => this.liveProblem(text),
  });

  private setLive(until: number, display: string) {
    this.liveUntil = until;
    if (until > Date.now()) void this.video.run();
    this.liveDisplay = liveTarget(display);
    if (until > Date.now() && Date.now() - this.displaysSent > DISPLAYS_EVERY_MS) void this.sendDisplays();
    const stuck = this.streaming && Date.now() - this.liveBeat > LIVE_STUCK_MS;
    if (until > Date.now() && (!this.streaming || stuck)) void this.stream();
  }

  private displaysSent = 0;
  private displayNames = new Map<string, string>();

  /** The monitors, so the phone can show their names and switch between them. */
  private async sendDisplays() {
    this.displaysSent = Date.now();
    try {
      const list = await native.listDisplays();
      this.displayNames = new Map(list.map((d) => [d.id, d.name]));
      await this.send({ type: "displays", list: list.map((d) => ({ id: d.id, name: d.name, primary: d.primary })), t: Date.now() });
    } catch {
      this.displaysSent = 0; // try again next poll
    }
  }

  private unsubTrust: (() => void) | undefined;

  /** "Trust my requests", changed (or asked about) from the phone. The phone is always told where it stands. */
  private async trust(on?: boolean) {
    if (on !== undefined && on !== autoApproveOn()) {
      await useSettings.getState().update({ autoApproveActions: on });
      const text = on
        ? "Trust my requests was turned on from your phone: BEV won't ask before doing what you ask."
        : "Trust my requests was turned off from your phone: BEV asks before sensitive actions again.";
      useAssistant.getState().pushMessage({ role: "tool", content: text, toolName: "phone_trust", ok: true });
      void notify("BEV", text).catch(() => {});
    }
    await this.send({ type: "trust", on: autoApproveOn(), t: Date.now() }).catch(() => {});
  }

  /** Tells the phone why the live screen isn't coming (shown in its chat). */
  private liveProblem(text: string) {
    void this.send({ type: "feed", items: [{ id: `live-${Date.now()}`, role: "tool", label: "Live screen", text, ok: false, at: Date.now() }] }).catch(() => {});
  }

  private async stream() {
    const run = ++this.liveRun;
    this.streaming = true;
    this.liveBeat = Date.now();
    this.lastActivity = Date.now();
    useAssistant.getState().pushMessage({ role: "tool", content: "Your phone is watching your screen live.", toolName: "phone_live", ok: true });
    void notify("BEV", "Your phone is now watching your screen live.").catch(() => {});
    let last = "";
    let failures = 0;
    let lastError = "";
    let toldPrivacy = false;
    try {
      while (!this.stopped && run === this.liveRun && this.liveUntil > Date.now() && failures < 5) {
        const started = Date.now();
        this.liveBeat = started;
        if (this.videoOn) {
          await new Promise((r) => setTimeout(r, 1000));
          continue;
        }
        // Privacy mode: nothing leaves the PC, not even encrypted.
        if (useAssistant.getState().privacyMode) {
          if (!toldPrivacy) this.liveProblem("Privacy mode is on at the PC, so your screen isn't shared. Turn it off in BEV to watch live.");
          toldPrivacy = true;
        } else {
          toldPrivacy = false;
          try {
            const shot = await withTimeout(native.captureScreen(this.liveDisplay as "primary" | `display:${number}`), LIVE_STEP_MS, "Taking the screenshot");
            const data = await withTimeout(shrinkJpeg(shot.data, LIVE_EDGE, LIVE_BYTES, LIVE_QUALITY), LIVE_STEP_MS, "Shrinking the picture");
            if (data !== last) {
              const t = await this.token();
              if (!t || !this.key) {
                lastError = "BEV on the PC isn't signed in to your account any more.";
                break;
              }
              const label = this.displayNames.get(this.liveDisplay) || shot.label || "Your screen";
              const e = await sealPhone(this.key, "frame", this.userId, { type: "frame", data, label, display: this.liveDisplay, t: Date.now() });
              await withTimeout(api.phoneFrame(t, e.iv, e.ct), LIVE_STEP_MS, "Sending the picture");
              last = data;
            }
            failures = 0;
          } catch (e) {
            // 409: the phone stopped watching. Anything else: try a few more times.
            const status = (e as { status?: number })?.status;
            if (status === 409) break;
            if (status !== 429) {
              failures++;
              lastError = e instanceof Error ? e.message : String(e);
            }
          }
        }
        await new Promise((r) => setTimeout(r, Math.max(150, LIVE_GAP_MS - (Date.now() - started))));
      }
      if (failures >= 5) this.liveProblem(`Couldn't share your screen: ${lastError || "it kept failing"}. Stop and start the live screen to try again.`);
      else if (lastError) this.liveProblem(lastError);
    } finally {
      if (run !== this.liveRun) return;           // a newer run took over
      this.streaming = false;
      this.liveUntil = 0;
      useAssistant.getState().pushMessage({ role: "tool", content: "Stopped sharing your screen with your phone.", toolName: "phone_live", ok: true });
    }
  }

  private handle(m: FromPhone) {
    if (m.type === "approve") {
      const r = this.approvals.get(m.re);
      if (r) r(m.allow);
      return;
    }
    if (m.type === "screen") {
      void this.sendScreen().catch((e) => this.send({ type: "feed", items: [{ id: `${m.id}-r`, role: "tool", label: "Couldn't take a screenshot", text: String(e instanceof Error ? e.message : e), ok: false, at: Date.now() }] }));
      return;
    }
    if (m.type === "cloud_log") {
      // What cloud BEV said while the PC was off goes in the chat here too (same ids, so the phone doesn't show it twice).
      const a = useAssistant.getState();
      const have = new Set(a.messages.map((x) => x.id));
      for (const it of m.items) {
        if (have.has(it.id)) continue;
        if (it.role === "tool") a.pushMessage({ id: it.id, role: "tool", content: `${it.label ?? "Cloud"}: ${it.text}`, toolName: "cloud_pass", ok: true, source: "cloud" });
        else a.pushMessage({ id: it.id, role: it.role, content: it.text, source: "cloud" });
      }
      return;
    }
    if (m.type === "unlock") {
      // Straight away, not behind whatever BEV is busy with.
      void this.unlock(m.id, "Unlock my PC", "");
      return;
    }
    if (m.type === "pc_password") {
      void this.password(m.id, m.value);
      return;
    }
    if (m.type === "trust") {
      void this.trust(m.on);
      return;
    }
    if (m.type === "later") {
      const when = new Date(m.t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      useAssistant.getState().pushMessage({ role: "tool", content: `Your phone asked for this at ${when}, while the PC was off. Doing it now.`, toolName: "phone_later", ok: true });
      void notify("BEV", `Doing what you asked from your phone at ${when}.`).catch(() => {});
    }
    // One request at a time, in order.
    this.queue = this.queue.then(() => this.ask(m.id, m.text, m.files ?? [], m.type === "later")).catch(() => {});
  }

  /** Unlock the PC (never through the AI), then do whatever came after "and …". */
  private async unlock(id: string, shown: string, then: string, later = false) {
    const a = useAssistant.getState();
    a.pushMessage({ id, role: "user", content: shown, source: "phone" });
    if (later) {
      const reply = "I didn't unlock the PC: you asked while it was off, and unlocking it later, when you might not expect it, isn't safe. Ask again now if you still want it unlocked.";
      a.pushMessage({ role: "assistant", content: reply });
      return;
    }
    const r = await unlockNow();
    a.pushMessage({ role: "assistant", content: r.reply, ...(r.ok ? {} : { ok: false }) });
    void this.notifyPhone("reply", "BEV", r.reply);
    if (r.ok && then) this.queue = this.queue.then(() => this.ask(`${id}-then`, then)).catch(() => {});
  }

  /** Save or forget the PC password. The chat only ever shows dots. */
  private async password(id: string, value: string | undefined) {
    const a = useAssistant.getState();
    a.pushMessage({ id, role: "user", content: value === undefined ? "Forget my PC password" : `My PC password is ${MASK}`, source: "phone" });
    const r = value === undefined ? await forgetPassword() : await savePassword(value);
    a.pushMessage({ role: "assistant", content: r.reply, ...(r.ok ? {} : { ok: false }) });
  }

  private orchestrator(): Orchestrator {
    const s = useSettings.getState().settings;
    if (!this.orch || Date.now() - this.lastAsk > NEW_CONVERSATION_AFTER) {
      let live: string | null = null;
      this.orch = new Orchestrator(
        makeAssistantProvider(s),
        {
          onState: () => {},
          onAssistantText: () => {},
          onToolResult: (name, ok, result) => useAssistant.getState().pushMessage({ role: "tool", content: result, toolName: name, ok }),
          requestApproval: (_c, description) => this.approve(description),
          onTextDelta: (d) => {
            const a = useAssistant.getState();
            if (!live) {
              if (!d.trim()) return;
              live = `phone-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
              a.pushMessage({ id: live, role: "assistant", content: d.replace(/^\s+/, "") });
              return;
            }
            a.appendToMessage(live, d);
          },
          onTextEnd: () => {
            live = null;
          },
        },
        // Phone requests follow "Trust my requests" too (risky actions after reading outside content still ask).
        { remote: true, followTrust: true },
      );
    } else {
      this.orch.setProvider(makeAssistantProvider(s));
    }
    return this.orch;
  }

  private async ask(id: string, typed: string, files: PhoneFile[] = [], later = false) {
    const a = useAssistant.getState();
    // "Unlock my PC" and "my PC password is …" are handled here, never by the AI.
    const intent = files.length ? null : pcIntent(typed);
    if (intent?.kind === "unlock") return this.unlock(id, typed, intent.then, later);
    if (intent?.kind === "password") return this.password(id, intent.value);
    if (intent?.kind === "forget") return this.password(id, undefined);
    // Pictures and files from the phone: pictures go to the AI, other files are saved on the PC.
    const atts: Attachment[] = [];
    const problems: string[] = [];
    for (const f of files) {
      try {
        atts.push(await fromBase64(f.name, f.mime, f.data));
      } catch (e) {
        problems.push(`${f.name}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    a.pushMessage({
      id,
      role: "user",
      content: typed,
      source: "phone",
      ...(atts.length ? { attachments: atts.map((x) => ({ name: x.name, kind: x.kind, thumb: x.thumb })) } : {}),
    });
    if (problems.length) a.pushMessage({ role: "tool", content: `Couldn't take ${problems.join("; ")}`, toolName: "phone_files", ok: false });
    if (!typed && !atts.length) return;
    const text = messageWithAttachments(typed, atts);
    const images = atts.flatMap((x) => (x.image ? [x.image] : []));
    const before = new Set(useAssistant.getState().messages.map((m) => m.id));
    try {
      const reply = await this.orchestrator().send(text, undefined, images);
      this.lastAsk = Date.now();
      // Streamed replies are already in the chat; otherwise add it now.
      const streamedReply = useAssistant.getState().messages.some((m) => !before.has(m.id) && m.role === "assistant");
      if (reply && !streamedReply) a.pushMessage({ role: "assistant", content: reply });
      if (reply) void this.notifyPhone("reply", "BEV", reply);
    } catch (e) {
      a.pushMessage({ role: "assistant", content: `Something went wrong: ${e instanceof Error ? e.message : String(e)}`, ok: false });
    }
  }

  /** Ask on the phone; the phone page asks the user to confirm a second time. */
  private async approve(description: string): Promise<boolean> {
    const id = crypto.randomUUID().replace(/-/g, "");
    const expires = Date.now() + APPROVAL_MS;
    await this.send({ type: "approval", id, text: description, expires });
    void this.notifyPhone("approval", "BEV needs your OK", description);
    const allow = await new Promise<boolean | null>((resolve) => {
      const timer = setTimeout(() => {
        this.approvals.delete(id);
        resolve(null);
      }, APPROVAL_MS);
      this.approvals.set(id, (v) => {
        clearTimeout(timer);
        this.approvals.delete(id);
        resolve(v);
      });
    });
    void this.send({ type: "approval_done", re: id, outcome: allow === null ? "expired" : allow ? "allowed" : "declined" }).catch(() => {});
    return allow === true;
  }

  private async sendScreen() {
    const shot = await native.captureScreen("auto");
    const data = await shrinkJpeg(shot.data, 1280, 600_000);
    await this.send({ type: "screen", id: crypto.randomUUID().replace(/-/g, ""), data, label: shot.label || "Your screen" });
    useAssistant.getState().pushMessage({ role: "tool", content: `Sent a screenshot of ${shot.label || "your screen"} to your phone.`, toolName: "phone_screenshot", ok: true });
    void notify("BEV", "A screenshot of your screen was sent to your phone.").catch(() => {});
  }

  private scheduleFlush() {
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      void this.flush();
    }, 800);
  }

  private async flush() {
    if (this.stopped) return;
    const a = useAssistant.getState();
    const changed = changedSince(a.messages, this.sent);
    for (const m of changed) this.sent.set(m.id, `${m.content}|${m.ok}`);
    // Privacy mode: nothing leaves the PC, not even encrypted.
    if (!changed.length || a.privacyMode) return;
    this.lastActivity = Date.now();
    for (let i = 0; i < changed.length; i += 20) await this.send({ type: "feed", items: changed.slice(i, i + 20).map(feedItem) }).catch(() => {});
  }
}

/** Make a screenshot small enough for a phone (and the relay). */
async function shrinkJpeg(b64: string, maxEdge: number, maxBytes: number, startQuality = 0.7): Promise<string> {
  const img = new Image();
  img.src = `data:image/jpeg;base64,${b64}`;
  await img.decode();
  const scale = Math.min(1, maxEdge / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.round(img.width * scale);
  c.height = Math.round(img.height * scale);
  c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
  for (const q of [0.7, 0.55, 0.4, 0.3].filter((x) => x <= startQuality)) {
    const out = c.toDataURL("image/jpeg", q).split(",")[1];
    if (out.length * 0.75 <= maxBytes) return out;
  }
  throw new Error("the screenshot was too big to send");
}

let link: PhoneLink | null = null;

/** Keep the phone link running whenever it's switched on and the account is ready. */
export function startPhoneControl() {
  const sync = () => {
    const want = useSettings.getState().settings.phoneControl && useAccount.getState().status === "ready";
    if (want && !link) {
      link = new PhoneLink();
      link.start().catch((e) => {
        usePhone.setState({ running: false, error: e instanceof Error ? e.message : String(e) });
        link = null;
      });
    } else if (!want && link) {
      link.stop();
      link = null;
    }
  };
  useSettings.subscribe(sync);
  useAccount.subscribe(sync);
  sync();
}
