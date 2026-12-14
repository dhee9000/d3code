import { expect, it } from "vite-plus/test";

import { serviceNeedsRefresh } from "./DesktopFlavorService.ts";

it("asks for a refresh only when a flavor's service is on another app version", () => {
  const refresh = (official: boolean, serviceVersion: string | undefined) =>
    serviceNeedsRefresh({ official, serviceVersion, appVersion: "0.1.16-d3.8" });
  expect(refresh(false, "0.1.16-d3.7")).toBe(true);
  expect(refresh(false, "0.1.17-d3.1")).toBe(true);
  expect(refresh(false, "0.1.16-d3.8")).toBe(false);
  expect(refresh(false, undefined)).toBe(false);
  expect(refresh(true, "0.1.16-d3.7")).toBe(false);
});
