import * as Schema from "effect/Schema";

import { ThreadId } from "./baseSchemas.ts";

/** The board's columns, left to right. */
export const ThreadBoardColumn = Schema.Literals([
  "backlog",
  "in_progress",
  "needs_you",
  "review",
  "done",
]);
export type ThreadBoardColumn = typeof ThreadBoardColumn.Type;

export const THREAD_BOARD_COLUMNS: ReadonlyArray<ThreadBoardColumn> = ThreadBoardColumn.literals;

export const ThreadBoardPlacement = Schema.Struct({
  threadId: ThreadId,
  column: ThreadBoardColumn,
  /** `jev` when the decision model read the thread's last turn; `status` when its state alone decided. */
  source: Schema.Literals(["status", "jev"]),
});
export type ThreadBoardPlacement = typeof ThreadBoardPlacement.Type;

/** The first frame places every open thread; each later one carries only what moved. */
export const ThreadBoardFrame = Schema.Struct({
  placements: Schema.Array(ThreadBoardPlacement),
  /** Threads that left the board: archived, deleted, or no longer visible. */
  removed: Schema.Array(ThreadId),
  /** Whether a Jev key is saved, so the board can say why finished threads are not being sorted. */
  jevConfigured: Schema.Boolean,
});
export type ThreadBoardFrame = typeof ThreadBoardFrame.Type;

export class ThreadBoardError extends Schema.TaggedError<ThreadBoardError>()("ThreadBoardError", {
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}
