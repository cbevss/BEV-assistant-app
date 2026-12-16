/**
 * Lets anything on the PC buzz the user's phone (push notification), without
 * importing the phone link (which would tangle imports). The phone link
 * registers itself while phone control is running; otherwise this does nothing.
 */
export type PhoneNotifyKind = "approval" | "reply" | "alert";
type Sender = (kind: PhoneNotifyKind, title: string, body: string) => void;

let sender: Sender | null = null;

export function setPhoneNotifier(fn: Sender | null) {
  sender = fn;
}

export function notifyPhone(kind: PhoneNotifyKind, title: string, body: string) {
  try {
    sender?.(kind, title, body);
  } catch {
    /* never let a phone problem break an alert on the PC */
  }
}

/** Pure: notification text, trimmed for a phone's lock screen. Tested. */
export function phoneText(title: string, body: string): { title: string; body: string } {
  const clip = (s: string, n: number) => {
    const t = s.replace(/\s+/g, " ").trim();
    return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
  };
  return { title: clip(title, 60) || "BEV", body: clip(body, 240) };
}
