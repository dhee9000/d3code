import { describe, expect, it } from "vite-plus/test";

import { resolveInputDevice } from "./inputDevice";

describe("resolveInputDevice", () => {
  it("keeps the controller UI through the controller's own replayed keys", () => {
    expect(resolveInputDevice("controller", { kind: "key", trusted: false })).toBe("controller");
    expect(resolveInputDevice("controller", { kind: "key", trusted: true })).toBe("pointer");
  });

  it("ignores a pointer the page moved under, but not one the hand moved", () => {
    expect(resolveInputDevice("controller", { kind: "move", trusted: true, distance: 0 })).toBe(
      "controller",
    );
    expect(resolveInputDevice("controller", { kind: "move", trusted: true, distance: 40 })).toBe(
      "pointer",
    );
  });
});
