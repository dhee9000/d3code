import type { RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  isListedThreadLineage,
  type OrchestrationV2StoredEvent,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import {
  type ThreadBoardColumn,
  ThreadBoardError,
  type ThreadBoardFrame,
  type ThreadBoardPlacement,
} from "@t3tools/contracts/threadBoard";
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
import { languagesOfPaths } from "./threadBoardLanguages.ts";
import * as ThreadTurnClassifier from "./ThreadTurnClassifier.ts";

/**
 * Which column of the board each open thread sits in, and what kind of work it is. A thread's
 * state alone places it while it is live; the decision model reads a turn once when it starts and
 * once when it finishes.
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
// Enough recent rows to hold the last exchange and the files it touched without paging a long thread.
const SNAPSHOT_ROW_LIMIT = 60;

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

/**
 * How a thread with a run is read: a `running` and a `finished` turn each get one request to the
 * decision model; a `resting` one (waiting on its owner, failed, settled) only has its files looked at.
 */
type ReadingKind = "running" | "finished" | "resting";

interface ReadingJob {
  readonly runId: RunId;
  readonly kind: ReadingKind;
}

const readingKey = (threadId: ThreadId, job: ReadingJob) =>
  `${threadId}\u0000${job.runId}\u0000${job.kind}`;

function readingJobOf(shell: BoardShell): ReadingJob | null {
  const status = resolveStatusPlacement(shell);
  const working = status.column === "in_progress";
  const runId = (working ? shell.activeRunId : null) ?? shell.latestRunId;
  if (runId === null) return null;
  return { runId, kind: status.finished ? "finished" : working ? "running" : "resting" };
}

/** What one look at a thread's turn found. */
interface Reading {
  readonly column?: ThreadTurnClassifier.FinishedTurnColumn;
  readonly activity?: ThreadBoardPlacement["activity"];
  readonly domain?: ThreadBoardPlacement["domain"];
  readonly languages: ReadonlyArray<string>;
  /** Whether the decision model answered; without it only the languages are known. */
  readonly decided: boolean;
}

interface BoardEntry {
  readonly placement: ThreadBoardPlacement;
  readonly signature: string;
  /** The look this state of the thread is still owed, when there is one. */
  readonly pending: ReadingJob | null;
}

const undecided = (languages: ReadonlyArray<string>): Reading => ({ languages, decided: false });

const samePlacement = (left: ThreadBoardPlacement | undefined, right: ThreadBoardPlacement) =>
  left !== undefined &&
  left.column === right.column &&
  left.source === right.source &&
  left.activity === right.activity &&
  left.domain === right.domain &&
  (left.languages ?? []).join("\u0000") === (right.languages ?? []).join("\u0000");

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
  const remembered = new Map<string, Reading>();
  let jevConfigured = false;
  let watcher: Scope.Closeable | undefined;

  const publish = (frame: Omit<ThreadBoardFrame, "jevConfigured">) =>
    Effect.forEach(subscribers, (queue) => Queue.offer(queue, { ...frame, jevConfigured }), {
      discard: true,
    });

  /** `previous` lends its kind of work and languages until this state's own look lands. */
  const entryFor = (shell: OrchestrationV2ThreadShell, previous?: BoardEntry): BoardEntry => {
    const status = resolveStatusPlacement(shell);
    const job = readingJobOf(shell);
    const reading = job === null ? undefined : remembered.get(readingKey(shell.id, job));
    const column = status.finished ? reading?.column : undefined;
    const activity = reading?.activity ?? previous?.placement.activity;
    const domain = reading?.domain ?? previous?.placement.domain;
    const languages = reading?.languages ?? previous?.placement.languages ?? [];
    return {
      placement: {
        threadId: shell.id,
        column: column ?? status.column,
        source: column === undefined ? "status" : "jev",
        ...(activity === undefined ? {} : { activity }),
        ...(domain === undefined ? {} : { domain }),
        ...(languages.length === 0 ? {} : { languages }),
      },
      signature: boardSignature(shell),
      pending:
        job !== null && (reading === undefined || (job.kind !== "resting" && !reading.decided))
          ? job
          : null,
    };
  };

  const read = Effect.fn("ThreadBoardService.read")(function* (
    threadId: ThreadId,
    job: ReadingJob,
    askModel: boolean,
  ) {
    const key = readingKey(threadId, job);
    const reading = yield* decisions.withPermits(1)(
      Effect.gen(function* () {
        const { projection } = yield* threads.getThreadSnapshotWindow(threadId, {
          rowLimit: SNAPSHOT_ROW_LIMIT,
        });
        const languages = languagesOfPaths(
          projection.turnItems.flatMap((item) =>
            item.type === "file_change" ? [item.fileName] : [],
          ),
        );
        if (!askModel || job.kind === "resting") {
          return undecided(languages);
        }
        const last = (role: "user" | "assistant", settled: boolean) =>
          projection.messages.findLast(
            (message) => message.role === role && (!settled || !message.streaming),
          )?.text ?? "";
        return yield* classifier
          .classify({
            kind: job.kind,
            title: projection.thread.title,
            lastUserMessage: last("user", true),
            // A running turn is read from whatever the agent has said so far.
            lastAssistantMessage: last("assistant", job.kind === "finished"),
          })
          .pipe(
            Effect.map((answer): Reading => ({ ...answer, languages, decided: true })),
            // The languages still land; the thread's next turn asks the model again.
            Effect.catchCause((cause) =>
              Effect.logDebug("Jev could not read a thread's turn.", { threadId, cause }).pipe(
                Effect.as(undecided(languages)),
              ),
            ),
          );
      }),
    );
    remembered.set(key, reading);
    if (remembered.size > MAX_REMEMBERED_DECISIONS) {
      const oldest = remembered.keys().next();
      if (!oldest.done) remembered.delete(oldest.value);
    }
    yield* boardLock.withPermits(1)(
      Effect.suspend(() => {
        const current = board.get(threadId);
        // The thread moved on while it was read; its new state has its own look.
        if (current?.pending == null || readingKey(threadId, current.pending) !== key) {
          return Effect.void;
        }
        const column = job.kind === "finished" ? reading.column : undefined;
        const activity = reading.activity ?? current.placement.activity;
        const domain = reading.domain ?? current.placement.domain;
        const placement: ThreadBoardPlacement = {
          threadId,
          column: column ?? current.placement.column,
          source: column === undefined ? current.placement.source : "jev",
          ...(activity === undefined ? {} : { activity }),
          ...(domain === undefined ? {} : { domain }),
          ...(reading.languages.length === 0 ? {} : { languages: reading.languages }),
        };
        board.set(threadId, {
          placement,
          signature: current.signature,
          // Without an answer the model is still owed the question, once there is a key.
          pending: reading.decided || job.kind === "resting" ? null : job,
        });
        return samePlacement(current.placement, placement)
          ? Effect.void
          : publish({ placements: [placement], removed: [] });
      }),
    );
  });

  /** Starts the look each thread is owed, without holding the board. */
  const decideUndecided = Effect.fnUntraced(function* (entries: Iterable<BoardEntry>) {
    if (watcher === undefined) return;
    for (const entry of entries) {
      const job = entry.pending;
      if (job === null) continue;
      const threadId = entry.placement.threadId;
      const key = readingKey(threadId, job);
      const askModel = jevConfigured && job.kind !== "resting";
      // Its files are already known, and there is no model to ask about the rest.
      if (deciding.has(key) || (remembered.has(key) && !askModel)) continue;
      deciding.add(key);
      yield* read(threadId, job, askModel).pipe(
        Effect.catchCause((cause) =>
          Effect.logDebug("Could not read a thread for the board.", { threadId, cause }),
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
      const next = entryFor(shell, current);
      board.set(threadId, next);
      changed.push(next);
      if (!samePlacement(current?.placement, next.placement)) placements.push(next.placement);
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
