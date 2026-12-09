import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as ThreadStatusSummaryService from "../../../orchestration-v2/ThreadStatusSummaryService.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { ThreadStatusToolkit } from "./tools.ts";

const handlers = {
  // Spends this environment's text generation model on the thread, so not for read-only clients.
  t3_thread_status: McpToolAccess.writesThreads(
    (input) => [input.threadId],
    (input) =>
      Effect.gen(function* () {
        const summaries = yield* ThreadStatusSummaryService.ThreadStatusSummaryService;
        return yield* summaries
          .summarize(input.threadId)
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
