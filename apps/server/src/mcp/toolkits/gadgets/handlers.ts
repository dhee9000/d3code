import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Effect from "effect/Effect";

import * as GadgetService from "../../../gadget/GadgetService.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { GadgetsToolkit } from "./tools.ts";

export const layer = McpToolAccess.toLayer(GadgetsToolkit, {
  t3_gadget_list: McpToolAccess.reads(() =>
    Effect.gen(function* () {
      const gadgets = yield* GadgetService.GadgetService;
      return {
        gadgets: yield* gadgets.list.pipe(
          Effect.map((list) =>
            list.map(({ settings: _settings, caps: _caps, ...gadget }) => gadget),
          ),
          Effect.mapError(
            (error) =>
              new OrchestratorMcpFailure({ code: "orchestration_error", message: error.message }),
          ),
        ),
      };
    }),
  ),
});
