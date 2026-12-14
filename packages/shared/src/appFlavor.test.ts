import { assert, it } from "@effect/vitest";

import { resolveAppFlavor } from "./appFlavor.ts";

it("a flavor shares no install identity with the official app", () => {
  const official = resolveAppFlavor(undefined);
  const flavor = resolveAppFlavor("d3");
  assert.strictEqual(official.id, "t3");
  assert.strictEqual(resolveAppFlavor("  ").id, "t3");
  for (const key of ["appId", "userDataName", "homeDirName", "baseName"] as const) {
    assert.notStrictEqual(flavor[key], official[key], key);
  }
  assert.isFalse(flavor.official);
});

it("rejects a flavor nobody defined, so a typo cannot build the official identity", () => {
  assert.throws(() => resolveAppFlavor("d4"), /Unknown app flavor "d4"/);
});
