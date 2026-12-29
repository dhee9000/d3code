import { Gadget } from "@t3tools/contracts/gadget";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

import * as GadgetService from "../../../gadget/GadgetService.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

// An agent asks which gadgets exist and are connected; how each one is tuned is its owner's business.
const ListedGadget = Gadget.mapFields(Struct.omit(["settings", "caps"]));

export const GadgetsToolkit = Toolkit.make(
  Tool.make("t3_gadget_list", {
    description:
      "List the user's companion gadgets: small paired devices that show thread status and answer approvals. Empty `projectIds` follows every project.",
    success: Schema.Struct({ gadgets: Schema.Array(ListedGadget) }),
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
