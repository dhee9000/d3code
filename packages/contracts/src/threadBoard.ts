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

/** The kind of work a thread's current turn is, as the decision model reads it. */
export const ThreadBoardActivity = Schema.Literals([
  "writing_code",
  "designing",
  "architecting",
  "triaging",
  "testing",
  "deploying",
  "building",
  "reviewing",
  "researching",
  "documenting",
  "unclear",
]);
export type ThreadBoardActivity = typeof ThreadBoardActivity.Type;

export const THREAD_BOARD_ACTIVITIES: ReadonlyArray<ThreadBoardActivity> =
  ThreadBoardActivity.literals;

/** The part of a product the work touches. */
export const ThreadBoardDomain = Schema.Literals([
  "frontend",
  "backend",
  "mobile",
  "infrastructure",
  "data",
  "docs",
  "tooling",
  "unclear",
]);
export type ThreadBoardDomain = typeof ThreadBoardDomain.Type;

export const THREAD_BOARD_DOMAINS: ReadonlyArray<ThreadBoardDomain> = ThreadBoardDomain.literals;

export const THREAD_BOARD_MAX_LANGUAGES = 3;

export const ThreadBoardPlacement = Schema.Struct({
  threadId: ThreadId,
  column: ThreadBoardColumn,
  /** `jev` when the decision model read the thread's last turn; `status` when its state alone decided. */
  source: Schema.Literals(["status", "jev"]),
  /** Absent until the decision model has read the turn, and on servers without a Jev key. */
  activity: Schema.optional(ThreadBoardActivity),
  domain: Schema.optional(ThreadBoardDomain),
  /** Display names of the languages in the files the thread touched, most touched first. No model reads these. */
  languages: Schema.optional(
    Schema.Array(Schema.String).check(Schema.isMaxLength(THREAD_BOARD_MAX_LANGUAGES)),
  ),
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
