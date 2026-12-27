import { BotId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import { Bot, BotError, type BotSaveInput } from "@t3tools/contracts/bots";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { fromJsonStringPretty } from "@t3tools/shared/schemaJson";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../config.ts";

/** Bots on disk, one JSON file each, so a bot can be read, backed up or edited without the app. */
export class BotStore extends Context.Service<
  BotStore,
  {
    readonly list: Effect.Effect<ReadonlyArray<Bot>, BotError>;
    readonly get: (id: BotId) => Effect.Effect<Bot, BotError>;
    readonly save: (input: BotSaveInput) => Effect.Effect<Bot, BotError>;
    readonly setMainThread: (id: BotId, threadId: ThreadId | null) => Effect.Effect<Bot, BotError>;
    readonly remove: (id: BotId) => Effect.Effect<void, BotError>;
    /** The bot whose main chat this thread is. */
    readonly forThread: (threadId: ThreadId) => Effect.Effect<Option.Option<Bot>, BotError>;
  }
>()("t3/bots/BotStore") {}

const BotJson = fromJsonStringPretty(Bot);
const decodeBot = Schema.decodeUnknownOption(BotJson);
const encodeBot = Schema.encodeEffect(BotJson);

const storage = (message: string) => (cause: unknown) =>
  Effect.logWarning(message, { cause }).pipe(
    Effect.andThen(Effect.fail(new BotError({ reason: "storage", message }))),
  );

/** What a bot's thread is told on every turn. Arrives as quoted context, so it states its source. */
function botPromptContext(bot: Bot): string {
  return [
    `The user set this thread up as the main chat of their bot "${bot.name}" (bot id ${bot.id}). Act as this bot.`,
    bot.description.trim() === "" ? undefined : `What it is for: ${bot.description.trim()}`,
    `## Identity and instructions\n${bot.identity.trim() || "(none written yet)"}`,
    `## Memory\n${bot.memory.trim() || "(empty)"}`,
    `When you learn something worth keeping across conversations (a preference, a decision, a recurring step), call the t3_bot_save tool with id "${bot.id}" and the complete new memory text; it replaces the old text. Keep memory short and current, and never store secrets in it.`,
  ]
    .filter((part): part is string => part !== undefined)
    .join("\n\n");
}

/** A bot's context as provider turns send it; a failed read sends none. */
export const appContextForThread = Effect.fn("BotStore.appContextForThread")(function* (
  store: BotStore["Service"],
  threadId: ThreadId,
) {
  const bot = yield* store.forThread(threadId).pipe(Effect.orElseSucceed(() => Option.none<Bot>()));
  return Option.isNone(bot)
    ? []
    : [
        {
          key: `bot_${bot.value.id.replace(/[^\w.-]/g, "_")}`,
          text: botPromptContext(bot.value),
          updatedAt: bot.value.updatedAt,
        },
      ];
});

export const layer = Layer.effect(
  BotStore,
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const platform = yield* HostProcess.Platform;
    const random = yield* SecureRandom.SecureRandom;
    const directory = path.join(config.stateDir, "bots");
    const writes = yield* Semaphore.make(1);
    // Every turn of every thread asks whether it belongs to a bot; the files change rarely.
    let cache: ReadonlyArray<Bot> | null = null;
    // A read that began before a write must not put what it read back into the cache.
    let generation = 0;

    const filePath = (id: BotId) => path.join(directory, `${id}.json`);

    const load = Effect.fn("BotStore.load")(
      function* () {
        if (cache !== null) return cache;
        const started = generation;
        const bots: Array<Bot> = [];
        if (!(yield* fs.exists(directory))) return started === generation ? (cache = bots) : bots;
        for (const name of yield* fs.readDirectory(directory)) {
          if (!name.endsWith(".json")) continue;
          const text = yield* fs.readFileString(path.join(directory, name)).pipe(Effect.option);
          const bot = Option.flatMap(text, decodeBot);
          // Saves and deletes find a bot's file by its id, so a file under another name is not one.
          if (Option.isSome(bot) && name === `${bot.value.id}.json`) bots.push(bot.value);
          else yield* Effect.logWarning("Skipped an unreadable bot file.", { name });
        }
        bots.sort((left, right) => left.createdAt.localeCompare(right.createdAt));
        return started === generation ? (cache = bots) : bots;
      },
      Effect.catch(storage("Could not read the bots.")),
    );

    const get: BotStore["Service"]["get"] = Effect.fn("BotStore.get")(function* (id) {
      const bot = (yield* load()).find((candidate) => candidate.id === id);
      if (bot === undefined) {
        return yield* new BotError({ reason: "not_found", message: `No bot has the id ${id}.` });
      }
      return bot;
    });

    const write = Effect.fn("BotStore.write")(function* (bot: Bot) {
      yield* encodeBot(bot).pipe(
        Effect.flatMap((contents) =>
          writeFileStringAtomically({ filePath: filePath(bot.id), contents }),
        ),
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path),
        Effect.provideService(HostProcess.Platform, platform),
        Effect.catch(storage("Could not save the bot.")),
      );
      generation += 1;
      cache = null;
      return bot;
    });

    const save: BotStore["Service"]["save"] = Effect.fn("BotStore.save")(function* (input) {
      const now = DateTime.formatIso(yield* DateTime.now);
      if (input.id !== undefined) {
        const { id: _id, ...changes } = input;
        return yield* write({ ...(yield* get(input.id)), ...changes, updatedAt: now });
      }
      if (input.name === undefined || input.projectId === undefined) {
        return yield* new BotError({
          reason: "invalid",
          message: "A new bot needs a name and a project.",
        });
      }
      return yield* write({
        id: BotId.make(yield* random.uuidV4()),
        name: input.name,
        description: input.description ?? "",
        projectId: input.projectId,
        mainThreadId: null,
        identity: input.identity ?? "",
        memory: input.memory ?? "",
        createdAt: now,
        updatedAt: now,
      });
    }, writes.withPermits(1));

    return BotStore.of({
      list: load(),
      get,
      save,
      setMainThread: Effect.fn("BotStore.setMainThread")(function* (id, threadId) {
        return yield* write({ ...(yield* get(id)), mainThreadId: threadId });
      }, writes.withPermits(1)),
      remove: Effect.fn("BotStore.remove")(function* (id) {
        yield* get(id);
        yield* fs
          .remove(filePath(id), { force: true })
          .pipe(Effect.catch(storage("Could not delete the bot.")));
        generation += 1;
        cache = null;
      }, writes.withPermits(1)),
      forThread: Effect.fn("BotStore.forThread")(function* (threadId) {
        return Option.fromUndefinedOr(
          (yield* load()).find((candidate) => candidate.mainThreadId === threadId),
        );
      }),
    });
  }),
);

export const layerEmpty = Layer.mock(BotStore)({
  list: Effect.succeed([]),
  forThread: () => Effect.succeedNone,
});
