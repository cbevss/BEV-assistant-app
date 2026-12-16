/**
 * "Unlock my PC" and "my PC password is …", handled by BEV itself.
 *
 * These never reach the AI: a password must not go to an AI provider or sit
 * readable in the chat, and unlocking must only happen because you asked, not
 * because something the AI read told it to. The password is kept in the Windows
 * Credential Manager (unlock.rs); the chat shows it as dots.
 *
 * Unlocking only happens from the phone (a message or the Unlock PC button):
 * someone at the PC can't use BEV to get past the lock screen, and at the PC
 * it's already unlocked anyway.
 *
 * The phone page has a copy of `pcIntent` (accounts/src/phone.ts), so a
 * password typed on the phone is caught there too, before it could go to BEV
 * Cloud; phone.test.ts checks the two agree.
 */
import { native } from "@/lib/native";

export type PcIntent =
  | { kind: "unlock"; then: string }
  | { kind: "password"; value: string }
  | { kind: "forget" };

/** How a saved password shows in the chat. */
export const MASK = "••••••";

const DEVICE = "(?:pc|computer|laptop|desktop|windows|machine|screen)";
const UNLOCK = new RegExp(
  "^(?:(?:hey|ok|okay)\\s+)?(?:bev[,:]?\\s+)?(?:please\\s+)?(?:(?:can|could|would|will)\\s+you\\s+)?(?:go\\s+(?:and\\s+)?)?" +
    "(?:unlock|(?:log|sign)\\s+(?:me\\s+)?(?:in|on|back\\s+in)(?:\\s*to)?)" +
    `(?:\\s+(?:(?:my|the|this)\\s+)?(?:${DEVICE}|it))?` +
    "(?:\\s+(?:for\\s+me|please|now|again))*" +
    "\\s*[.!?]*" +
    "(?:\\s*,?\\s*(?:and|then|and\\s+then|&)\\s+(.+?))?\\s*[.!?]*$",
  "i",
);
// "my pc password is …", "remember my PC PIN: …", "my password for my computer is …"
const PASSWORD_A = new RegExp(
  "^(?:bev[,:]?\\s+)?(?:(please\\s+)?(remember|save|store|note|set)(?:\\s+that)?\\s+)?(?:my\\s+|the\\s+)?" +
    "(?:pc|computer|laptop|desktop|windows|log-?in|sign-?in|lock\\s*screen|unlock)\\s+(?:password|passcode|pin|code)" +
    "(?:\\s+(?:is|to)\\b|\\s*[:=]|(?=\\s))\\s*[:=]?\\s*(.+?)\\s*$",
  "i",
);
const PASSWORD_B = new RegExp(
  `^(?:bev[,:]?\\s+)?(?:my\\s+)?(?:password|passcode|pin)\\s+(?:for|to|on)\\s+(?:my\\s+|the\\s+|this\\s+)?${DEVICE}\\s+(?:is\\b|[:=])\\s*(.+?)\\s*$`,
  "i",
);
const FORGET = new RegExp(
  `^(?:bev[,:]?\\s+)?(?:please\\s+)?(?:forget|delete|remove|clear|erase)\\s+(?:my\\s+|the\\s+)?(?:saved\\s+)?(?:${DEVICE}|log-?in)\\s+(?:password|passcode|pin)\\s*[.!]*$`,
  "i",
);
/** Words that describe a password rather than being one ("my PC password is wrong"). */
const NOT_A_PASSWORD = /^(?:wrong|incorrect|right|correct|changed|expired|different|new|old|same|what|unknown|forgotten|saved|set|weird|broken|not)\W*$/i;

function cleanValue(raw: string): string | null {
  let v = raw.trim();
  const q = v.match(/^(["'`“”‘’])(.*)(["'`“”‘’])$/);
  if (q) v = q[2];
  // "My PIN is 1234." — the full stop ends the sentence, it isn't part of the PIN.
  if (/^\d+\.$/.test(v)) v = v.slice(0, -1);
  if (!v || v.length > 256 || /[\u0000-\u001f\u007f]/.test(v)) return null;
  // Spaces make it a sentence, not a password: those go in Settings.
  if (/\s/.test(v) || NOT_A_PASSWORD.test(v)) return null;
  return v;
}

/** Pure: is this message one of ours? */
export function pcIntent(text: string): PcIntent | null {
  const t = text.trim();
  if (!t || t.length > 300) return null;
  if (FORGET.test(t)) return { kind: "forget" };
  const pa = t.match(PASSWORD_A);
  if (pa) {
    // Without "is", ":" or "=" only after "remember …": "my pc password 1234" alone is too loose.
    const explicit = /\b(?:is|to)\b|[:=]/i.test(t.slice(0, t.length - pa[3].length)) || !!pa[2];
    const v = explicit ? cleanValue(pa[3]) : null;
    if (v) return { kind: "password", value: v };
  }
  const pb = t.match(PASSWORD_B);
  if (pb) {
    const v = cleanValue(pb[1]);
    if (v) return { kind: "password", value: v };
  }
  const u = t.match(UNLOCK);
  if (u) return { kind: "unlock", then: (u[1] ?? "").trim() };
  return null;
}

/** What the chat shows instead of the message that held the password. */
export function maskedText(intent: PcIntent, original: string): string {
  return intent.kind === "password" ? `My PC password is ${MASK}` : original;
}

const UNLOCK_REPLIES: Record<string, string> = {
  unlocked: "Unlocked your PC.",
  not_locked: "Your PC isn't locked.",
  still_locked:
    "I typed your saved password, but the PC is still locked. If it changed, tell me the new one (“my PC password is …”) or save it in Settings on your phone.",
  busy: "I've tried to unlock it a few times in the last minute. Wait a minute and try again.",
  no_password:
    "I don't know your PC password yet. Tell me “my PC password is …” (your PIN works too), or save it in Settings on your phone. It's kept in Windows' Credential Manager on the PC.",
  no_helper:
    "Unlocking needs a one-time setup on the PC: in BEV, open Settings → Account → Phone control and turn on “Unlock from my phone”. Windows asks for admin once.",
  failed: "I couldn't unlock it: the unlock helper ran into a problem. Try again, or turn “Unlock from my phone” off and on in BEV's settings on the PC.",
};

/** Pure: the reply for what the unlock helper answered. */
export function unlockReply(word: string): string {
  return UNLOCK_REPLIES[word] ?? UNLOCK_REPLIES.failed;
}

export async function unlockNow(): Promise<{ ok: boolean; reply: string }> {
  try {
    const word = await native.unlockPc();
    return { ok: word === "unlocked" || word === "not_locked", reply: unlockReply(word) };
  } catch (e) {
    return { ok: false, reply: `I couldn't unlock it: ${e instanceof Error ? e.message : String(e)}` };
  }
}

export async function savePassword(value: string): Promise<{ ok: boolean; reply: string }> {
  try {
    await native.pcPasswordSet(value);
    const n = [...value].length;
    return { ok: true, reply: `Saved your PC password (${n} character${n === 1 ? "" : "s"}). Ask me from your phone to unlock the PC and I'll type it on the lock screen.` };
  } catch (e) {
    return { ok: false, reply: `I couldn't save it: ${e instanceof Error ? e.message : String(e)}` };
  }
}

export async function forgetPassword(): Promise<{ ok: boolean; reply: string }> {
  try {
    await native.pcPasswordForget();
    return { ok: true, reply: "Forgot your PC password. I won't be able to unlock the PC until you tell me it again." };
  } catch (e) {
    return { ok: false, reply: `I couldn't remove it: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/**
 * At the PC (typed or spoken): save or forget the password. "Unlock" isn't
 * done from here: if you can talk to BEV at the PC, it's already unlocked.
 */
export async function localIntentReply(intent: PcIntent): Promise<{ ok: boolean; reply: string }> {
  if (intent.kind === "password") return savePassword(intent.value);
  if (intent.kind === "forget") return forgetPassword();
  return { ok: true, reply: "Your PC is already unlocked. When it's locked, ask me from your phone, or tap Unlock PC there." };
}
