import * as Schema from "effect/Schema";

import { ThreadId } from "./baseSchemas.ts";

/** What the thread is doing right now, coarse enough to say aloud or show from across a room. */
export const ThreadStatusPhase = Schema.Literals([
  "idle",
  "working",
  "waiting_for_approval",
  "waiting_for_input",
  "completed",
  "failed",
  "limited",
]);
export type ThreadStatusPhase = typeof ThreadStatusPhase.Type;

export const ThreadStatusSummaryInput = Schema.Struct({
  threadId: ThreadId,
});
export type ThreadStatusSummaryInput = typeof ThreadStatusSummaryInput.Type;

export const ThreadStatusSummaryResult = Schema.Struct({
  threadId: ThreadId,
  title: Schema.String,
  phase: ThreadStatusPhase,
  /** One or two spoken-register sentences, no markdown. */
  summary: Schema.String,
  /** The pending approval or question in plain words, when the thread is waiting on the user. */
  pendingRequest: Schema.optional(Schema.String),
});
export type ThreadStatusSummaryResult = typeof ThreadStatusSummaryResult.Type;

export class ThreadStatusSummaryError extends Schema.TaggedError<ThreadStatusSummaryError>()(
  "ThreadStatusSummaryError",
  {
    threadId: ThreadId,
    message: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {}
