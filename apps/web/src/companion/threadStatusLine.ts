import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

import { useServerConfigs } from "../state/entities";
import { orchestrationEnvironment } from "../state/orchestration";
import { useEnvironmentQueryData } from "../state/query";
import { threadEnvironment } from "../state/threads";

/**
 * The server's running one-or-two sentence account of what a thread is doing, when it has one.
 * Holding this mounted is what makes the server keep the summary current, so it asks only for
 * threads that have run and are not archived.
 */
export function useThreadStatusLine(thread: EnvironmentThreadShell | null): string | null {
  const configs = useServerConfigs();
  // The stream spends the same model the on-demand summary does, under the same grant.
  const permitted = useAtomValue(
    threadEnvironment.statusSummary.permissionAtom(thread?.environmentId ?? null),
  );
  const wanted =
    thread !== null &&
    permitted &&
    thread.latestRun !== null &&
    thread.archivedAt === null &&
    // An official T3 Code server has no such stream; asking would fail on every card.
    configs.get(thread.environmentId)?.environment.capabilities.threadStatusSummaryStream === true;
  const summary = useEnvironmentQueryData(
    wanted
      ? orchestrationEnvironment.v2.statusSummary({
          environmentId: thread.environmentId,
          input: { threadId: thread.id },
        })
      : null,
  );
  return summary?.summary ?? null;
}
