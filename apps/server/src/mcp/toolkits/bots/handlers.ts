import type { BotError } from "@t3tools/contracts/bots";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Effect from "effect/Effect";

import * as BotStore from "../../../bots/BotStore.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { BotsToolkit } from "./tools.ts";

const failure = (error: BotError) =>
  new OrchestratorMcpFailure({
    code: error.reason === "storage" ? "orchestration_error" : "invalid_request",
    message: error.message,
  });

export const layer = McpToolAccess.toLayer(BotsToolkit, {
  t3_bot_list: McpToolAccess.reads(() =>
    Effect.gen(function* () {
      const bots = yield* BotStore.BotStore;
      return { bots: yield* bots.list.pipe(Effect.mapError(failure)) };
    }),
  ),
  t3_bot_save: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const bots = yield* BotStore.BotStore;
      // A bot's identity and memory are sent to its main chat as instructions on every turn.
      if (input.id !== undefined) {
        const bot = yield* bots.get(input.id).pipe(Effect.mapError(failure));
        if (bot.mainThreadId !== null)
          yield* McpToolAccess.assertMayInstructThread(bot.mainThreadId);
      }
      return yield* bots.save(input).pipe(Effect.mapError(failure));
    }),
  ),
});
