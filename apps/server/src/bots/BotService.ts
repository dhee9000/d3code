import { CommandId } from "@t3tools/contracts/baseSchemas";
import { BotError, type BotOpenChatInput, type BotOpenChatResult } from "@t3tools/contracts/bots";
import { DEFAULT_PROVIDER_INTERACTION_MODE } from "@t3tools/contracts/providerPolicy";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as BotStore from "./BotStore.ts";

/** Gives a bot its main chat: the one long-lived thread it is talked to and scheduled in. */
export class BotService extends Context.Service<
  BotService,
  {
    /** Returns the bot's main chat, starting it when the bot has none or it no longer exists. */
    readonly openChat: (input: BotOpenChatInput) => Effect.Effect<BotOpenChatResult, BotError>;
  }
>()("t3/bots/BotService") {}

const launchFailed = (message: string) => (cause: unknown) =>
  Effect.logWarning(message, { cause }).pipe(
    Effect.andThen(Effect.fail(new BotError({ reason: "launch", message }))),
  );

export const layer = Layer.effect(
  BotService,
  Effect.gen(function* () {
    const bots = yield* BotStore.BotStore;
    const threadLaunch = yield* ThreadLaunchService.ThreadLaunchService;
    const threads = yield* ThreadManagementService.ThreadManagementService;
    const projects = yield* ProjectStore.ProjectStoreV2;
    const serverSettings = yield* ServerSettings.ServerSettingsService;
    const random = yield* SecureRandom.SecureRandom;

    return BotService.of({
      openChat: Effect.fn("BotService.openChat")(function* (input) {
        const id = input.id;
        const bot = yield* bots.get(id);
        if (bot.mainThreadId !== null) {
          const shell = yield* threads
            .getThreadShell(bot.mainThreadId)
            .pipe(Effect.catch(launchFailed("Could not read the bot's main chat.")));
          if (shell !== null && shell.archivedAt === null && shell.deletedAt === null) {
            return { threadId: bot.mainThreadId, created: false };
          }
        }
        const project = Option.getOrNull(
          yield* projects
            .get(bot.projectId)
            .pipe(Effect.catch(launchFailed("Could not read the bot's project."))),
        );
        if (project === null) {
          return yield* new BotError({
            reason: "invalid",
            message: "This bot's project no longer exists. Give it another project.",
          });
        }
        const settings = yield* serverSettings.getSettings.pipe(
          Effect.catch(launchFailed("Could not read settings for the bot's main chat.")),
        );
        const projectSettings = resolveProjectSettings(settings, bot.projectId, project).settings;
        const modelSelection =
          projectSettings.defaultModelSelection ??
          settings.defaultModelSelection ??
          input.fallbackModelSelection;
        if (modelSelection === null || modelSelection === undefined) {
          return yield* new BotError({
            reason: "invalid",
            message: "Choose a default model in Settings before opening a bot's chat.",
          });
        }
        const launched = yield* threadLaunch
          .launch({
            commandId: CommandId.make(yield* random.uuidV4()),
            projectId: bot.projectId,
            title: bot.name,
            titleRenamed: true,
            modelSelection,
            runtimeMode: projectSettings.defaultRuntimeMode,
            interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
            workspaceStrategy: { type: "root" },
            createdBy: "user",
            creationSource: "server",
          })
          .pipe(Effect.catch(launchFailed("Could not start the bot's main chat.")));
        yield* bots.setMainThread(id, launched.threadId);
        return { threadId: launched.threadId, created: true };
      }),
    });
  }),
);
