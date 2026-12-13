// oxlint-disable effecttsgo/node-builtin-import -- A synchronous packaging step that rewrites staged files on disk.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { AppFlavor } from "@t3tools/shared/appFlavor";

const TEXT_FILE = /\.(?:[cm]?js|html|svg|webmanifest)$/u;

/**
 * Renames the product and its terminal command in built text. The source keeps the official
 * wording, whose hash keys every translation, so a flavor is renamed after bundling instead.
 */
export function flavorBrandText(text: string, flavor: AppFlavor): string {
  return (
    text
      .replaceAll("T3 Code", flavor.baseName)
      // A command quoted in copy: `t3 serve`, `t3`.
      .replace(/`t3(?=[ `])/gu, `\`${flavor.cliName}`)
  );
}

/** Rewrites every script and page under `directory` in place and returns how many changed. */
export function applyFlavorBrandText(directory: string, flavor: AppFlavor): number {
  let changed = 0;
  for (const entry of NodeFS.readdirSync(directory, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile() || !TEXT_FILE.test(entry.name)) continue;
    const file = NodePath.join(entry.parentPath, entry.name);
    const text = NodeFS.readFileSync(file, "utf8");
    const branded = flavorBrandText(text, flavor);
    if (branded === text) continue;
    NodeFS.writeFileSync(file, branded);
    changed += 1;
  }
  return changed;
}
