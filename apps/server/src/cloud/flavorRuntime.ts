import * as NodeUtil from "node:util";

import { type AppFlavor, buildAppFlavor } from "@t3tools/shared/appFlavor";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";

import {
  ensurePinnedRuntimeInstalled,
  PinnedRuntimeInstallError,
  pinnedRuntimePaths,
  type PinnedRuntimePaths,
} from "./pinnedRuntime.ts";
import { SERVICE_ENV_FILE } from "./serviceProtocol.ts";

type RuntimeInstallInput = Parameters<typeof ensurePinnedRuntimeInstalled>[0];

interface FlavorAppBundle {
  readonly executable: string;
  readonly entry: string;
}

const shellWord = (value: string) => `'${value.replaceAll("'", `'"'"'`)}'`;

/**
 * The installed app run as Node on its bundled server, or undefined when this process is anything
 * else. A source checkout has no `app.asar`, and an AppImage mount path changes on every run.
 */
export function flavorAppBundleOf(input: {
  readonly platform: NodeJS.Platform;
  readonly executable: string;
  readonly entry: string | undefined;
  readonly appImage: string | undefined;
}): FlavorAppBundle | undefined {
  if (input.platform === "win32" || input.appImage || input.entry === undefined) return undefined;
  return /[\\/]app\.asar[\\/]/.test(input.entry)
    ? { executable: input.executable, entry: input.entry }
    : undefined;
}

/** Runs the app's bundled server, as the `bin/<cli>` launcher the desktop app installs does. */
const renderFlavorRuntime = (input: {
  readonly bundle: FlavorAppBundle;
  readonly baseDir: string;
  readonly flavor: AppFlavor;
}) =>
  [
    "#!/bin/sh",
    `# Written by ${input.flavor.baseName}: runs the installed app's bundled server as its background service.`,
    `home=${shellWord(input.baseDir)}`,
    'export T3CODE_HOME="${T3CODE_HOME:-$home}"',
    "export ELECTRON_RUN_AS_NODE=1",
    `app=${shellWord(input.bundle.executable)}`,
    'if [ ! -x "$app" ]; then',
    `  echo "${input.flavor.baseName} has moved or been removed. Open the app once to repair its background service." >&2`,
    "  exit 127",
    "fi",
    `exec "$app" ${shellWord(input.bundle.entry)} "$@"`,
    "",
  ].join("\n");

/** A service that moved to another port would strand its clients, or land on the official app's. */
const pinFlavorServicePort = Effect.fn("cloud.flavor_runtime.pin_port")(function* (input: {
  readonly baseDir: string;
  readonly flavor: AppFlavor;
  readonly fs: FileSystem.FileSystem;
  readonly path: Path.Path;
}) {
  const envPath = input.path.join(input.baseDir, SERVICE_ENV_FILE);
  // Only a missing file is empty: any other failed read would overwrite the user's settings.
  const contents = (yield* input.fs.exists(envPath)) ? yield* input.fs.readFileString(envPath) : "";
  if (NodeUtil.parseEnv(contents).T3CODE_PORT !== undefined) return;
  const separator = contents === "" || contents.endsWith("\n") ? "" : "\n";
  yield* input.fs.makeDirectory(input.baseDir, { recursive: true });
  yield* input.fs.writeFileString(
    envPath,
    `${contents}${separator}T3CODE_PORT=${input.flavor.defaultPort}\n`,
  );
});

/**
 * A flavor has no published runtime to download: the official release would serve the flavor's
 * data without the flavor's code. Its runtime is a launcher into the installed app instead, laid
 * out like a pinned runtime so the service launcher starts it unchanged.
 */
export const installFlavorRuntime = Effect.fn("cloud.flavor_runtime.install")(function* (
  input: Pick<RuntimeInstallInput, "baseDir" | "version" | "fs" | "path" | "platform" | "validate">,
  flavor: AppFlavor,
) {
  const { fs, path } = input;
  const failed = (step: string) => (cause: unknown) =>
    new PinnedRuntimeInstallError({ step, cause });
  const bundle = flavorAppBundleOf({
    platform: input.platform,
    executable: yield* HostProcess.ExecutablePath,
    entry: (yield* HostProcess.Arguments)[1],
    appImage: (yield* HostProcess.Environment).APPIMAGE,
  });
  if (bundle === undefined) {
    return yield* new PinnedRuntimeInstallError({
      step: `locating the installed ${flavor.baseName} app. Its background service runs the app's own server, so run this from the \`${flavor.cliName}\` command the installed macOS or Linux app provides, not from a source checkout, an AppImage or Windows`,
    });
  }
  const paths = pinnedRuntimePaths(path, input.baseDir, input.version, input.platform);
  const script = renderFlavorRuntime({ bundle, baseDir: input.baseDir, flavor });
  const [entry, sentinel] = yield* Effect.all([
    fs.readFileString(paths.entryPath).pipe(Effect.orElseSucceed(() => undefined)),
    fs.readFileString(paths.sentinelPath).pipe(Effect.orElseSucceed(() => undefined)),
  ]);
  if (entry !== script || sentinel?.trim() !== input.version) {
    const versionsDir = path.dirname(paths.versionDir);
    yield* fs
      .makeDirectory(versionsDir, { recursive: true })
      .pipe(Effect.mapError(failed("preparing the service runtime directory")));
    const stagingDir = yield* fs
      .makeTempDirectory({ directory: versionsDir, prefix: ".staging-" })
      .pipe(Effect.mapError(failed("preparing the service runtime directory")));
    const staged: PinnedRuntimePaths = {
      versionDir: stagingDir,
      entryPath: path.join(stagingDir, path.basename(paths.entryPath)),
      sentinelPath: path.join(stagingDir, path.basename(paths.sentinelPath)),
    };
    const writing = Effect.mapError(failed("writing the service runtime"));
    // Checked where it is staged, so a runtime that fails leaves the working one in place.
    yield* Effect.gen(function* () {
      yield* fs.writeFileString(staged.entryPath, script, { mode: 0o755 }).pipe(writing);
      yield* input.validate(staged);
      yield* Effect.gen(function* () {
        yield* fs.writeFileString(staged.sentinelPath, `${input.version}\n`);
        yield* fs.remove(paths.versionDir, { recursive: true, force: true });
        yield* fs.rename(stagingDir, paths.versionDir);
      }).pipe(writing);
    }).pipe(
      Effect.ensuring(fs.remove(stagingDir, { recursive: true, force: true }).pipe(Effect.ignore)),
    );
  } else {
    yield* input.validate(paths);
  }
  yield* pinFlavorServicePort({ baseDir: input.baseDir, flavor, fs, path }).pipe(
    Effect.mapError(failed("pinning the service port")),
  );
  return paths;
});

export const ensureServiceRuntime: typeof ensurePinnedRuntimeInstalled = (input) =>
  buildAppFlavor.official
    ? ensurePinnedRuntimeInstalled(input)
    : installFlavorRuntime(input, buildAppFlavor);
