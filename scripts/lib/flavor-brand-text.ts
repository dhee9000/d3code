// oxlint-disable effecttsgo/node-builtin-import -- A synchronous packaging step that rewrites staged files on disk.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { AppFlavor } from "@t3tools/shared/appFlavor";

const TEXT_FILE = /\.(?:[cm]?js|html|svg|webmanifest)$/u;

const LETTER_T = "M33.4509 93V47.56H15.5309V37H64.3309V47.56H46.4109V93H33.4509Z";
// Each flavor's first letter as drawn in apps/web/src/components/T3Wordmark.tsx.
const FLAVOR_LETTERS: Readonly<Record<string, string>> = {
  d3: "M17 37H38.5C53.5 37 63 48 63 65C63 82 53.5 93 38.5 93H17V37ZM29.96 47.56V82.44H37.8C45.6 82.44 50 76.2 50 65C50 53.8 45.6 47.56 37.8 47.56H29.96Z",
};

/**
 * Renames the product, its mark and its terminal command in built text. The source keeps the official
 * wording, whose hash keys every translation, so a flavor is renamed after bundling instead.
 */
export function flavorBrandText(text: string, flavor: AppFlavor): string {
  return (
    text
      .replaceAll("T3 Code", flavor.baseName)
      .replaceAll(LETTER_T, FLAVOR_LETTERS[flavor.id] ?? LETTER_T)
      // A command with arguments, `t3 serve`, is only ever copy or a label, wherever it sits.
      .replaceAll("`t3 ", `\`${flavor.cliName} `)
      // A bare `t3` is also code in minified output (`id:\`t3\``, `owner:\`t3\``), so it is renamed only
      // where copy puts one: after space, quote, tag, bracket or CJK punctuation, as a compiled
      // translation's code span (`c:`), or as a JSX child. Code naming this app's command uses
      // `buildAppFlavor.cliName` instead.
      .replace(/(?<=[\s\\>"'(、。「（]|\bc:|\bchildren:)`t3`/gu, `\`${flavor.cliName}\``)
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
