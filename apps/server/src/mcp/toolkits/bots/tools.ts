import { BotListResult, BotSaveInput, Bot } from "@t3tools/contracts/bots";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as BotStore from "../../../bots/BotStore.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    BotStore.BotStore,
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
  ],
};

export const BotsToolkit = Toolkit.make(
  Tool.make("t3_bot_list", {
    ...shared,
    description:
      "List the user's bots: named personas, each with its own instructions (`identity`), `memory`, one project and one main chat thread (`mainThreadId`). To give a bot work, send to its main chat with `t3_thread_send`; to run it on a schedule, use `schedule_task` on that thread.",
    success: BotListResult,
  })
    .annotate(Tool.Title, "List bots")
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true),
  Tool.make("t3_bot_save", {
    ...shared,
    description:
      "Create a bot, or change one by `id`; only the fields you pass change. A new bot needs `name` and `projectId` (see `t3_project_list`) and should get an `identity`: who it is, what it is for, and the steps it follows, written to the bot as instructions. As a bot, call this with your own `id` and the full new `memory` text to remember something; it replaces the old memory. Create a bot only when the user asks for one.",
    parameters: BotSaveInput,
    success: Bot,
  })
    .annotate(Tool.Title, "Create or update a bot")
    .annotate(Tool.Destructive, false),
);
