import type { ThreadBoardFrame, ThreadBoardPlacement, ThreadId } from "@t3tools/contracts";

/** One environment's board as its frames add up. */
export interface ThreadBoardView {
  readonly placements: ReadonlyMap<ThreadId, ThreadBoardPlacement>;
  readonly jevConfigured: boolean;
}

export const EMPTY_THREAD_BOARD: ThreadBoardView = { placements: new Map(), jevConfigured: false };

export function applyThreadBoardFrame(
  view: ThreadBoardView,
  frame: ThreadBoardFrame,
): ThreadBoardView {
  const placements = new Map(view.placements);
  for (const threadId of frame.removed) placements.delete(threadId);
  for (const placement of frame.placements) placements.set(placement.threadId, placement);
  return { placements, jevConfigured: frame.jevConfigured };
}
