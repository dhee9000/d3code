import {
  isListedThreadLineage,
  type OrchestrationV2StoredEvent,
  type OrchestrationV2ThreadShell,
  type RunId,
  type ThreadBoardColumn,
  ThreadBoardError,
  type ThreadBoardFrame,
  type ThreadBoardPlacement,
  type ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as EventSink from "./EventSink.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";
import { resolveThreadStatusPhase } from "./ThreadStatusSummaryService.ts";
import * as ThreadTurnClassifier from "./ThreadTurnClassifier.ts";

/**
 * Which column of the board each open thread sits in. A thread's state alone places it while it
 * is live; a finished turn is read by the decision model, once per run.
 */
export class ThreadBoardService extends Context.Service<
  ThreadBoardService,
  {
    /**
     * Every open thread's placement, then each change. Threads are watched and the model is asked
     * only while a subscriber holds this open, and all subscribers share one watch.
     */
    readonly watch: Stream.Stream<ThreadBoardFrame, ThreadBoardError>;
  }
>()("t3/orchestration-v2/ThreadBoardService") {}

/** A burst of finished turns, or a board opening on many, must not open a socket for each. */
const MAX_CONCURRENT_DECISIONS = 4;
const MAX_REMEMBERED_DECISIONS = 512;
// Enough recent rows to hold the last exchange without paging a long thread.
const SNAPSHOT_ROW_LIMIT = 30;

type BoardShell = Pick<
  OrchestrationV2ThreadShell,
  | "pendingRuntimeRequest"
  | "activityRunStatus"
  | "status"
  | "lastErrorClass"
  | "latestRunId"
  | "activeRunId"
  | "settledOverride"
>;

/**
 * The column a thread's state alone puts it in. `finished` marks a completed turn: `review` is
 * only where it waits until the decision model has read what the agent said.
 */
export function resolveStatusPlacement(shell: BoardShell): {
  readonly column: ThreadBoardColumn;
  readonly finished: boolean;
} {
  const placed = (column: ThreadBoardColumn) => ({ column, finished: false });
  if (shell.settledOverride === "settled") return placed("done");
  switch (resolveThreadStatusPhase(shell)) {
    case "working":
      return placed("in_progress");
    case "waiting_for_approval":
    case "waiting_for_input":
    case "failed":
    case "limited":
      return placed("needs_you");
    case "completed":
      return { column: "review", finished: shell.latestRunId !== null };
    case "idle":
      return placed("backlog");
  }
}

/** Changes exactly when a thread could belong in another column. */
function boardSignature(shell: BoardShell): string {
  return [
    resolveThreadStatusPhase(shell),
    shell.pendingRuntimeRequest?.id ?? "",
    shell.latestRunId ?? "",
    shell.activeRunId ?? "",
    shell.settledOverride ?? "",
  ].join("\u0000");
}

const isOnBoard = (shell: OrchestrationV2ThreadShell) =>
  shell.archivedAt === null &&
  (shell.deletedAt ?? null) === null &&
  // Subagents, side chats and workflow steps show under their parent, never as their own card.
  isListedThreadLineage(shell.lineage);

const decisionKey = (threadId: ThreadId, runId: RunId) => `${threadId}\u0000${runId}`;

interface BoardEntry {
  readonly placement: ThreadBoardPlacement;
  readonly signature: string;
  /** The finished run still waiting for the decision model, when there is one. */
  readonly undecidedRunId: RunId | null;
}

const BOARD_EVENT_TYPES: ReadonlySet<OrchestrationV2StoredEvent["event"]["type"]> = new Set([
  "thread.created",
  "thread.archived",
  "thread.unarchived",
  "thread.deleted",
  "thread.settled",
  "thread.unsettled",
  "run.created",
  "run.updated",
  "runtime-request.updated",
]);

const make = Effect.gen(function* () {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const eventSink = yield* EventSink.EventSinkV2;
  const classifier = yield* ThreadTurnClassifier.ThreadTurnClassifier;
  const layerScope = yield* Effect.scope;
  const decisions = yield* Semaphore.make(MAX_CONCURRENT_DECISIONS);
  // Every read and write of the board, so a new subscriber's first frame and the changes after it
  // never overlap.
  const boardLock = yield* Semaphore.make(1);
  const wake = yield* Queue.sliding<void>(1);

  const subscribers = new Set<Queue.Queue<ThreadBoardFrame>>();
  const board = new Map<ThreadId, BoardEntry>();
  const dirty = new Set<ThreadId>();
  const deciding = new Set<string>();
  // In memory only: a restart forgets every decision and the next board pays for them again.
  const remembered = new Map<string, ThreadTurnClassifier.FinishedTurnColumn>();
  let jevConfigured = false;
  let watcher: Scope.Closeable | undefined;

  const publish = (frame: Omit<ThreadBoardFrame, "jevConfigured">) =>
    Effect.forEach(subscribers, (queue) => Queue.offer(queue, { ...frame, jevConfigured }), {
      discard: true,
    });

  const entryFor = (shell: OrchestrationV2ThreadShell): BoardEntry => {
    const status = resolveStatusPlacement(shell);
    const runId = status.finished ? shell.latestRunId : null;
    const decided = runId === null ? undefined : remembered.get(decisionKey(shell.id, runId));
    return {
      placement:
        decided === undefined
          ? { threadId: shell.id, column: status.column, source: "status" }
          : { threadId: shell.id, column: decided, source: "jev" },
      signature: boardSignature(shell),
      undecidedRunId: decided === undefined ? runId : null,
    };
  };

  const readFinishedTurn = Effect.fn("ThreadBoardService.readFinishedTurn")(function* (
    threadId: ThreadId,
  ) {
    const { projection } = yield* threads.getThreadSnapshotWindow(threadId, {
      rowLimit: SNAPSHOT_ROW_LIMIT,
    });
    const last = (role: "user" | "assistant") =>
      projection.messages.findLast((message) => message.role === role && !message.streaming)
        ?.text ?? "";
    return {
      title: projection.thread.title,
      lastUserMessage: last("user"),
      lastAssistantMessage: last("assistant"),
    } satisfies ThreadTurnClassifier.FinishedTurn;
  });

  const decide = Effect.fn("ThreadBoardService.decide")(function* (
    threadId: ThreadId,
    runId: RunId,
    signature: string,
  ) {
    const key = decisionKey(threadId, runId);
    const column = yield* decisions.withPermits(1)(
      readFinishedTurn(threadId).pipe(Effect.flatMap(classifier.classify)),
    );
    remembered.set(key, column);
    if (remembered.size > MAX_REMEMBERED_DECISIONS) {
      const oldest = remembered.keys().next();
      if (!oldest.done) remembered.delete(oldest.value);
    }
    yield* boardLock.withPermits(1)(
      Effect.suspend(() => {
        const current = board.get(threadId);
        // The thread moved on while the model read it; its new state has its own placement.
        if (current === undefined || current.signature !== signature) return Effect.void;
        const placement = { threadId, column, source: "jev" } as const;
        board.set(threadId, { placement, signature, undecidedRunId: null });
        return publish({ placements: [placement], removed: [] });
      }),
    );
  });

  /** Asks the model about each finished thread it has not read, without holding the board. */
  const decideUndecided = Effect.fnUntraced(function* (entries: Iterable<BoardEntry>) {
    if (!jevConfigured || watcher === undefined) return;
    for (const entry of entries) {
      const runId = entry.undecidedRunId;
      if (runId === null) continue;
      const threadId = entry.placement.threadId;
      const key = decisionKey(threadId, runId);
      if (deciding.has(key)) continue;
      deciding.add(key);
      yield* decide(threadId, runId, entry.signature).pipe(
        // The thread stays in review; its next finished turn asks again.
        Effect.catchCause((cause) =>
          Effect.logDebug("Could not place a finished thread with Jev.", { threadId, cause }),
        ),
        Effect.ensuring(Effect.sync(() => deciding.delete(key))),
        Effect.forkIn(watcher),
      );
    }
  });

  const replace = Effect.fn("ThreadBoardService.replace")(function* (
    threadIds: ReadonlyArray<ThreadId>,
  ) {
    const snapshot = yield* threads.getShellSnapshot({ threadIds });
    const shells = new Map(snapshot.threads.map((shell) => [shell.id, shell] as const));
    const placements: Array<ThreadBoardPlacement> = [];
    const removed: Array<ThreadId> = [];
    const changed: Array<BoardEntry> = [];
    for (const threadId of threadIds) {
      const shell = shells.get(threadId);
      const current = board.get(threadId);
      if (shell === undefined || !isOnBoard(shell)) {
        if (board.delete(threadId)) removed.push(threadId);
        continue;
      }
      if (current?.signature === boardSignature(shell)) continue;
      const next = entryFor(shell);
      board.set(threadId, next);
      changed.push(next);
      if (
        current?.placement.column !== next.placement.column ||
        current.placement.source !== next.placement.source
      ) {
        placements.push(next.placement);
      }
    }
    if (placements.length > 0 || removed.length > 0) yield* publish({ placements, removed });
    yield* decideUndecided(changed);
  });

  const runWatcher = Effect.fn("ThreadBoardService.runWatcher")(function* () {
    yield* classifier.configuredChanges.pipe(
      Stream.runForEach((configured) =>
        boardLock.withPermits(1)(
          Effect.suspend(() => {
            if (configured === jevConfigured) return Effect.void;
            jevConfigured = configured;
            return publish({ placements: [], removed: [] }).pipe(
              Effect.andThen(decideUndecided([...board.values()])),
            );
          }),
        ),
      ),
      Effect.forkScoped,
    );
    while (true) {
      yield* Queue.take(wake);
      const threadIds = [...dirty];
      dirty.clear();
      if (threadIds.length === 0) continue;
      yield* boardLock
        .withPermits(1)(replace(threadIds))
        .pipe(
          // The next event for these threads places them again.
          Effect.catchCause((cause) =>
            Effect.logWarning("Could not place threads on the board.", {
              threadCount: threadIds.length,
              cause,
            }),
          ),
        );
    }
  });

  /** Fills the board and starts following events. Runs with the board held. */
  const start = Effect.fn("ThreadBoardService.start")(function* () {
    const scope = yield* Scope.fork(layerScope);
    const loaded = yield* Effect.gen(function* () {
      // Read before the snapshot, so nothing committed in between is missed.
      const fromSequence = yield* eventSink.latestSequence();
      const snapshot = yield* threads.getShellSnapshot({ location: "active" });
      return { fromSequence, snapshot };
    }).pipe(Effect.onError(() => Scope.close(scope, Exit.void)));
    jevConfigured = yield* classifier.configured;
    board.clear();
    dirty.clear();
    for (const shell of loaded.snapshot.threads) {
      if (isOnBoard(shell)) board.set(shell.id, entryFor(shell));
    }
    watcher = scope;
    // Runs once per stored event of every thread, deltas included, so it only notes the thread.
    yield* eventSink.stream({ afterSequence: loaded.fromSequence }).pipe(
      Stream.runForEach(({ event }) =>
        Effect.suspend(() => {
          if (!BOARD_EVENT_TYPES.has(event.type)) return Effect.void;
          dirty.add(event.threadId);
          return Queue.offer(wake, undefined);
        }),
      ),
      Effect.catchCause((cause) =>
        Effect.logWarning("Lost the event stream behind the thread board.", { cause }),
      ),
      Effect.forkIn(scope),
    );
    yield* runWatcher().pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("The thread board watcher stopped.", { cause }),
      ),
      Scope.provide(scope),
      Effect.forkIn(scope),
    );
    yield* decideUndecided([...board.values()]);
  });

  const subscribe = Effect.fn("ThreadBoardService.subscribe")(function* () {
    // Unbounded: a frame carries only what moved, so dropping one would leave a card misplaced.
    const queue = yield* Queue.unbounded<ThreadBoardFrame>();
    yield* Effect.acquireRelease(
      boardLock.withPermits(1)(
        Effect.gen(function* () {
          if (watcher === undefined) {
            yield* start().pipe(
              Effect.mapError(
                (cause) => new ThreadBoardError({ message: "Failed to load the threads.", cause }),
              ),
            );
          }
          subscribers.add(queue);
          yield* Queue.offer(queue, {
            placements: [...board.values()].map((entry) => entry.placement),
            removed: [],
            jevConfigured,
          });
        }),
      ),
      () =>
        boardLock.withPermits(1)(
          Effect.suspend(() => {
            subscribers.delete(queue);
            const running = watcher;
            if (subscribers.size > 0 || running === undefined) return Effect.void;
            watcher = undefined;
            board.clear();
            return Scope.close(running, Exit.void);
          }),
        ),
    );
    return Stream.fromQueue(queue);
  });

  return ThreadBoardService.of({ watch: Stream.unwrap(subscribe()) });
});

export const layer = Layer.effect(ThreadBoardService, make);
