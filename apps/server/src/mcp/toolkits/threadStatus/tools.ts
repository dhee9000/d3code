import {
  OrchestratorMcpFailure,
  OrchestratorMcpThreadStatusInput,
  OrchestratorMcpThreadStatusResult,
} from "@t3tools/contracts/orchestratorMcp";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ThreadStatusSummaryService from "../../../orchestration-v2/ThreadStatusSummaryService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const ThreadStatusTool = Tool.make("t3_thread_status", {
  description:
    "What a thread is doing right now, in one or two plain sentences fit to be read aloud: `phase`, `title`, `summary`, and the pending approval or question as `pendingRequest`. Runs a small model; for the transcript use `t3_thread_read`.",
  parameters: OrchestratorMcpThreadStatusInput,
  success: OrchestratorMcpThreadStatusResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    ThreadStatusSummaryService.ThreadStatusSummaryService,
  ],
})
  .annotate(Tool.Title, "Summarize a T3 thread's status")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

export const ThreadStatusToolkit = Toolkit.make(ThreadStatusTool);
