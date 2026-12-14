import { GadgetListResult, OrchestratorMcpFailure } from "@t3tools/contracts";
import { Tool, Toolkit } from "effect/ai";

import * as GadgetService from "../../../gadget/GadgetService.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

export const GadgetsToolkit = Toolkit.make(
  Tool.make("t3_gadget_list", {
    description:
      "List the user's companion gadgets: small paired devices that show thread status and answer approvals. Empty `projectIds` follows every project.",
    success: GadgetListResult,
    failure: OrchestratorMcpFailure,
    failureMode: "return",
    dependencies: [
      GadgetService.GadgetService,
      McpInvocationContext.McpInvocationContext,
      ThreadManagementService.ThreadManagementService,
    ],
  })
    .annotate(Tool.Title, "List companion gadgets")
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true),
);
