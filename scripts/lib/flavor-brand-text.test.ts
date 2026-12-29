import { resolveAppFlavor } from "@t3tools/shared/appFlavor";
import { describe, expect, it } from "vite-plus/test";

import { flavorBrandText } from "./flavor-brand-text.ts";

const d3 = resolveAppFlavor("d3");

// Shapes taken from the minified server and web bundles.
describe("flavorBrandText", () => {
  it.each([
    ["English copy", 'Q("Same as `t3`.")', 'Q("Same as `d3`.")'],
    ["a command in copy", "run `t3 serve` there", "run `d3 serve` there"],
    ["a command in parentheses", "(`t3 pair` there)", "(`d3 pair` there)"],
    ["after Japanese punctuation", "含まれていません。`t3` を", "含まれていません。`d3` を"],
    ["a compiled translation's code span", "{t:`code`,i:1,c:`t3`}", "{t:`code`,i:1,c:`d3`}"],
    [
      "a JSX child",
      "{className:`font-mono`,children:`t3`}",
      "{className:`font-mono`,children:`d3`}",
    ],
    [
      "a command anywhere",
      '"8f":`t3 connect url`,x?`t3 pair`:y',
      '"8f":`d3 connect url`,x?`d3 pair`:y',
    ],
  ])("renames %s", (_name, built, renamed) => {
    expect(flavorBrandText(built, d3)).toBe(renamed);
  });

  it.each([
    ["the official flavor's id", "{id:`t3`,baseName:`T3 Code`"],
    ["a credential owner", "binding:{owner:`t3`,key:r}"],
    ["a contract literal", "[`provider`,`t3`]"],
    ["a comparison", "e.owner===`t3`"],
    ["the npm package", "e===void 0?`t3`:`t3@${e}`"],
  ])("leaves %s", (_name, built) => {
    expect(flavorBrandText(built, d3)).toBe(built.replaceAll("T3 Code", d3.baseName));
  });
});
