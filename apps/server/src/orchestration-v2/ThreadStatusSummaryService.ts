import type { TextGenerationError } from "@t3tools/contracts/git";
import type {
  OrchestrationV2ThreadProjection,
  OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import type {
  ThreadStatusPhase,
  ThreadStatusSummaryError,
  ThreadStatusSummaryResult,
} from "@t3tools/contracts/threadStatusSummary";
import { formatThreadTitleContext } from "@t3tools/provider-core/server/threadTitleContext";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as ThreadStatusSource from "./ThreadStatusSource.ts";

/**
 * A short spoken-register account of what a thread is doing and what it needs, for a reader who
 * cannot see the screen: a companion device, a screen reader, or an agent checking on a sibling.
 */
export class ThreadStatusSummaryService extends Context.Service<
  ThreadStatusSummaryService,
  {
    /**
     * Answers from the running summary while it still describes the thread; otherwise asks the
     * model. A target naming a linked environment is read over that link and summarized here.
     */
    readonly summarize: (
      target: ThreadStatusSource.ThreadStatusTarget,
    ) => Effect.Effect<ThreadStatusSummaryResult, ThreadStatusSummaryError | TextGenerationError>;
    /**
     * The thread's running summary, then each replacement. The model is only asked, and a linked
     * environment only read, while a subscriber holds this open. A linked thread that cannot be
     * read stays silent until it can.
     */
    readonly watch: (
      target: ThreadStatusSource.ThreadStatusTarget,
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
  /** Watching began before the source could be read, so its first connection is a boundary. */
  awaitingSource: boolean;
  watcher: Scope.Closeable | undefined;
  readonly lock: Semaphore.Semaphore;
  readonly wake: Queue.Queue<void>;
  readonly subscribers: Set<Queue.Queue<ThreadStatusSummaryResult>>;
}

const make = Effect.gen(function* () {
  const local = yield* ThreadStatusSource.makeLocal;
  const linked = yield* ThreadStatusSource.makeLinked;
  const ownEnvironmentId = yield* (yield* ServerEnvironment.ServerEnvironment).getEnvironmentId;
  const textGeneration = yield* TextGeneration.TextGeneration;
  const layerScope = yield* Effect.scope;
  const generations = yield* Semaphore.make(MAX_CONCURRENT_GENERATIONS);
  // In memory only: a restart forgets every summary and the next reader pays for a new one.
  const entries = new Map<string, ThreadEntry>();

  const sourceFor = (target: ThreadStatusSource.ThreadStatusTarget) =>
    target.environmentId === undefined || target.environmentId === ownEnvironmentId
      ? local
      : linked;
  // Thread ids are only unique within the environment that owns them.
  const keyOf = (target: ThreadStatusSource.ThreadStatusTarget) =>
    `${sourceFor(target) === local ? "" : target.environmentId}\u0000${target.threadId}`;

  const entryFor = Effect.fnUntraced(function* (target: ThreadStatusSource.ThreadStatusTarget) {
    const key = keyOf(target);
    const existing = entries.get(key);
    if (existing !== undefined) return existing;
    const entry: ThreadEntry = {
      latest: undefined,
      startedAt: undefined,
      boundaryAt: undefined,
      progressed: false,
      lastRunKey: undefined,
      lastRequestKey: undefined,
      awaitingSource: false,
      watcher: undefined,
      lock: yield* Semaphore.make(1),
      wake: yield* Queue.sliding<void>(1),
      subscribers: new Set(),
    };
    const raced = entries.get(key);
    if (raced !== undefined) return raced;
    entries.set(key, entry);
    if (entries.size > MAX_REMEMBERED_THREADS) {
      for (const [candidateKey, candidate] of entries) {
        if (candidate === entry || candidate.subscribers.size > 0) continue;
        entries.delete(candidateKey);
        break;
      }
    }
    return entry;
  });

  const generate = Effect.fn("ThreadStatusSummaryService.generate")(function* ({
    shell,
    context,
  }: ThreadStatusSource.ThreadStatusSnapshot) {
    const { projection, cwd, modelSelection, projectId } = yield* context;
    const phase = resolveThreadStatusPhase(shell);
    const pendingRequest = describePendingRequest(projection);
    const generated = yield* textGeneration.generateThreadStatusSummary({
      cwd,
      title: shell.title,
      statusLabel: STATUS_LABELS[phase],
      pendingRequest,
      lastError: shell.lastError ?? undefined,
      conversation: formatThreadTitleContext(projection.messages).message,
      modelSelection,
      ...(projectId === undefined ? {} : { projectId }),
    });
    return {
      threadId: shell.id,
      title: shell.title,
      phase,
      summary: generated.summary,
      ...(pendingRequest === undefined ? {} : { pendingRequest }),
      ...(generated.display === undefined ? {} : { display: generated.display }),
    } satisfies ThreadStatusSummaryResult;
  });

  /** One at a time per thread: a second caller waits, then usually finds the first one's answer. */
  const refresh = Effect.fn("ThreadStatusSummaryService.refresh")(function* (
    target: ThreadStatusSource.ThreadStatusTarget,
    /** A snapshot the caller has just read, used instead of reading the source again. */
    loaded?: ThreadStatusSource.ThreadStatusSnapshot,
  ) {
    const entry = yield* entryFor(target);
    return yield* entry.lock.withPermits(1)(
      Effect.gen(function* () {
        const snapshot = loaded ?? (yield* sourceFor(target).load(target));
        const { shell } = snapshot;
        const now = yield* Clock.currentTimeMillis;
        const remembered = entry.latest;
        if (remembered !== undefined && isThreadStatusSummaryFresh(remembered, shell, now)) {
          return { ...remembered.result, title: shell.title };
        }
        entry.startedAt = now;
        entry.boundaryAt = undefined;
        entry.progressed = false;
        const result = yield* generations.withPermits(1)(generate(snapshot));
        entry.latest = { result, signature: statusSignature(shell), askedAt: now };
        yield* Effect.forEach(entry.subscribers, (queue) => Queue.offer(queue, result), {
          discard: true,
        });
        return result;
      }),
    );
  });

  // Runs once per signal of a watched thread, so it only flips flags.
  const noteSignal = Effect.fnUntraced(function* (
    entry: ThreadEntry,
    signal: ThreadStatusSource.ThreadStatusSignal,
  ) {
    let boundary: boolean;
    switch (signal.kind) {
      case "run":
        boundary = signal.key !== entry.lastRunKey;
        entry.lastRunKey = signal.key;
        break;
      case "request":
        boundary = signal.key !== entry.lastRequestKey;
        entry.lastRequestKey = signal.key;
        break;
      case "connected":
        boundary = signal.missed || entry.awaitingSource;
        entry.awaitingSource = false;
        break;
      case "step":
        if (entry.progressed) return;
        entry.progressed = true;
        yield* Queue.offer(entry.wake, undefined);
        return;
    }
    if (!boundary || entry.boundaryAt !== undefined) return;
    entry.boundaryAt = yield* Clock.currentTimeMillis;
    yield* Queue.offer(entry.wake, undefined);
  });

  const refreshQuietly = (
    target: ThreadStatusSource.ThreadStatusTarget,
    loaded?: ThreadStatusSource.ThreadStatusSnapshot,
  ) =>
    refresh(target, loaded).pipe(
      // A failed summary leaves the last one showing; the next boundary tries again.
      Effect.catchCause((cause) =>
        Effect.logDebug("Could not refresh the thread status summary.", { ...target, cause }),
      ),
    );

  const runWatcher = Effect.fn("ThreadStatusSummaryService.runWatcher")(function* (
    target: ThreadStatusSource.ThreadStatusTarget,
    entry: ThreadEntry,
    initial: Option.Option<ThreadStatusSource.ThreadStatusSnapshot>,
  ) {
    entry.awaitingSource = Option.isNone(initial);
    yield* sourceFor(target)
      .events(target)
      .pipe(
        Stream.runForEach((signal) => noteSignal(entry, signal)),
        Effect.forkScoped,
      );
    const now = yield* Clock.currentTimeMillis;
    if (Option.isNone(initial)) {
      // Nothing to summarize yet: the source's first connection asks.
    } else if (
      entry.startedAt === undefined ||
      now - entry.startedAt >= BOUNDARY_REFRESH_INTERVAL_MS
    ) {
      yield* refreshQuietly(target, initial.value);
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
        yield* refreshQuietly(target);
      }
    }
  });

  const subscribe = Effect.fn("ThreadStatusSummaryService.subscribe")(function* (
    target: ThreadStatusSource.ThreadStatusTarget,
  ) {
    const source = sourceFor(target);
    const initial = yield* source.load(target).pipe(
      Effect.asSome,
      Effect.catch((error) =>
        source.waitsWhenAway
          ? Effect.as(
              Effect.logDebug("Watching a thread status source that cannot be read yet.", {
                ...target,
                message: error.message,
              }),
              Option.none<ThreadStatusSource.ThreadStatusSnapshot>(),
            )
          : Effect.fail(error),
      ),
    );
    const entry = yield* entryFor(target);
    const queue = yield* Queue.sliding<ThreadStatusSummaryResult>(1);
    yield* Effect.acquireRelease(
      Effect.gen(function* () {
        entry.subscribers.add(queue);
        // An evicted entry with a returning subscriber is remembered again.
        entries.set(keyOf(target), entry);
        if (entry.watcher !== undefined) return;
        const watcher = yield* Scope.fork(layerScope);
        entry.watcher = watcher;
        yield* runWatcher(target, entry, initial).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("The thread status summary watcher stopped.", { ...target, cause }),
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
    if (
      Option.isSome(initial) &&
      entry.latest !== undefined &&
      entry.latest.signature === statusSignature(initial.value.shell)
    ) {
      yield* Queue.offer(queue, entry.latest.result);
    }
    return Stream.fromQueue(queue);
  });

  return ThreadStatusSummaryService.of({
    summarize: refresh,
    watch: (target) => Stream.unwrap(subscribe(target)),
  });
});

export const layer = Layer.effect(ThreadStatusSummaryService, make);
