import { messageWithAttachments, type Attachment } from "@/lib/attachments";
/**
 * The typed conversation. One orchestrator for the app's lifetime so context
 * survives moving between pages; it shares tools and memory with voice.
 */
import { useAssistant } from "@/state/assistant";
import { useSettings } from "@/state/settings";
import { Orchestrator } from "@/ai/orchestrator";
import { makeAssistantProvider } from "@/ai/factory";
import { pcIntent, maskedText, localIntentReply } from "@/account/pcUnlock";

let chatOrch: Orchestrator | null = null;
let abort: AbortController | null = null;
/** The assistant message currently being written (streaming), if any. */
let live: string | null = null;
/** Whether this turn streamed anything into the thread. */
let streamed = false;

function orchestrator(): Orchestrator {
  const s = useSettings.getState().settings;
  if (!chatOrch) {
    chatOrch = new Orchestrator(makeAssistantProvider(s), {
      onState: (st) => useAssistant.getState().setState(st),
      onAssistantText: () => {},
      onToolResult: (name, ok, result) => useAssistant.getState().pushMessage({ role: "tool", content: result, toolName: name, ok }),
      requestApproval: (_c, description) => useAssistant.getState().requestApproval?.(description) ?? Promise.resolve(false),
      onPlan: (plan) => useAssistant.getState().setPlan(plan),
      // Replies appear word by word as they're written.
      onTextDelta: (d) => {
        const a = useAssistant.getState();
        if (!live) {
          if (!d.trim()) return;
          live = `stream-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
          a.pushMessage({ id: live, role: "assistant", content: d.replace(/^\s+/, "") });
          streamed = true;
          return;
        }
        a.appendToMessage(live, d);
      },
      onTextEnd: () => {
        live = null;
      },
    });
  } else {
    chatOrch.setProvider(makeAssistantProvider(s));
  }
  return chatOrch;
}

export async function sendChat(text: string, attachments: readonly Attachment[] = []): Promise<void> {
  const typed = text.trim();
  if (!typed && !attachments.length) return;
  const t = messageWithAttachments(typed, attachments);
  const images = attachments.flatMap((x) => (x.image ? [x.image] : []));
  const a = useAssistant.getState();
  // "My PC password is …" is saved by BEV, never sent to the AI or shown.
  const intent = attachments.length ? null : pcIntent(typed);
  if (intent) {
    a.pushMessage({ role: "user", content: maskedText(intent, typed) });
    const r = await localIntentReply(intent);
    a.pushMessage({ role: "assistant", content: r.reply, ...(r.ok ? {} : { ok: false }) });
    return;
  }
  a.pushMessage({
    role: "user",
    content: typed,
    ...(attachments.length ? { attachments: attachments.map((x) => ({ name: x.name, kind: x.kind, thumb: x.thumb })) } : {}),
  });
  abort = new AbortController();
  live = null;
  streamed = false;
  try {
    const reply = await orchestrator().send(t, abort.signal, images);
    // Already shown as it was written; otherwise show it now.
    if (reply && !streamed) a.pushMessage({ role: "assistant", content: reply });
  } catch (e) {
    const aborted = e instanceof DOMException && e.name === "AbortError";
    a.pushMessage({ role: "assistant", content: aborted ? "Stopped." : `Something went wrong: ${e instanceof Error ? e.message : String(e)}`, ok: aborted ? undefined : false });
  } finally {
    live = null;
    abort = null;
    useAssistant.getState().setState("idle");
  }
}

export function stopChat() {
  abort?.abort();
}

export function newConversation() {
  stopChat();
  chatOrch?.reset();
  useAssistant.getState().clearMessages();
  useAssistant.getState().setPlan(null);
}
