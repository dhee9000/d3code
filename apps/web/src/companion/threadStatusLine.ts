import { useAtomValue } from "@effect/atom-react";
import type { CompanionDisplay } from "@t3tools/contracts/companionDisplay";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

import { useThreadSummaryRoute } from "../home/useThreadSummaryRoute";
import { orchestrationEnvironment } from "../state/orchestration";
import { useEnvironmentQueryData } from "../state/query";
import { threadEnvironment } from "../state/threads";

export interface ThreadStatusLine {
  readonly line: string | null;
  /** The same account as blocks for a screen, when the model laid one out. */
  readonly display: CompanionDisplay | null;
  readonly pendingRequest: string | null;
}

/**
 * The running one-or-two sentence account of what a thread is doing, when a server writes one:
 * the thread's own, else home for an official T3 Code server it is linked to. Holding this
 * mounted is what keeps the summary current, so it asks only for threads that have run and are
 * not archived.
 */
export function useThreadStatusLine(thread: EnvironmentThreadShell | null): ThreadStatusLine {
  const route = useThreadSummaryRoute(thread);
  // The stream spends the same model the on-demand summary does, under the same grant.
  const permitted = useAtomValue(
    threadEnvironment.statusSummary.permissionAtom(route?.rpcEnvironmentId ?? null),
  );
  const wanted =
    thread !== null &&
    route !== null &&
    permitted &&
    thread.latestRun !== null &&
    thread.archivedAt === null;
  const summary = useEnvironmentQueryData(
    wanted
      ? orchestrationEnvironment.v2.statusSummary({
          environmentId: route.rpcEnvironmentId,
          input: route.input,
        })
      : null,
  );
  return {
    line: summary?.summary ?? null,
    display: summary?.display ?? null,
    pendingRequest: summary?.pendingRequest ?? null,
  };
}
