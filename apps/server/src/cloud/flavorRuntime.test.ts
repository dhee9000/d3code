// oxlint-disable-next-line effecttsgo/node-builtin-import -- runs the written runtime in a real shell.
import * as NodeChildProcess from "node:child_process";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { resolveAppFlavor } from "@t3tools/shared/appFlavor";
import * as HostProcess from "@t3tools/shared/HostProcess";

import { serviceNeedsRefresh } from "../flavorServiceCli.ts";
import { flavorAppBundleOf, installFlavorRuntime } from "./flavorRuntime.ts";
import { pinnedRuntimePaths, type PinnedRuntimePaths } from "./pinnedRuntime.ts";

const flavor = resolveAppFlavor("d3");
const version = "0.1.16-d3.8";

const makeHarness = Effect.fn("test.make_flavor_runtime_harness")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-flavor-runtime-test-" });
  const baseDir = path.join(root, ".d3");
  const executable = path.join(root, "D3 Code.app", "Contents", "MacOS", "D3 Code");
  const entry = path.join(root, "D3 Code.app/Contents/Resources/app.asar/apps/server/dist/bin.mjs");
  yield* fs.makeDirectory(path.dirname(executable), { recursive: true });
  yield* fs.writeFileString(
    executable,
    '#!/bin/sh\nprintf "%s|" "$ELECTRON_RUN_AS_NODE" "$T3CODE_HOME" "$@"\n',
    { mode: 0o755 },
  );
  const validated: PinnedRuntimePaths[] = [];
  const install = (entryPath = entry) =>
    installFlavorRuntime(
      {
        baseDir,
        version,
        fs,
        path,
        platform: "darwin",
        validate: (paths) => Effect.sync(() => void validated.push(paths)),
      },
      flavor,
    ).pipe(
      Effect.provideService(HostProcess.ExecutablePath, executable),
      Effect.provideService(HostProcess.Arguments, [executable, entryPath, "service", "install"]),
      Effect.provideService(HostProcess.Environment, {}),
    );
  return {
    fs,
    path,
    root,
    baseDir,
    entry,
    install,
    validated,
    paths: pinnedRuntimePaths(path, baseDir, version, "darwin"),
    envPath: path.join(baseDir, "service.env"),
  };
});

it.layer(NodeServices.layer)("flavor runtime", (it) => {
  it.effect("writes a runtime that starts the installed app's server for the launcher", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness();
      const paths = yield* harness.install();

      assert.deepStrictEqual(paths, harness.paths);
      // Checked in a staging directory beside its final place, before it replaces anything.
      assert.deepStrictEqual(
        harness.validated.map((staged) => harness.path.dirname(staged.versionDir)),
        [harness.path.dirname(paths.versionDir)],
      );
      assert.strictEqual(yield* harness.fs.readFileString(paths.sentinelPath), `${version}\n`);
      const run = (args: ReadonlyArray<string>) =>
        NodeChildProcess.execFileSync(paths.entryPath, args, {
          encoding: "utf8",
          env: { PATH: "/usr/bin:/bin" },
        });
      assert.strictEqual(run(["serve"]), `1|${harness.baseDir}|${harness.entry}|serve|`);
      assert.strictEqual(
        run(["__service-launcher"]),
        `1|${harness.baseDir}|${harness.entry}|__service-launcher|`,
      );
      assert.strictEqual(yield* harness.fs.readFileString(harness.envPath), "T3CODE_PORT=3774\n");
    }).pipe(Effect.scoped),
  );

  it.effect("replaces a downloaded runtime and leaves a current one and a chosen port alone", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness();
      const { fs, path, paths } = harness;
      yield* fs.makeDirectory(path.join(paths.versionDir, "node_modules"), { recursive: true });
      yield* fs.writeFileString(paths.entryPath, "the official binary");
      yield* fs.writeFileString(paths.sentinelPath, `${version}\n`);
      yield* fs.makeDirectory(harness.baseDir, { recursive: true });
      yield* fs.writeFileString(harness.envPath, "T3CODE_LAN=false\nT3CODE_PORT=4100");

      yield* harness.install();
      const written = yield* fs.readFileString(paths.entryPath);
      assert.include(written, harness.entry);
      assert.isFalse(yield* fs.exists(path.join(paths.versionDir, "node_modules")));

      const before = yield* fs.stat(paths.entryPath);
      yield* harness.install();
      assert.deepStrictEqual((yield* fs.stat(paths.entryPath)).ino, before.ino);
      assert.deepStrictEqual(yield* fs.readDirectory(path.dirname(paths.versionDir)), [version]);
      assert.strictEqual(
        yield* fs.readFileString(harness.envPath),
        "T3CODE_LAN=false\nT3CODE_PORT=4100",
      );
    }).pipe(Effect.scoped),
  );

  it.effect("refuses a source checkout instead of installing any runtime", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness();
      const error = yield* harness
        .install(harness.path.join(harness.root, "apps/server/src/bin.ts"))
        .pipe(Effect.flip);

      assert.strictEqual(error._tag, "PinnedRuntimeInstallError");
      assert.include(error.message, "locating the installed D3 Code app");
      assert.include(error.message, "`d3` command");
      assert.isFalse(yield* harness.fs.exists(harness.baseDir));
      assert.deepStrictEqual(harness.validated, []);
    }).pipe(Effect.scoped),
  );

  it("only treats a stable app bundle as a runtime", () => {
    const bundle = {
      executable: "/Applications/D3 Code.app/Contents/MacOS/D3 Code",
      entry: "/Applications/D3 Code.app/Contents/Resources/app.asar/apps/server/dist/bin.mjs",
    };
    const from = (overrides: Partial<Parameters<typeof flavorAppBundleOf>[0]>) =>
      flavorAppBundleOf({ platform: "darwin", appImage: undefined, ...bundle, ...overrides });
    assert.deepStrictEqual(from({}), bundle);
    assert.isUndefined(from({ appImage: "/home/d/D3-Code.AppImage" }));
    assert.isUndefined(from({ platform: "win32" }));
    assert.isUndefined(from({ entry: undefined }));
  });

  it("moves only this home's installed service to the app's version", () => {
    const installed = { installed: true, installedVersion: "0.1.16-d3.7" };
    assert.isTrue(serviceNeedsRefresh(installed, version));
    assert.isTrue(serviceNeedsRefresh({ installed: true }, version));
    assert.isFalse(serviceNeedsRefresh({ installed: true, installedVersion: version }, version));
    assert.isFalse(serviceNeedsRefresh({ ...installed, installed: false }, version));
    assert.isFalse(serviceNeedsRefresh({ ...installed, otherBaseDir: "/other/.d3" }, version));
  });
});
