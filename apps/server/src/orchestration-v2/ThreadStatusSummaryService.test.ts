import { assert, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import {
  type OrchestrationV2StoredEvent,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadShell,
  RunId,
  ThreadId,
} from "@t3tools/contracts";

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
      yield* service.watch(THREAD_ID).pipe(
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
      assert.strictEqual((yield* service.summarize(THREAD_ID)).summary, "summary 3");
      assert.strictEqual(state.calls, 3);

      yield* Scope.close(watching, Exit.void);
      state.shell = { ...state.shell, status: "completed", activeRunId: null };
      yield* publish("run.updated", { id: "run-2", status: "completed" });
      yield* TestClock.adjust("5 minutes");
      assert.strictEqual(state.calls, 3);
      // The turn ended since the last summary, so asking now generates a fresh one.
      assert.strictEqual((yield* service.summarize(THREAD_ID)).summary, "summary 4");
    }),
);
