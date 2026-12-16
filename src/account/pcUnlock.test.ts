import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { pcIntent, maskedText, unlockReply, MASK, type PcIntent } from "./pcUnlock";
import { acceptFromPhone } from "./phoneCrypto";

const CASES: Array<[string, PcIntent | null]> = [
  // unlock
  ["unlock my pc", { kind: "unlock", then: "" }],
  ["Unlock my PC please", { kind: "unlock", then: "" }],
  ["can you unlock my computer?", { kind: "unlock", then: "" }],
  ["Bev, unlock it", { kind: "unlock", then: "" }],
  ["unlock", { kind: "unlock", then: "" }],
  ["log me in", { kind: "unlock", then: "" }],
  ["sign me back in to my laptop", { kind: "unlock", then: "" }],
  ["unlock my pc and open spotify", { kind: "unlock", then: "open spotify" }],
  ["Unlock the PC, then pause the music.", { kind: "unlock", then: "pause the music" }],
  ["unlock spotify premium", null],
  ["how do I unlock my pc", null],
  ["is my pc unlocked?", null],
  ["lock my pc", null],
  // password
  ["my pc password is 4821", { kind: "password", value: "4821" }],
  ["My PC PIN is 4821.", { kind: "password", value: "4821" }],
  ["remember my computer password: Hunter2!", { kind: "password", value: "Hunter2!" }],
  ["remember my pc pin 4821", { kind: "password", value: "4821" }],
  ["set my pc password to s3cret", { kind: "password", value: "s3cret" }],
  ["my password for my laptop is \"pa$$word\"", { kind: "password", value: "pa$$word" }],
  ["the login pin = 0000", { kind: "password", value: "0000" }],
  ["my pc password is wrong", null],
  ["my pc password is not working", null],
  ["my pc password 4821", null],
  ["what is my pc password", null],
  ["my password is 4821", null],
  // forget
  ["forget my pc password", { kind: "forget" }],
  ["delete the saved computer pin.", { kind: "forget" }],
  // everything else goes to the AI
  ["open spotify", null],
  ["", null],
];

describe("pcIntent", () => {
  it.each(CASES)("%s", (text, want) => {
    expect(pcIntent(text)).toEqual(want);
  });

  it("the chat never shows the password", () => {
    const i = pcIntent("my pc password is 4821")!;
    expect(maskedText(i, "my pc password is 4821")).toBe(`My PC password is ${MASK}`);
    expect(maskedText(i, "x")).not.toContain("4821");
    expect(maskedText({ kind: "unlock", then: "" }, "unlock my pc")).toBe("unlock my pc");
  });

  it("the phone page catches the same messages", () => {
    // The page keeps its own copy, so a password typed there never goes to BEV Cloud.
    const src = readFileSync(new URL("../../accounts/src/phone.ts", import.meta.url), "utf8");
    const a = src.indexOf("// ---- pc unlock words");
    const b = src.indexOf("// ---- end pc unlock words");
    expect(a).toBeGreaterThan(0);
    expect(b).toBeGreaterThan(a);
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    const pagePcIntent = new Function(`${src.slice(a, b)}return pcIntent;`)() as (t: string) => PcIntent | null;
    for (const [text, want] of CASES) expect(pagePcIntent(text), text).toEqual(want);
  });
});

describe("unlock replies", () => {
  it("says what to do next", () => {
    expect(unlockReply("unlocked")).toBe("Unlocked your PC.");
    expect(unlockReply("no_helper")).toContain("Unlock from my phone");
    expect(unlockReply("no_password")).toContain("my PC password is");
    expect(unlockReply("something new")).toBe(unlockReply("failed"));
  });
});

describe("unlock and password messages from the phone", () => {
  const now = 1_700_000_000_000;
  const id = "abcdefgh1234";
  it("takes a fresh unlock and drops a stale one", () => {
    expect(acceptFromPhone({ type: "unlock", id, t: now - 5_000 }, now, new Set())).toEqual({ type: "unlock", id, t: now - 5_000 });
    expect(acceptFromPhone({ type: "unlock", id, t: now - 3 * 60_000 }, now, new Set())).toBeNull();
    expect(acceptFromPhone({ type: "unlock", id, t: now }, now, new Set([id]))).toBeNull();
  });
  it("takes a password or a forget, and refuses bad ones", () => {
    expect(acceptFromPhone({ type: "pc_password", id, t: now, value: "4821" }, now, new Set())).toEqual({ type: "pc_password", id, t: now, value: "4821" });
    expect(acceptFromPhone({ type: "pc_password", id, t: now }, now, new Set())).toEqual({ type: "pc_password", id, t: now });
    expect(acceptFromPhone({ type: "pc_password", id, t: now, value: "" }, now, new Set())).toBeNull();
    expect(acceptFromPhone({ type: "pc_password", id, t: now, value: "a\nb" }, now, new Set())).toBeNull();
    expect(acceptFromPhone({ type: "pc_password", id, t: now, value: "x".repeat(257) }, now, new Set())).toBeNull();
    expect(acceptFromPhone({ type: "pc_password", id, t: now, value: 1234 }, now, new Set())).toBeNull();
  });
});
