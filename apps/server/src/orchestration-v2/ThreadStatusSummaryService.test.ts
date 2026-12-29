import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as TestClock from "effect/testing/TestClock";
import { EnvironmentId, EventId, MessageId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2Run,
  OrchestrationV2StoredEvent,
  OrchestrationV2ThreadProjection,
  OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import type { ThreadStatusSummaryResult } from "@t3tools/contracts/threadStatusSummary";
import type { ThreadStatusSummaryGenerationInput } from "@t3tools/provider-core/server/textGeneration";

import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import { idleThreadProjection, liveThreadShell } from "../mcp/McpToolAccess.testkit.ts";
import * as LinkThreadHttp from "../peer/linkThreadHttp.ts";
import * as PeerLinks from "../peer/PeerLinks.ts";
import {
  descriptorOf,
  layerLinkingEnvironment,
  linkTo,
  servePeer,
} from "../peer/PeerLinks.testkit.ts";
import * as PeerThreadRelay from "../peer/PeerThreadRelay.ts";
import * as OrchestrationEventStore from "../persistence/OrchestrationEventStore.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as EventSink from "./EventSink.ts";
import * as ProjectStore from "./ProjectStore.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";
import * as ThreadStatusSummaryService from "./ThreadStatusSummaryService.ts";
import { describePendingRequest, resolveThreadStatusPhase } from "./ThreadStatusSummaryService.ts";

type ShellStatus = Parameters<typeof resolveThreadStatusPhase>[0];

const shell = (overrides: Partial<ShellStatus>): ShellStatus => ({
  pendingRuntimeRequest: null,
  activityRunStatus: null,
  status: "idle",
  lastErrorClass: null,
  ...overrides,
});

const request = (kind: string) =>
  ({ id: "req_1", kind, createdAt: DateTime.makeUnsafe(0) }) as unknown as NonNullable<
    OrchestrationV2ThreadShell["pendingRuntimeRequest"]
  >;

it("a pending request outranks the run, and a usage limit is its own phase", () => {
  const cases: ReadonlyArray<[ShellStatus, ReturnType<typeof resolveThreadStatusPhase>]> = [
    [shell({ status: "running" }), "working"],
    [shell({ status: "completed", activityRunStatus: "waiting" }), "working"],
    [shell({ status: "completed" }), "completed"],
    [
      shell({ status: "running", pendingRuntimeRequest: request("command") }),
      "waiting_for_approval",
    ],
    [
      shell({ status: "running", pendingRuntimeRequest: request("user_input") }),
      "waiting_for_input",
    ],
    // A credential refresh is the app's business, not a question for the owner.
    [shell({ status: "running", pendingRuntimeRequest: request("auth_refresh") }), "working"],
    [shell({ status: "failed" }), "failed"],
    [shell({ status: "failed", lastErrorClass: "usage_limit" }), "limited"],
    [shell({ status: "interrupted" }), "idle"],
  ];
  for (const [input, expected] of cases) {
    assert.strictEqual(resolveThreadStatusPhase(input), expected, JSON.stringify(input));
  }
});

it("flattens the pending approval or question to text the owner can answer from", () => {
  const projection = (
    runtimeRequests: ReadonlyArray<Record<string, unknown>>,
    turnItems: ReadonlyArray<Record<string, unknown>>,
  ) =>
    ({ runtimeRequests, turnItems }) as unknown as Pick<
      OrchestrationV2ThreadProjection,
      "runtimeRequests" | "turnItems"
    >;
  assert.isUndefined(
    describePendingRequest(projection([{ id: "r1", kind: "command", status: "resolved" }], [])),
  );
  assert.strictEqual(
    describePendingRequest(
      projection(
        [{ id: "r1", kind: "command", status: "pending" }],
        [
          {
            type: "approval_request",
            requestId: "r1",
            requestKind: "command",
            prompt: "pnpm test",
            reason: "Verify the fix",
          },
        ],
      ),
    ),
    "The agent asked to run a command.\npnpm test\nReason: Verify the fix",
  );
  // "Changed files" says nothing aloud; the open file changes are what is being asked about.
  assert.strictEqual(
    describePendingRequest(
      projection(
        [{ id: "f1", kind: "file-change", status: "pending" }],
        [
          { type: "file_change", status: "completed", fileName: "src/old.ts" },
          { type: "file_change", status: "pending", fileName: "src/auth.ts" },
          {
            type: "approval_request",
            requestId: "f1",
            requestKind: "file-change",
            prompt: "Changed files",
          },
        ],
      ),
    ),
    "The agent asked to change a file.\nFiles: src/auth.ts",
  );
  assert.strictEqual(
    describePendingRequest(
      projection(
        [{ id: "q1", kind: "user_input", status: "pending" }],
        [
          {
            type: "user_input_request",
            requestId: "q1",
            questions: [
              {
                id: "db",
                header: "Database",
                question: "Which database should the tests use?",
                options: [{ label: "SQLite" }, { label: "Postgres" }],
              },
            ],
          },
        ],
      ),
    ),
    "Which database should the tests use? Options: SQLite, Postgres.",
  );
});

const THREAD_ID = ThreadId.make("thread:status-summary");

const makeHarness = Effect.gen(function* () {
  const events = yield* PubSub.unbounded<OrchestrationV2StoredEvent>();
  const state = {
    calls: 0,
    shell: {
      id: THREAD_ID,
      projectId: "project:status-summary",
      title: "Fix the login bug",
      deletedAt: null,
      worktreePath: null,
      pendingRuntimeRequest: null,
      activityRunStatus: null,
      status: "completed",
      lastErrorClass: null,
      latestRunId: "run-1",
      activeRunId: null,
    } as unknown as OrchestrationV2ThreadShell,
  };
  // The thread, project, model and event log are this service's boundaries; its timing is under test.
  const context = yield* Layer.build(
    ThreadStatusSummaryService.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.succeed(ThreadManagementService.ThreadManagementService, {
            getThreadShell: () => Effect.sync(() => state.shell),
            getThreadSnapshotWindow: () =>
              Effect.succeed({
                schemaVersion: 1,
                snapshotSequence: 0,
                projection: { messages: [], runtimeRequests: [], turnItems: [] },
              }),
          } as unknown as ThreadManagementService.ThreadManagementService["Service"]),
          Layer.succeed(ProjectStore.ProjectStoreV2, {
            get: () => Effect.succeedSome({ workspaceRoot: "/repo" }),
          } as unknown as ProjectStore.ProjectStoreV2["Service"]),
          Layer.succeed(TextGeneration.TextGeneration, {
            generateThreadStatusSummary: () =>
              Effect.sync(() => ({ summary: `summary ${++state.calls}` })),
          } as unknown as TextGeneration.TextGeneration["Service"]),
          Layer.succeed(EventSink.EventSinkV2, {
            latestSequence: () => Effect.succeed(0),
            stream: () => Stream.fromPubSub(events),
          } as unknown as EventSink.EventSinkV2["Service"]),
          ServerSettings.layerTest(),
          FileSystem.layerNoop({}),
          Path.layer,
          Layer.succeed(ServerConfig.ServerConfig, {
            stateDir: "/state",
          } as unknown as ServerConfig.ServerConfig["Service"]),
          Layer.succeed(
            PeerThreadRelay.PeerThreadRelay,
            {} as unknown as PeerThreadRelay.PeerThreadRelay["Service"],
          ),
          Layer.succeed(ServerEnvironment.ServerEnvironment, {
            getEnvironmentId: Effect.succeed(EnvironmentId.make("environment-here")),
          } as unknown as ServerEnvironment.ServerEnvironment["Service"]),
        ),
      ),
    ),
  );
  let sequence = 0;
  const publish = (type: string, payload: Record<string, unknown>) =>
    PubSub.publish(events, {
      sequence: ++sequence,
      event: { type, threadId: THREAD_ID, payload },
    } as unknown as OrchestrationV2StoredEvent);
  return {
    state,
    publish,
    service: Context.get(context, ThreadStatusSummaryService.ThreadStatusSummaryService),
  };
});

it.effect(
  "a watched thread is summarized once per boundary window, and an unwatched one never",
  () =>
    Effect.gen(function* () {
      const { state, publish, service } = yield* makeHarness;
      const watching = yield* Scope.make();
      const lines = yield* Queue.unbounded<string>();
      yield* service.watch({ threadId: THREAD_ID }).pipe(
        Stream.runForEach((result) => Queue.offer(lines, result.summary)),
        Effect.forkIn(watching),
      );
      assert.strictEqual(yield* Queue.take(lines), "summary 1");

      // A turn starts and streams: two run boundaries and a burst of step updates.
      state.shell = {
        ...state.shell,
        status: "running",
        latestRunId: RunId.make("run-2"),
        activeRunId: RunId.make("run-2"),
      };
      yield* publish("run.created", { id: "run-2", status: "starting" });
      yield* publish("run.updated", { id: "run-2", status: "running" });
      for (let step = 0; step < 40; step++) {
        yield* publish("turn-item.updated", { id: `item-${step}`, completedAt: null });
        yield* publish("turn-item.updated", { id: `item-${step}`, completedAt: "done" });
      }
      yield* TestClock.adjust("10 seconds");
      assert.strictEqual(state.calls, 1);
      yield* TestClock.adjust("25 seconds");
      assert.strictEqual(yield* Queue.take(lines), "summary 2");

      // Steps alone refresh a working thread on the slower interval.
      yield* publish("turn-item.updated", { id: "item-late", completedAt: "done" });
      yield* TestClock.adjust("60 seconds");
      assert.strictEqual(state.calls, 2);
      yield* TestClock.adjust("30 seconds");
      assert.strictEqual(yield* Queue.take(lines), "summary 3");

      // Asking aloud reuses the running summary while it still describes the thread.
      assert.strictEqual((yield* service.summarize({ threadId: THREAD_ID })).summary, "summary 3");
      assert.strictEqual(state.calls, 3);

      yield* Scope.close(watching, Exit.void);
      state.shell = { ...state.shell, status: "completed", activeRunId: null };
      yield* publish("run.updated", { id: "run-2", status: "completed" });
      yield* TestClock.adjust("5 minutes");
      assert.strictEqual(state.calls, 3);
      // The turn ended since the last summary, so asking now generates a fresh one.
      assert.strictEqual((yield* service.summarize({ threadId: THREAD_ID })).summary, "summary 4");
    }),
);

const laptop = descriptorOf("environment-laptop", "Laptop");
const box = descriptorOf("environment-box", "Box", { linkThreadStream: true });
const BOX_THREAD = { environmentId: box.environmentId, threadId: ThreadId.make("thread:box") };
const boxShell = {
  ...liveThreadShell(BOX_THREAD.threadId, { activeRunId: null }),
  title: "Deploy the box",
};
const boxRun: OrchestrationV2Run = {
  id: RunId.make("run:box-1"),
  threadId: BOX_THREAD.threadId,
  ordinal: 1,
  providerInstanceId: boxShell.providerInstanceId,
  modelSelection: boxShell.modelSelection,
  providerThreadId: null,
  userMessageId: MessageId.make("message:box-1"),
  rootNodeId: null,
  activeAttemptId: null,
  status: "running",
  requestedAt: DateTime.makeUnsafe(0),
  startedAt: DateTime.makeUnsafe(0),
  completedAt: null,
  checkpointId: null,
  contextHandoffId: null,
};

/**
 * The box owns the thread and has no summaries of its own; the laptop holds a link to it and
 * summarizes its thread from what the link's relay carries.
 */
const makeLinkedHarness = Effect.gen(function* () {
  // Replayed, as the box's event log is read from the snapshot's sequence on.
  const live = yield* PubSub.unbounded<OrchestrationV2StoredEvent>({ replay: 16 });
  const openStreams = yield* SubscriptionRef.make(0);
  const state = {
    generations: [] as Array<ThreadStatusSummaryGenerationInput>,
    projection: idleThreadProjection(boxShell),
  };
  const boxThreads = Layer.succeed(ThreadManagementService.ThreadManagementService, {
    getThreadShell: (threadId: ThreadId) =>
      Effect.succeed(threadId === BOX_THREAD.threadId ? boxShell : null),
    ensureLegacyTranscript: () => Effect.void,
    getThreadSnapshotWindow: () =>
      Effect.sync(() => ({ snapshotSequence: 0, projection: state.projection }) as never),
    streamStoredEventsFrom: () =>
      Stream.unwrap(
        Effect.as(
          Effect.acquireRelease(
            SubscriptionRef.update(openStreams, (count) => count + 1),
            () => SubscriptionRef.update(openStreams, (count) => count - 1),
          ),
          Stream.fromPubSub(live),
        ),
      ),
  } as unknown as ThreadManagementService.ThreadManagementService["Service"]);
  const peer = yield* servePeer(box, Layer.empty, LinkThreadHttp.layer).pipe(
    Effect.provide(
      Layer.merge(
        boxThreads,
        Layer.succeed(
          OrchestrationEventStore.OrchestrationEventStore,
          {} as unknown as OrchestrationEventStore.OrchestrationEventStore["Service"],
        ),
      ),
    ),
  );

  const linking = yield* layerLinkingEnvironment(laptop).pipe(Layer.build);
  const relay = Context.get(
    yield* PeerThreadRelay.layer.pipe(
      Layer.provide(Layer.succeedContext(linking)),
      Layer.provide(FetchHttpClient.layer),
      Layer.build,
    ),
    PeerThreadRelay.PeerThreadRelay,
  );
  /** Each relay subscription the laptop opened, by the environment it asked. */
  const subscriptions = yield* Queue.unbounded<EnvironmentId>();
  /** The sequence of the last live event the laptop received. */
  const received = yield* SubscriptionRef.make(0);
  const context = yield* Layer.build(
    ThreadStatusSummaryService.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.succeed(PeerThreadRelay.PeerThreadRelay, {
            ...relay,
            subscribe: (input) =>
              Stream.unwrap(
                Effect.as(
                  Queue.offer(subscriptions, input.environmentId),
                  relay
                    .subscribe(input)
                    .pipe(
                      Stream.tap((item) =>
                        item.kind === "event"
                          ? SubscriptionRef.set(received, item.sequence)
                          : Effect.void,
                      ),
                    ),
                ),
              ),
          }),
          // The laptop has no threads of its own here: every answer comes over the link.
          Layer.succeed(
            ThreadManagementService.ThreadManagementService,
            {} as unknown as ThreadManagementService.ThreadManagementService["Service"],
          ),
          Layer.succeed(
            ProjectStore.ProjectStoreV2,
            {} as unknown as ProjectStore.ProjectStoreV2["Service"],
          ),
          Layer.succeed(EventSink.EventSinkV2, {} as unknown as EventSink.EventSinkV2["Service"]),
          Layer.succeed(TextGeneration.TextGeneration, {
            generateThreadStatusSummary: (input: ThreadStatusSummaryGenerationInput) =>
              Effect.sync(() => ({ summary: `summary ${state.generations.push(input)}` })),
          } as unknown as TextGeneration.TextGeneration["Service"]),
          ServerConfig.layerTest(process.cwd(), { prefix: "t3-thread-status-" }),
        ).pipe(Layer.provideMerge(Layer.succeedContext(linking))),
      ),
    ),
  );
  let sequence = 0;
  return {
    state,
    peer,
    openStreams,
    subscriptions,
    links: Context.get(linking, PeerLinks.PeerLinks),
    service: Context.get(context, ThreadStatusSummaryService.ThreadStatusSummaryService),
    /** Stores a run event on the box and waits until the laptop's relay has passed it on. */
    publishRun: (run: OrchestrationV2Run) =>
      Effect.gen(function* () {
        const stored = ++sequence;
        yield* PubSub.publish(live, {
          sequence: stored,
          commandId: null,
          event: {
            id: EventId.make(`event:${stored}`),
            type: "run.updated",
            threadId: run.threadId,
            occurredAt: DateTime.makeUnsafe(0),
            payload: run,
          },
        });
        yield* SubscriptionRef.changes(received).pipe(
          Stream.filter((seen) => seen >= stored),
          Stream.runHead,
        );
      }),
  };
});

it.effect(
  "a linked environment's thread is summarized here from its relay, only while it is watched",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { state, peer, openStreams, subscriptions, links, service, publishRun } =
          yield* makeLinkedHarness;
        yield* linkTo(links, peer, "full-access");

        const watching = yield* Scope.make();
        const results = yield* Queue.unbounded<ThreadStatusSummaryResult>();
        yield* service.watch(BOX_THREAD).pipe(
          Stream.runForEach((result) => Queue.offer(results, result)),
          Effect.forkIn(watching),
        );
        assert.strictEqual((yield* Queue.take(results)).summary, "summary 1");
        // Written with what the relay carried, away from any project of this environment.
        assert.strictEqual(state.generations[0]?.title, "Deploy the box");
        assert.isUndefined(state.generations[0]?.projectId);
        assert.match(state.generations[0]?.cwd ?? "", /linked-thread-status$/);

        // A turn starts on the box: its run boundaries arrive over the relay in a burst.
        state.projection = { ...state.projection, runs: [boxRun] };
        yield* publishRun({ ...boxRun, status: "starting" });
        yield* publishRun(boxRun);
        yield* TestClock.adjust("10 seconds");
        assert.lengthOf(state.generations, 1);
        // Exactly to the refresh: going past it could fire the timeouts on its real HTTP read.
        yield* TestClock.adjust("20 seconds");
        assert.deepStrictEqual(yield* Queue.take(results), {
          threadId: BOX_THREAD.threadId,
          title: "Deploy the box",
          summary: "summary 2",
          phase: "working",
        });

        // Asking aloud answers from the running summary; the same thread id here is another thread.
        assert.strictEqual((yield* service.summarize(BOX_THREAD)).summary, "summary 2");
        assert.lengthOf(state.generations, 2);

        // The last subscriber leaving closes the stream the box was serving.
        yield* Scope.close(watching, Exit.void);
        yield* SubscriptionRef.changes(openStreams).pipe(
          Stream.filter((count) => count === 0),
          Stream.runHead,
        );
        yield* Queue.clear(subscriptions);

        // An environment this one holds no link to: asking fails plainly, watching stays silent
        // and asks again no sooner than its backoff.
        const elsewhere = { ...BOX_THREAD, environmentId: EnvironmentId.make("environment-gone") };
        assert.strictEqual(
          (yield* service.summarize(elsewhere).pipe(Effect.flip))._tag,
          "ThreadStatusSummaryError",
        );
        yield* service.watch(elsewhere).pipe(
          Stream.runForEach((result) => Queue.offer(results, result)),
          Effect.forkScoped,
        );
        assert.lengthOf(yield* Queue.takeN(subscriptions, 3), 3);
        yield* TestClock.adjust("4 seconds");
        assert.strictEqual(yield* Queue.size(subscriptions), 0);
        yield* TestClock.adjust("2 seconds");
        assert.strictEqual(yield* Queue.take(subscriptions), elsewhere.environmentId);
        assert.strictEqual(yield* Queue.size(results), 0);
        assert.lengthOf(state.generations, 2);
      }),
    ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);
