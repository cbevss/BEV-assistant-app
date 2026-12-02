import { describe, expect, it, vi } from "vitest";
import { notifyPhone, phoneText, setPhoneNotifier } from "./phoneNotify";

describe("phone notifications", () => {
  it("trims text for a lock screen", () => {
    expect(phoneText("  BEV  ", "Done,\n\nsir.")).toEqual({ title: "BEV", body: "Done, sir." });
    expect(phoneText("", "x").title).toBe("BEV");
    const long = phoneText("t", "word ".repeat(100));
    expect(long.body.length).toBeLessThanOrEqual(240);
    expect(long.body.endsWith("…")).toBe(true);
  });

  it("goes to the phone link only while it's running, and never throws", () => {
    const fn = vi.fn();
    notifyPhone("alert", "a", "b");
    setPhoneNotifier(fn);
    notifyPhone("alert", "Render done", "Blender finished");
    expect(fn).toHaveBeenCalledWith("alert", "Render done", "Blender finished");
    setPhoneNotifier(() => {
      throw new Error("boom");
    });
    expect(() => notifyPhone("reply", "x", "y")).not.toThrow();
    setPhoneNotifier(null);
  });
});
