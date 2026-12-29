import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";

import { selectHomeEnvironmentId } from "./selectHomeEnvironment";

const local = EnvironmentId.make("local");
const first = EnvironmentId.make("first");
const second = EnvironmentId.make("second");

function select(localEnvironmentId: EnvironmentId | null, homes: ReadonlyArray<EnvironmentId>) {
  return selectHomeEnvironmentId({
    localEnvironmentId,
    savedEnvironmentIds: [first, local, second],
    isHome: (environmentId) => homes.includes(environmentId),
  });
}

it("prefers this computer's environment over an earlier saved home", () => {
  expect(select(local, [first, local, second])).toBe(local);
});

it("takes the first saved home when this computer's environment is not one", () => {
  expect(select(local, [second, first])).toBe(first);
  expect(select(null, [second])).toBe(second);
});

it("has no home among official servers", () => {
  expect(select(local, [])).toBeNull();
});
