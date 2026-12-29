import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ThreadBoardPlacement } from "@t3tools/contracts/threadBoard";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { orchestrationEnvironment } from "../state/orchestration";
import { environmentPresentations, environmentSummaries } from "../state/presentation";
import { threadEnvironment } from "../state/threads";

export interface BoardFeed {
  /** Placements from every environment that keeps a board, by scoped thread key. */
  readonly placements: ReadonlyMap<string, ThreadBoardPlacement>;
  /** Environments whose board has answered, each with whether it has a Jev key. */
  readonly jevConfigured: ReadonlyMap<EnvironmentId, boolean>;
}

/**
 * Every connected environment's board, joined. Mounting this is what holds the subscriptions
 * open, and a server places finished turns only while one is, so read it only from the board.
 */
export const boardFeedAtom = Atom.make((get): BoardFeed => {
  const configs = get(environmentPresentations.serverConfigsAtom);
  const placements = new Map<string, ThreadBoardPlacement>();
  const jevConfigured = new Map<EnvironmentId, boolean>();
  for (const environmentId of get(environmentSummaries.connectedEnvironmentIdsAtom)) {
    if (configs.get(environmentId)?.environment.capabilities.threadBoard !== true) continue;
    // Placing a finished turn spends the owner's key, under the grant a status summary needs.
    if (!get(threadEnvironment.statusSummary.permissionAtom(environmentId))) continue;
    const view = AsyncResult.getOrElse(
      get(orchestrationEnvironment.v2.threadBoard({ environmentId, input: {} })),
      () => null,
    );
    if (view === null) continue;
    jevConfigured.set(environmentId, view.jevConfigured);
    for (const placement of view.placements.values()) {
      placements.set(scopedThreadKey(scopeThreadRef(environmentId, placement.threadId)), placement);
    }
  }
  return { placements, jevConfigured };
}).pipe(Atom.withLabel("web-board-feed"));
