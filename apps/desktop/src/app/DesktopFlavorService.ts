import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as DesktopEnvironment from "./DesktopEnvironment.ts";
import { desktopFlavor } from "./DesktopFlavor.ts";
import { makeComponentLogger } from "./DesktopObservability.ts";

const { logInfo, logWarning } = makeComponentLogger("desktop-flavor-service");

const decodeServiceState = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ activeVersion: Schema.String })),
);

/**
 * A flavor's background service runs this app's bundled server through a runtime named for the
 * version that installed it. A newer or older app leaves that runtime refusing to start.
 */
export const serviceNeedsRefresh = (input: {
  readonly official: boolean;
  readonly serviceVersion: string | undefined;
  readonly appVersion: string;
}) =>
  !input.official &&
  input.serviceVersion !== undefined &&
  input.serviceVersion !== input.appVersion;

export const refreshOnStart = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  if (!environment.isPackaged || desktopFlavor.official) return;
  const fs = yield* FileSystem.FileSystem;
  const serviceVersion = yield* fs
    .readFileString(environment.path.join(environment.baseDir, "runtime", "service-state.json"))
    .pipe(
      Effect.flatMap(decodeServiceState),
      Effect.map((state) => state.activeVersion),
      Effect.orElseSucceed(() => undefined),
    );
  const appVersion = environment.appVersion;
  if (!serviceNeedsRefresh({ official: desktopFlavor.official, serviceVersion, appVersion })) {
    return;
  }
  // The CLI owns the service definition and decides whether a service is installed at all.
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const exitCode = yield* Effect.scoped(
    spawner
      .spawn(
        ChildProcess.make(process.execPath, [environment.backendEntryPath, "__service-refresh"], {
          env: { ELECTRON_RUN_AS_NODE: "1", T3CODE_HOME: environment.baseDir },
          extendEnv: true,
          stdin: "ignore",
          stdout: "ignore",
          stderr: "ignore",
        }),
      )
      .pipe(Effect.flatMap((handle) => handle.exitCode)),
  );
  yield* exitCode === 0
    ? logInfo("moved the background service to this app version", { serviceVersion, appVersion })
    : logWarning("could not move the background service to this app version", { exitCode });
}).pipe(
  Effect.catchCause((cause) =>
    logWarning("could not check the background service", { cause: String(cause) }),
  ),
  Effect.withSpan("desktop.flavorService.refreshOnStart"),
);
