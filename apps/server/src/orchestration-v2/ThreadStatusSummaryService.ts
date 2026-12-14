import {
  type OrchestrationV2StoredEvent,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadShell,
  type TextGenerationError,
  type ThreadId,
  type ThreadStatusPhase,
  ThreadStatusSummaryError,
  type ThreadStatusSummaryResult,
} from "@t3tools/contracts";
import { formatThreadTitleContext } from "@t3tools/provider-core/server/threadTitleContext";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as EventSink from "./EventSink.ts";
import * as ProjectStore from "./ProjectStore.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";

/**
 * A short spoken-register account of what a thread is doing and what it needs, for a reader who
 * cannot see the screen: a companion device, a screen reader, or an agent checking on a sibling.
 */
export class ThreadStatusSummaryService extends Context.Service<
  ThreadStatusSummaryService,
  {
    /** Answers from the running summary while it still describes the thread; otherwise asks the model. */
    readonly summarize: (
      threadId: ThreadId,
    ) => Effect.Effect<ThreadStatusSummaryResult, ThreadStatusSummaryError | TextGenerationError>;
    /**
     * The thread's running summary, then each replacement. The model is only asked while a
     * subscriber holds this open, so a server nobody watches makes no calls.
     */
    readonly watch: (
      threadId: ThreadId,
    ) => Stream.Stream<ThreadStatusSummaryResult, ThreadStatusSummaryError>;
  }
>()("t3/orchestration-v2/ThreadStatusSummaryService") {}

/** Lets a run's last writes and a request's follow-up events land before the model is asked. */
const BOUNDARY_SETTLE_MS = 2_000;
/** Soonest a thread is summarized again after a turn or request boundary. */
const BOUNDARY_REFRESH_INTERVAL_MS = 30_000;
/** Soonest a working thread is summarized again when only its steps have moved on. */
const PROGRESS_REFRESH_INTERVAL_MS = 90_000;
/** Each call spawns a provider CLI; a board opening on many threads must not start them all at once. */
const MAX_CONCURRENT_GENERATIONS = 2;
const MAX_REMEMBERED_THREADS = 256;

// Enough recent rows to hold the pending request and the last exchanges without paging a long thread.
const SNAPSHOT_ROW_LIMIT = 60;

export function resolveThreadStatusPhase(
  shell: Pick<
    OrchestrationV2ThreadShell,
    "pendingRuntimeRequest" | "activityRunStatus" | "status" | "lastErrorClass"
  >,
): ThreadStatusPhase {
  const request = shell.pendingRuntimeRequest;
  if (request?.kind === "user_input") return "waiting_for_input";
  if (request !== null && request.kind !== "auth_refresh") return "waiting_for_approval";
  switch (shell.activityRunStatus ?? shell.status) {
    case "preparing":
    case "starting":
    case "running":
    case "waiting":
      return "working";
    case "completed":
      return "completed";
    case "failed":
      return shell.lastErrorClass === "usage_limit" ? "limited" : "failed";
    default:
      return "idle";
  }
}

const STATUS_LABELS: Record<ThreadStatusPhase, string> = {
  idle: "idle, no run in progress",
  working: "working on the current turn",
  waiting_for_approval: "waiting for the owner to approve a request",
  waiting_for_input: "waiting for the owner to answer a question",
  completed: "finished its last turn",
  failed: "the last run failed",
  limited: "stopped by a provider usage limit",
};

const APPROVAL_LABELS: Readonly<Record<string, string>> = {
  command: "run a command",
  "file-read": "read a file",
  "file-change": "change a file",
  "mcp-elicitation": "answer a tool's request",
  permission: "use a permission",
  dynamic_tool_call: "call a tool",
};

const UNRESOLVED_ITEM_STATUSES: ReadonlySet<string> = new Set(["pending", "running", "waiting"]);

/** The pending request flattened to text an owner can answer from, or undefined when nothing waits. */
export function describePendingRequest(
  projection: Pick<OrchestrationV2ThreadProjection, "runtimeRequests" | "turnItems">,
): string | undefined {
  const request = projection.runtimeRequests.find(
    (candidate) => candidate.status === "pending" && candidate.kind !== "auth_refresh",
  );
  if (request === undefined) return undefined;
  if (request.kind === "user_input") {
    const item = projection.turnItems.findLast(
      (candidate) => candidate.type === "user_input_request" && candidate.requestId === request.id,
    );
    if (item?.type !== "user_input_request") return "The agent asked a question.";
    return item.questions
      .map((question) => {
        const options = question.options.map((option) => option.label).join(", ");
        return options.length > 0 ? `${question.question} Options: ${options}.` : question.question;
      })
      .join("\n");
  }
  const item = projection.turnItems.findLast(
    (candidate) => candidate.type === "approval_request" && candidate.requestId === request.id,
  );
  const action = APPROVAL_LABELS[request.kind] ?? "take an action";
  if (item?.type !== "approval_request") return `The agent asked to ${action}.`;
  // A file change has no link to its approval; the ones still open are the ones being asked about.
  const files =
    request.kind === "file-change"
      ? projection.turnItems.flatMap((candidate) =>
          candidate.type === "file_change" && UNRESOLVED_ITEM_STATUSES.has(candidate.status)
            ? [candidate.fileName]
            : [],
        )
      : [];
  return [
    `The agent asked to ${action}.`,
    files.length > 0 ? `Files: ${files.join(", ")}` : item.prompt,
    item.reason === undefined ? undefined : `Reason: ${item.reason}`,
  ]
    .filter((line): line is string => line !== undefined && line.length > 0)
    .join("\n");
}

type SummaryShell = Pick<
  OrchestrationV2ThreadShell,
  | "pendingRuntimeRequest"
  | "activityRunStatus"
  | "status"
  | "lastErrorClass"
  | "latestRunId"
  | "activeRunId"
>;

/** Changes exactly when a turn starts or ends, a request opens or closes, or the phase moves. */
function statusSignature(shell: SummaryShell): string {
  return [
    resolveThreadStatusPhase(shell),
    shell.pendingRuntimeRequest?.id ?? "",
    shell.latestRunId ?? "",
    shell.activeRunId ?? "",
  ].join("\u0000");
}

interface RememberedSummary {
  readonly result: ThreadStatusSummaryResult;
  readonly signature: string;
  /** When the model was asked, so freshness and the refresh interval count from the same moment. */
  readonly askedAt: number;
}

/** A summary of a working thread ages out; any other phase holds until its signature changes. */
function isThreadStatusSummaryFresh(
  remembered: RememberedSummary,
  shell: SummaryShell,
  now: number,
): boolean {
  return (
    remembered.signature === statusSignature(shell) &&
    (remembered.result.phase !== "working" ||
      now - remembered.askedAt < PROGRESS_REFRESH_INTERVAL_MS)
  );
}

interface ThreadEntry {
  latest: RememberedSummary | undefined;
  /** When the model was last asked, whether or not it answered. */
  startedAt: number | undefined;
  /** When the first unsummarized turn or request boundary arrived. */
  boundaryAt: number | undefined;
  /** A step finished since the model was last asked. */
  progressed: boolean;
  lastRunKey: string | undefined;
  lastRequestKey: string | undefined;
  watcher: Scope.Closeable | undefined;
  readonly lock: Semaphore.Semaphore;
  readonly wake: Queue.Queue<void>;
  readonly subscribers: Set<Queue.Queue<ThreadStatusSummaryResult>>;
}

const make = Effect.gen(function* () {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const textGeneration = yield* TextGeneration.TextGeneration;
  const fileSystem = yield* FileSystem.FileSystem;
  const eventSink = yield* EventSink.EventSinkV2;
  const layerScope = yield* Effect.scope;
  const generations = yield* Semaphore.make(MAX_CONCURRENT_GENERATIONS);
  // In memory only: a restart forgets every summary and the next reader pays for a new one.
  const entries = new Map<ThreadId, ThreadEntry>();

  const entryFor = Effect.fnUntraced(function* (threadId: ThreadId) {
    const existing = entries.get(threadId);
    if (existing !== undefined) return existing;
    const entry: ThreadEntry = {
      latest: undefined,
      startedAt: undefined,
      boundaryAt: undefined,
      progressed: false,
      lastRunKey: undefined,
      lastRequestKey: undefined,
      watcher: undefined,
      lock: yield* Semaphore.make(1),
      wake: yield* Queue.sliding<void>(1),
      subscribers: new Set(),
    };
    const raced = entries.get(threadId);
    if (raced !== undefined) return raced;
    entries.set(threadId, entry);
    if (entries.size > MAX_REMEMBERED_THREADS) {
      for (const [candidateId, candidate] of entries) {
        if (candidate === entry || candidate.subscribers.size > 0) continue;
        entries.delete(candidateId);
        break;
      }
    }
    return entry;
  });

  const loadShell = Effect.fn("ThreadStatusSummaryService.loadShell")(function* (
    threadId: ThreadId,
  ) {
    const shell = yield* threads.getThreadShell(threadId).pipe(
      Effect.mapError(
        (cause) =>
          new ThreadStatusSummaryError({
            threadId,
            message: "Failed to load the thread.",
            cause,
          }),
      ),
    );
    if (shell === null || shell.deletedAt !== null) {
      return yield* new ThreadStatusSummaryError({
        threadId,
        message: "This thread is no longer available.",
      });
    }
    return shell;
  });

  const generate = Effect.fn("ThreadStatusSummaryService.generate")(function* (
    shell: OrchestrationV2ThreadShell,
  ) {
    const threadId = shell.id;
    const failed = (message: string) => (cause: unknown) =>
      new ThreadStatusSummaryError({ threadId, message, cause });
    const project = yield* projects
      .get(shell.projectId)
      .pipe(Effect.mapError(failed("Failed to load the thread's project.")));
    if (Option.isNone(project)) {
      return yield* new ThreadStatusSummaryError({
        threadId,
        message: "This thread's project no longer exists.",
      });
    }
    const { projection } = yield* threads
      .getThreadSnapshotWindow(threadId, { rowLimit: SNAPSHOT_ROW_LIMIT })
      .pipe(Effect.mapError(failed("Failed to load the thread's recent activity.")));
    const settings = resolveProjectSettings(
      yield* serverSettings.getSettings.pipe(
        Effect.mapError(failed("Could not read the text generation model settings.")),
      ),
      shell.projectId,
    ).settings;
    const phase = resolveThreadStatusPhase(shell);
    const pendingRequest = describePendingRequest(projection);
    // Storage cleanup removes worktrees but keeps the path; CLIs cannot spawn in a missing cwd.
    const worktreePath = shell.worktreePath;
    const worktreeExists =
      worktreePath !== null &&
      (yield* fileSystem.exists(worktreePath).pipe(Effect.orElseSucceed(() => false)));
    const generated = yield* textGeneration.generateThreadStatusSummary({
      cwd: worktreeExists ? worktreePath : project.value.workspaceRoot,
      title: shell.title,
      statusLabel: STATUS_LABELS[phase],
      pendingRequest,
      lastError: shell.lastError ?? undefined,
      conversation: formatThreadTitleContext(projection.messages).message,
      modelSelection: settings.textGenerationModelSelection,
      projectId: shell.projectId,
    });
    return {
      threadId,
      title: shell.title,
      phase,
      summary: generated.summary,
      ...(pendingRequest === undefined ? {} : { pendingRequest }),
    } satisfies ThreadStatusSummaryResult;
  });

  /** One at a time per thread: a second caller waits, then usually finds the first one's answer. */
  const refresh = Effect.fn("ThreadStatusSummaryService.refresh")(function* (threadId: ThreadId) {
    const entry = yield* entryFor(threadId);
    return yield* entry.lock.withPermits(1)(
      Effect.gen(function* () {
        const shell = yield* loadShell(threadId);
        const now = yield* Clock.currentTimeMillis;
        const remembered = entry.latest;
        if (remembered !== undefined && isThreadStatusSummaryFresh(remembered, shell, now)) {
          return { ...remembered.result, title: shell.title };
        }
        entry.startedAt = now;
        entry.boundaryAt = undefined;
        entry.progressed = false;
        const result = yield* generations.withPermits(1)(generate(shell));
        entry.latest = { result, signature: statusSignature(shell), askedAt: now };
        yield* Effect.forEach(entry.subscribers, (queue) => Queue.offer(queue, result), {
          discard: true,
        });
        return result;
      }),
    );
  });

  // Runs once per stored event of a watched thread, deltas included, so it only flips flags.
  const noteEvent = Effect.fnUntraced(function* (
    entry: ThreadEntry,
    { event }: OrchestrationV2StoredEvent,
  ) {
    let boundary = false;
    switch (event.type) {
      case "run.created":
      case "run.updated": {
        const key = `${event.payload.id}\u0000${event.payload.status}`;
        boundary = key !== entry.lastRunKey;
        entry.lastRunKey = key;
        break;
      }
      case "runtime-request.updated": {
        if (event.payload.kind === "auth_refresh") return;
        const key = `${event.payload.id}\u0000${event.payload.status}`;
        boundary = key !== entry.lastRequestKey;
        entry.lastRequestKey = key;
        break;
      }
      case "turn-item.updated": {
        if (event.payload.completedAt === null || entry.progressed) return;
        entry.progressed = true;
        yield* Queue.offer(entry.wake, undefined);
        return;
      }
      default:
        return;
    }
    if (!boundary || entry.boundaryAt !== undefined) return;
    entry.boundaryAt = yield* Clock.currentTimeMillis;
    yield* Queue.offer(entry.wake, undefined);
  });

  const refreshQuietly = (threadId: ThreadId) =>
    refresh(threadId).pipe(
      // A failed summary leaves the last one showing; the next boundary tries again.
      Effect.catchCause((cause) =>
        Effect.logDebug("Could not refresh the thread status summary.", { threadId, cause }),
      ),
    );

  const runWatcher = Effect.fn("ThreadStatusSummaryService.runWatcher")(function* (
    threadId: ThreadId,
    entry: ThreadEntry,
  ) {
    const fromSequence = yield* eventSink.latestSequence({ threadId });
    yield* eventSink.stream({ threadId, afterSequence: fromSequence }).pipe(
      Stream.runForEach((stored) => noteEvent(entry, stored)),
      Effect.catchCause((cause) =>
        Effect.logWarning("Lost the event stream behind a thread status summary.", {
          threadId,
          cause,
        }),
      ),
      Effect.forkScoped,
    );
    const now = yield* Clock.currentTimeMillis;
    if (entry.startedAt === undefined || now - entry.startedAt >= BOUNDARY_REFRESH_INTERVAL_MS) {
      yield* refreshQuietly(threadId);
    } else {
      // Reopening a board must not ask again for a thread whose last attempt just ran.
      entry.boundaryAt ??= now;
      yield* Queue.offer(entry.wake, undefined);
    }
    while (true) {
      yield* Queue.take(entry.wake);
      while (entry.boundaryAt !== undefined || entry.progressed) {
        const startedAt = entry.startedAt ?? Number.NEGATIVE_INFINITY;
        const due =
          entry.boundaryAt === undefined
            ? startedAt + PROGRESS_REFRESH_INTERVAL_MS
            : Math.max(
                startedAt + BOUNDARY_REFRESH_INTERVAL_MS,
                entry.boundaryAt + BOUNDARY_SETTLE_MS,
              );
        const wait = due - (yield* Clock.currentTimeMillis);
        if (wait > 0) {
          // A boundary arriving during a progress wait shortens it.
          yield* Queue.take(entry.wake).pipe(Effect.timeoutOption(wait));
          continue;
        }
        // Cleared here too: a refresh that finds the summary fresh, or fails early, asks nothing.
        entry.boundaryAt = undefined;
        entry.progressed = false;
        yield* refreshQuietly(threadId);
      }
    }
  });

  const subscribe = Effect.fn("ThreadStatusSummaryService.subscribe")(function* (
    threadId: ThreadId,
  ) {
    const shell = yield* loadShell(threadId);
    const entry = yield* entryFor(threadId);
    const queue = yield* Queue.sliding<ThreadStatusSummaryResult>(1);
    yield* Effect.acquireRelease(
      Effect.gen(function* () {
        entry.subscribers.add(queue);
        // An evicted entry with a returning subscriber is remembered again.
        entries.set(threadId, entry);
        if (entry.watcher !== undefined) return;
        const watcher = yield* Scope.fork(layerScope);
        entry.watcher = watcher;
        yield* runWatcher(threadId, entry).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("The thread status summary watcher stopped.", { threadId, cause }),
          ),
          Scope.provide(watcher),
          Effect.forkIn(watcher),
        );
      }),
      () =>
        Effect.suspend(() => {
          entry.subscribers.delete(queue);
          const watcher = entry.watcher;
          if (entry.subscribers.size > 0 || watcher === undefined) return Effect.void;
          entry.watcher = undefined;
          return Scope.close(watcher, Exit.void);
        }),
    );
    // A summary from before the last boundary would describe a state the thread has left.
    if (entry.latest !== undefined && entry.latest.signature === statusSignature(shell)) {
      yield* Queue.offer(queue, entry.latest.result);
    }
    return Stream.fromQueue(queue);
  });

  return ThreadStatusSummaryService.of({
    summarize: refresh,
    watch: (threadId) => Stream.unwrap(subscribe(threadId)),
  });
});

export const layer = Layer.effect(ThreadStatusSummaryService, make);
