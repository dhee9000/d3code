import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Command from "effect/cli/Command";
import * as GlobalFlag from "effect/cli/GlobalFlag";

import packageJson from "../package.json" with { type: "json" };
import { projectLocationFlags, resolveCliAuthConfig } from "./cli/config.ts";
import * as ServiceCli from "./cli/service.ts";
import * as BootService from "./cloud/bootService.ts";
import * as ServerConfig from "./config.ts";

/**
 * A flavor's service runs the installed app's server, so a new app build leaves the service on a
 * runtime whose version no longer matches the code it starts. Only this home's installed service
 * moves; one that was removed stays removed.
 */
export const serviceNeedsRefresh = (
  status: Pick<BootService.BootServiceStatus, "installed" | "installedVersion" | "otherBaseDir">,
  appVersion: string,
) =>
  status.installed && status.otherBaseDir === undefined && status.installedVersion !== appVersion;

/** Run by the desktop app when it starts on a version its background service is not on. */
export const serviceRefreshCommand = Command.make("__service-refresh", projectLocationFlags).pipe(
  Command.unlisted,
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const config = yield* resolveCliAuthConfig(flags, yield* GlobalFlag.LogLevel);
      yield* Effect.gen(function* () {
        const service = yield* BootService.BootService;
        if (!serviceNeedsRefresh(yield* service.status, packageJson.version)) return;
        // The app is the only runtime a flavor has, so an older app build moves the service back.
        const plan = yield* service.install({ allowDowngrade: true });
        yield* Console.log(`Service moved to ${packageJson.version}\nLog: ${plan.logPath}`);
      }).pipe(Effect.provide(Layer.merge(ServiceCli.layer(config), ServerConfig.layer(config))));
    }),
  ),
);
