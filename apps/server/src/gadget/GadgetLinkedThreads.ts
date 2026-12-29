import { type EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import {
  type OrchestratorMcpFailure,
  OrchestratorMcpThreadStatus,
} from "@t3tools/contracts/orchestratorMcp";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import { threadShellFromProjection } from "../orchestration-v2/ProjectionStore.ts";
import { describePendingRequest } from "../orchestration-v2/ThreadStatusSummaryService.ts";
import * as PeerLinks from "../peer/PeerLinks.ts";
import * as PeerMcpClient from "../peer/PeerMcpClient.ts";
import * as PeerThreadRelay from "../peer/PeerThreadRelay.ts";

/** A thread on a linked environment, as far as a gadget's row needs it. */
export interface LinkedGadgetThread {
  readonly environmentId: EnvironmentId;
  /** What this environment calls the linked one. */
  readonly environmentLabel: string;
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  readonly projectTitle: string;
  readonly title: string;
  readonly status: OrchestratorMcpThreadStatus;
  readonly updatedMs: number;
  /** A live thread as the linked environment last sent it; null until it has, and once finished. */
  readonly detail: LinkedGadgetThreadDetail | null;
}

/** What only the thread itself says: whether it waits on its owner, and for what. */
export interface LinkedGadgetThreadDetail {
  readonly shell: OrchestrationV2ThreadShell;
  readonly ask: string | undefined;
}

/**
 * Linked environments' threads for the gadget board, using only what a stock T3 Code link serves:
 * `t3_thread_list`, `t3_project_list`, `t3_thread_interrupt` and the thread relay. None of those
 * can answer a permission request, so a linked thread's request is shown but not approvable.
 */
export class GadgetLinkedThreads extends Context.Service<
  GadgetLinkedThreads,
  {
    /**
     * Every linked environment's unsettled threads that are live, and with `finished` also those
     * that completed or failed. Never fails: an environment that does not answer adds nothing.
     */
    readonly read: (options: {
      readonly finished: boolean;
    }) => Effect.Effect<ReadonlyArray<LinkedGadgetThread>>;
    /** Completes when a live thread's detail has changed since the last `read`. */
    readonly changed: Effect.Effect<void>;
    readonly stop: (
      environmentId: EnvironmentId,
      threadId: ThreadId,
    ) => Effect.Effect<void, OrchestratorMcpFailure>;
    /** Closes every followed thread's stream, for when no gadget is left to show them. */
    readonly clear: Effect.Effect<void>;
  }
>()("t3/gadget/GadgetLinkedThreads") {}

// The gadget acts for the owner, so the link's own access is the only limit that applies.
const OWNER_LIMITS: PeerMcpClient.PeerCallLimits = {
  runtimeMode: "full-access",
  interactionMode: "default",
};
const LIVE_STATUSES = ["queued", "preparing", "starting", "running", "waiting"] as const;
const FINISHED_STATUSES = ["completed", "failed"] as const;
const PAGE_LIMIT = 100;
// Each live thread holds one open stream to its environment, so only the most recent are followed.
const MAX_FOLLOWED_THREADS = 12;
const FOLLOW_RETRY = Duration.seconds(5);
// A forwarded tool call has no timeout of its own, so one stalled environment would hold every poll.
const ENVIRONMENT_READ_TIMEOUT = Duration.seconds(4);

// Only the fields a row needs, so a field another version adds or drops elsewhere changes nothing.
const ThreadList = Schema.Struct({
  threads: Schema.Array(
    Schema.Struct({
      threadId: ThreadId,
      projectId: ProjectId,
      title: Schema.String,
      status: OrchestratorMcpThreadStatus,
      updatedAt: Schema.String,
    }),
  ),
});
const ProjectList = Schema.Struct({
  projects: Schema.Array(Schema.Struct({ id: ProjectId, title: Schema.String })),
});
const Interrupted = Schema.Struct({ threadId: ThreadId });

export const layer = Layer.effect(
  GadgetLinkedThreads,
  Effect.gen(function* () {
    const links = yield* PeerLinks.PeerLinks;
    const mcp = yield* PeerMcpClient.PeerMcpClient;
    const relay = yield* PeerThreadRelay.PeerThreadRelay;

    const layerScope = yield* Effect.scope;
    const changed = yield* Queue.sliding<void>(1);
    const projectTitles = new Map<EnvironmentId, ReadonlyMap<ProjectId, string>>();
    const followed = new Map<
      string,
      { readonly scope: Scope.Closeable; detail: LinkedGadgetThreadDetail | null }
    >();
    const followKey = (environmentId: EnvironmentId, threadId: ThreadId) =>
      `${environmentId}\u0000${threadId}`;

    const listThreads = (environmentId: EnvironmentId, statuses: ReadonlyArray<string>) =>
      mcp.call({
        environmentId,
        tool: "t3_thread_list",
        arguments: {
          allProjects: true,
          includeSubagents: false,
          settled: false,
          statuses,
          limit: PAGE_LIMIT,
        },
        limits: OWNER_LIMITS,
        success: ThreadList,
      });

    const loadProjectTitles = Effect.fn("GadgetLinkedThreads.loadProjectTitles")(function* (
      environmentId: EnvironmentId,
    ) {
      const { projects } = yield* mcp.call({
        environmentId,
        tool: "t3_project_list",
        arguments: { limit: PAGE_LIMIT },
        limits: OWNER_LIMITS,
        success: ProjectList,
      });
      const titles = new Map(projects.map((project) => [project.id, project.title]));
      projectTitles.set(environmentId, titles);
      return titles;
    });

    /**
     * The list says a thread is running even while it waits on a permission request, so each live
     * thread is followed over the relay. A request or run event ends the stream, and opening it
     * again brings the snapshot that says what the thread waits on now.
     */
    const follow = (environmentId: EnvironmentId, threadId: ThreadId, key: string) =>
      Effect.forever(
        relay.subscribe({ environmentId, threadId }).pipe(
          Stream.takeUntil(
            (item) =>
              item.kind === "event" &&
              (item.event.type.startsWith("runtime-request.") ||
                item.event.type.startsWith("run.")),
          ),
          Stream.runForEach((item) => {
            const entry = followed.get(key);
            if (item.kind !== "snapshot" || entry === undefined) return Effect.void;
            entry.detail = {
              shell: threadShellFromProjection(item.projection),
              ask: describePendingRequest(item.projection),
            };
            return Queue.offer(changed, undefined);
          }),
          Effect.catch(() => Effect.sleep(FOLLOW_RETRY)),
        ),
      );

    const reconcileFollowed = Effect.fn("GadgetLinkedThreads.reconcileFollowed")(function* (
      live: ReadonlyArray<{ readonly environmentId: EnvironmentId; readonly threadId: ThreadId }>,
    ) {
      const wanted = new Set(
        live.map((thread) => followKey(thread.environmentId, thread.threadId)),
      );
      for (const [key, entry] of followed) {
        if (wanted.has(key)) continue;
        followed.delete(key);
        yield* Scope.close(entry.scope, Exit.void);
      }
      for (const thread of live) {
        const key = followKey(thread.environmentId, thread.threadId);
        if (followed.has(key)) continue;
        const scope = yield* Scope.fork(layerScope);
        followed.set(key, { scope, detail: null });
        yield* follow(thread.environmentId, thread.threadId, key).pipe(Effect.forkIn(scope));
      }
    });

    const readEnvironment = Effect.fn("GadgetLinkedThreads.readEnvironment")(function* (
      link: { readonly environmentId: EnvironmentId; readonly label: string },
      finished: boolean,
    ) {
      const { environmentId } = link;
      const live = yield* listThreads(environmentId, LIVE_STATUSES);
      const done = finished
        ? yield* listThreads(environmentId, FINISHED_STATUSES)
        : { threads: [] };
      // A thread that finished between the two calls is in both; it counts as finished.
      const doneIds = new Set(done.threads.map((thread) => thread.threadId));
      const stillLive = live.threads.filter((thread) => !doneIds.has(thread.threadId));
      const listed = [...stillLive, ...done.threads];
      let titles = projectTitles.get(environmentId);
      if (titles === undefined || listed.some((thread) => titles?.has(thread.projectId) !== true)) {
        // A row without its project's name still says which machine it is on.
        titles = yield* loadProjectTitles(environmentId).pipe(
          Effect.orElseSucceed(() => titles ?? new Map<ProjectId, string>()),
        );
      }
      const projectTitleOf = (projectId: ProjectId) => titles.get(projectId) ?? link.label;
      const liveIds = new Set(stillLive.map((thread) => thread.threadId));
      return listed.map((thread) => ({
        environmentId,
        environmentLabel: link.label,
        threadId: thread.threadId,
        projectId: thread.projectId,
        projectTitle: projectTitleOf(thread.projectId),
        title: thread.title,
        status: thread.status,
        updatedMs: Date.parse(thread.updatedAt),
        live: liveIds.has(thread.threadId),
      }));
    });

    return GadgetLinkedThreads.of({
      read: Effect.fn("GadgetLinkedThreads.read")(function* ({ finished }) {
        if (links.disabled !== undefined) return [];
        const linked = yield* links.names.pipe(Effect.orElseSucceed(() => []));
        const perEnvironment = yield* Effect.forEach(
          linked,
          (link) =>
            readEnvironment(link, finished).pipe(
              Effect.timeout(ENVIRONMENT_READ_TIMEOUT),
              Effect.catch((failure) =>
                Effect.logDebug("gadget could not read a linked environment's threads", {
                  environmentId: link.environmentId,
                  message: failure.message,
                }).pipe(Effect.as([])),
              ),
            ),
          { concurrency: "unbounded" },
        );
        const threads = perEnvironment.flat();
        yield* reconcileFollowed(
          threads
            .filter((thread) => thread.live)
            .toSorted((left, right) => right.updatedMs - left.updatedMs)
            .slice(0, MAX_FOLLOWED_THREADS),
        );
        return threads.map(({ live: _live, ...thread }): LinkedGadgetThread => ({
          ...thread,
          detail: followed.get(followKey(thread.environmentId, thread.threadId))?.detail ?? null,
        }));
      }),
      changed: Queue.take(changed),
      stop: Effect.fn("GadgetLinkedThreads.stop")(function* (environmentId, threadId) {
        yield* mcp.call({
          environmentId,
          tool: "t3_thread_interrupt",
          arguments: { threadId, stop: true, reason: "Stopped from a companion gadget." },
          limits: OWNER_LIMITS,
          success: Interrupted,
        });
      }),
      clear: Effect.suspend(() => {
        projectTitles.clear();
        return reconcileFollowed([]);
      }),
    });
  }),
);
