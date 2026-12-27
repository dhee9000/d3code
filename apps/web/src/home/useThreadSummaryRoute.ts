import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";

import { useServerConfigs } from "../state/entities";
import { peerLinkEnvironment } from "../state/peerLinks";
import { useEnvironmentQuery } from "../state/query";
import { useHomeEnvironmentId } from "./homeEnvironment";
import { selectThreadSummaryRoute, type ThreadSummaryRoute } from "./threadSummaryRoute";

/** Home's links are read only for a thread whose own environment writes no summaries. */
export function useThreadSummaryRoute(
  thread: { readonly id: ThreadId; readonly environmentId: EnvironmentId } | null,
): ThreadSummaryRoute | null {
  const configs = useServerConfigs();
  const homeEnvironmentId = useHomeEnvironmentId();
  const summarizes = (environmentId: EnvironmentId) =>
    configs.get(environmentId)?.environment.capabilities.threadStatusSummaryStream === true;
  const throughHome =
    thread !== null &&
    homeEnvironmentId !== null &&
    homeEnvironmentId !== thread.environmentId &&
    !summarizes(thread.environmentId) &&
    summarizes(homeEnvironmentId);
  const links = useEnvironmentQuery(
    throughHome ? peerLinkEnvironment.names({ environmentId: homeEnvironmentId, input: {} }) : null,
  );
  if (thread === null) return null;
  return selectThreadSummaryRoute({
    thread,
    summarizes,
    homeEnvironmentId,
    homeLinks: new Set(links.data?.links.map((link) => link.environmentId)),
  });
}
