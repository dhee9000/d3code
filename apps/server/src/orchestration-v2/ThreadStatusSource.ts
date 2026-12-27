import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type {
  OrchestrationV2StoredEvent,
  OrchestrationV2ThreadProjection,
  OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import { ThreadStatusSummaryError } from "@t3tools/contracts/threadStatusSummary";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as PeerThreadRelay from "../peer/PeerThreadRelay.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as EventSink from "./EventSink.ts";
import { threadShellFromProjection } from "./ProjectionStore.ts";
import * as ProjectStore from "./ProjectStore.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";

// Enough recent rows to hold the pending request and the last exchanges without paging a long thread.
const SNAPSHOT_ROW_LIMIT = 60;
/** A linked environment that answers sends its snapshot at once. */
const LINKED_SNAPSHOT_TIMEOUT = Duration.seconds(30);

/** What only writing a summary needs; a summary that still describes the thread never asks for it. */
export interface ThreadStatusContext {
  readonly projection: Pick<
    OrchestrationV2ThreadProjection,
    "messages" | "runtimeRequests" | "turnItems"
  >;
  /** Where the text generator's CLI starts. */
  readonly cwd: string;
  readonly modelSelection: ModelSelection;
  readonly projectId?: ProjectId;
}

export interface ThreadStatusSnapshot {
  readonly shell: OrchestrationV2ThreadShell;
  readonly context: Effect.Effect<ThreadStatusContext, ThreadStatusSummaryError>;
}

/** The little of a thread's event log that decides when its summary is written again. */
export type ThreadStatusSignal =
  /** A run or a request reached the state `key` names. */
  | { readonly kind: "run" | "request"; readonly key: string }
  | { readonly kind: "step" }
  /**
   * The source can be read from here on. `missed` when events may have gone by unseen before it,
   * as after a linked environment was away.
   */
  | { readonly kind: "connected"; readonly missed: boolean };

export interface ThreadStatusTarget {
  readonly environmentId?: EnvironmentId | undefined;
  readonly threadId: ThreadId;
}

/** Where a thread's status is read from: this environment's own stores, or a linked environment. */
export interface ThreadStatusSource {
  readonly load: (
    target: ThreadStatusTarget,
  ) => Effect.Effect<ThreadStatusSnapshot, ThreadStatusSummaryError>;
  /** Open only while a summary is watched. Never fails: a source that is away is waited for. */
  readonly events: (target: ThreadStatusTarget) => Stream.Stream<ThreadStatusSignal>;
  /**
   * A source that may be away for a while. Watching one starts without a first snapshot and
   * shows nothing until `events` says it is connected, instead of failing.
   */
  readonly waitsWhenAway: boolean;
}

// Runs once per event of a watched thread, so it reads the type and at most two fields.
function signalOf(event: OrchestrationV2StoredEvent["event"]): ThreadStatusSignal | undefined {
  switch (event.type) {
    case "run.created":
    case "run.updated":
      return { kind: "run", key: `${event.payload.id}\u0000${event.payload.status}` };
    case "runtime-request.updated":
      return event.payload.kind === "auth_refresh"
        ? undefined
        : { kind: "request", key: `${event.payload.id}\u0000${event.payload.status}` };
    case "turn-item.updated":
      return event.payload.completedAt === null ? undefined : { kind: "step" };
    default:
      return undefined;
  }
}

export const makeLocal = Effect.gen(function* () {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const fileSystem = yield* FileSystem.FileSystem;
  const eventSink = yield* EventSink.EventSinkV2;

  const loadContext = Effect.fn("ThreadStatusSource.loadLocalContext")(function* (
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
    // Storage cleanup removes worktrees but keeps the path; CLIs cannot spawn in a missing cwd.
    const worktreePath = shell.worktreePath;
    const worktreeExists =
      worktreePath !== null &&
      (yield* fileSystem.exists(worktreePath).pipe(Effect.orElseSucceed(() => false)));
    return {
      projection,
      cwd: worktreeExists ? worktreePath : project.value.workspaceRoot,
      modelSelection: settings.textGenerationModelSelection,
      projectId: shell.projectId,
    } satisfies ThreadStatusContext;
  });

  return {
    waitsWhenAway: false,
    load: Effect.fn("ThreadStatusSource.loadLocal")(function* ({ threadId }) {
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
      return { shell, context: loadContext(shell) };
    }),
    events: ({ threadId }) =>
      Stream.unwrap(
        Effect.map(eventSink.latestSequence({ threadId }), (afterSequence) =>
          eventSink.stream({ threadId, afterSequence }),
        ),
      ).pipe(
        Stream.filterMap(({ event }) => {
          const signal = signalOf(event);
          return signal === undefined ? Result.failVoid : Result.succeed(signal);
        }),
        Stream.catchCause((cause) =>
          Stream.fromEffect(
            Effect.logWarning("Lost the event stream behind a thread status summary.", {
              threadId,
              cause,
            }),
          ).pipe(Stream.drain),
        ),
      ),
  } satisfies ThreadStatusSource;
});

// A link that is gone, a peer that is off and a peer that refuses are all asked again at this pace.
const linkedRetry = Schedule.exponential("5 seconds").pipe(
  Schedule.modifyDelay(({ duration }) =>
    Effect.succeed(Duration.min(duration, Duration.minutes(1))),
  ),
);

/**
 * Reads a linked environment's thread over the link's thread relay, which every version that
 * shares threads over a link serves. The owner's project and its settings are not relayed, so the
 * summary is written with this environment's own model, from a directory of its own.
 */
export const makeLinked = Effect.gen(function* () {
  const relay = yield* PeerThreadRelay.PeerThreadRelay;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  // Empty, so the generator's CLI finds no project instructions that belong to another thread.
  const cwd = path.join(stateDir, "linked-thread-status");

  const loadContext = Effect.fn("ThreadStatusSource.loadLinkedContext")(function* (
    threadId: ThreadId,
    projection: OrchestrationV2ThreadProjection,
  ) {
    const settings = yield* serverSettings.getSettings.pipe(
      Effect.mapError(
        (cause) =>
          new ThreadStatusSummaryError({
            threadId,
            message: "Could not read the text generation model settings.",
            cause,
          }),
      ),
    );
    yield* fileSystem.makeDirectory(cwd, { recursive: true }).pipe(Effect.ignore);
    return {
      projection,
      cwd,
      modelSelection: resolveProjectSettings(settings, null).settings.textGenerationModelSelection,
    } satisfies ThreadStatusContext;
  });

  const subscribe = (target: ThreadStatusTarget, environmentId: EnvironmentId) =>
    relay.subscribe({ environmentId, threadId: target.threadId });

  return {
    waitsWhenAway: true,
    // The relay carries no shell and no single read, so each load takes the snapshot that opens
    // a subscription and closes it. Summaries are rate limited, which bounds how often.
    load: Effect.fn("ThreadStatusSource.loadLinked")(function* (target) {
      const { threadId, environmentId } = target;
      const unavailable = (message: string, cause?: unknown) =>
        new ThreadStatusSummaryError({
          threadId,
          message,
          ...(cause === undefined ? {} : { cause }),
        });
      if (environmentId === undefined) {
        return yield* unavailable("This thread is not on a linked environment.");
      }
      const projection = yield* subscribe(target, environmentId).pipe(
        Stream.filterMap((item) =>
          item.kind === "snapshot" ? Result.succeed(item.projection) : Result.failVoid,
        ),
        Stream.runHead,
        Effect.timeoutOption(LINKED_SNAPSHOT_TIMEOUT),
        Effect.map(Option.flatten),
        Effect.mapError((error) => unavailable(error.message, error)),
      );
      if (Option.isNone(projection)) {
        return yield* unavailable("The linked environment did not send this thread.");
      }
      const shell = threadShellFromProjection(projection.value);
      if (shell.deletedAt !== null) {
        return yield* unavailable("This thread is no longer available.");
      }
      return { shell, context: loadContext(threadId, projection.value) };
    }),
    events: (target) =>
      Stream.suspend(() => {
        const { environmentId } = target;
        if (environmentId === undefined) return Stream.empty;
        let missed = false;
        return subscribe(target, environmentId).pipe(
          // Streamed text arrives as items of its own kind and is dropped here unread.
          Stream.filterMap((item): Result.Result<ThreadStatusSignal, void> => {
            if (item.kind === "snapshot") {
              const signal = { kind: "connected", missed } as const;
              missed = false;
              return Result.succeed(signal);
            }
            const signal = item.kind === "event" ? signalOf(item.event) : undefined;
            return signal === undefined ? Result.failVoid : Result.succeed(signal);
          }),
          Stream.tapError((error) =>
            Effect.sync(() => {
              missed = true;
            }).pipe(
              Effect.andThen(
                Effect.logDebug("A linked thread's status stream stopped; asking again later.", {
                  ...target,
                  reason: error.reason,
                }),
              ),
            ),
          ),
          Stream.retry(linkedRetry),
          Stream.catchCause(() => Stream.empty),
        );
      }),
  } satisfies ThreadStatusSource;
});
