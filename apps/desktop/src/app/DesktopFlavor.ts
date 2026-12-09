import { resolveAppFlavor } from "@t3tools/shared/appFlavor";

declare const __T3CODE_APP_FLAVOR__: string | undefined;

// The bundler replaces the constant; unbundled runs (tests) are the official flavor.
export const desktopFlavor = resolveAppFlavor(
  typeof __T3CODE_APP_FLAVOR__ === "undefined" ? undefined : __T3CODE_APP_FLAVOR__,
);
