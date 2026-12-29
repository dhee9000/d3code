import { THREAD_BOARD_MAX_LANGUAGES } from "@t3tools/contracts/threadBoard";

const LANGUAGE_EXTENSIONS: Readonly<Record<string, ReadonlyArray<string>>> = {
  TypeScript: ["ts", "tsx", "mts", "cts"],
  JavaScript: ["js", "jsx", "mjs", "cjs"],
  Python: ["py", "pyi"],
  Rust: ["rs"],
  Go: ["go"],
  Swift: ["swift"],
  Kotlin: ["kt", "kts"],
  Java: ["java"],
  C: ["c", "h"],
  "C++": ["cc", "cpp", "cxx", "hpp", "hh"],
  "C#": ["cs"],
  "Objective-C": ["m", "mm"],
  Ruby: ["rb"],
  PHP: ["php"],
  Dart: ["dart"],
  Elixir: ["ex", "exs"],
  Scala: ["scala"],
  Lua: ["lua"],
  Zig: ["zig"],
  Vue: ["vue"],
  Svelte: ["svelte"],
  Astro: ["astro"],
  CSS: ["css", "scss", "sass", "less"],
  HTML: ["html", "htm"],
  SQL: ["sql"],
  GraphQL: ["graphql", "gql"],
  Shell: ["sh", "bash", "zsh", "fish"],
  Markdown: ["md", "mdx"],
  JSON: ["json", "jsonc", "json5"],
  YAML: ["yml", "yaml"],
  TOML: ["toml"],
  Terraform: ["tf"],
  Nix: ["nix"],
};

const LANGUAGE_BY_EXTENSION: ReadonlyMap<string, string> = new Map(
  Object.entries(LANGUAGE_EXTENSIONS).flatMap(([language, extensions]) =>
    extensions.map((extension) => [extension, language] as const),
  ),
);

const LANGUAGE_BY_FILE_NAME: ReadonlyMap<string, string> = new Map([
  ["dockerfile", "Docker"],
  ["makefile", "Make"],
]);

function languageOfPath(path: string): string | undefined {
  const name = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
  const dot = name.lastIndexOf(".");
  // A leading dot names a hidden file, not an extension.
  return dot > 0 ? LANGUAGE_BY_EXTENSION.get(name.slice(dot + 1)) : LANGUAGE_BY_FILE_NAME.get(name);
}

/** Display names of the languages among `paths`, most files first; paths in no known language are skipped. */
export function languagesOfPaths(paths: Iterable<string>): ReadonlyArray<string> {
  const counts = new Map<string, number>();
  // Each file counts once, however many times the thread changed it.
  for (const path of new Set(paths)) {
    const language = languageOfPath(path);
    if (language !== undefined) counts.set(language, (counts.get(language) ?? 0) + 1);
  }
  return [...counts]
    .toSorted(
      ([leftName, left], [rightName, right]) => right - left || leftName.localeCompare(rightName),
    )
    .slice(0, THREAD_BOARD_MAX_LANGUAGES)
    .map(([language]) => language);
}
