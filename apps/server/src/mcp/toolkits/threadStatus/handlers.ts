import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Effect from "effect/Effect";

import * as ThreadStatusSummaryService from "../../../orchestration-v2/ThreadStatusSummaryService.ts";
import { assertNotLinked } from "../../linkOrigin.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { readCaller } from "../../threadAccess.ts";
import { ThreadStatusToolkit } from "./tools.ts";

const handlers = {
  // Spends this environment's text generation model on the thread, so not for read-only clients.
  t3_thread_status: McpToolAccess.writesThreads(
    (input) => (input.environmentId === undefined ? [input.threadId] : []),
    (input) =>
      Effect.gen(function* () {
        if (input.environmentId !== undefined) {
          // As for a forwarded tool: work a link started here goes no further through these links.
          yield* assertNotLinked(yield* readCaller(), "use this environment's links");
        }
        const summaries = yield* ThreadStatusSummaryService.ThreadStatusSummaryService;
        return yield* summaries
          .summarize({ environmentId: input.environmentId, threadId: input.threadId })
          .pipe(
            Effect.mapError(
              (error) =>
                new OrchestratorMcpFailure({ code: "orchestration_error", message: error.message }),
            ),
          );
      }),
  ),
} satisfies McpToolAccess.Handlers<typeof ThreadStatusToolkit.tools>;

export const layer = McpToolAccess.toLayer(ThreadStatusToolkit, handlers);
