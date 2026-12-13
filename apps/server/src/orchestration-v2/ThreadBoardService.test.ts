import { assert, it } from "@effect/vitest";
import {
  type OrchestrationV2StoredEvent,
  type OrchestrationV2ThreadShell,
  type ThreadBoardFrame,
  ThreadId,
} from "@t3tools/contracts";
import * as DecisionModel from "effect/ai/DecisionModel";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import * as EventSink from "./EventSink.ts";
import * as ThreadBoardService from "./ThreadBoardService.ts";
import { resolveStatusPlacement } from "./ThreadBoardService.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";
import * as ThreadTurnClassifier from "./ThreadTurnClassifier.ts";
import { classifyFinishedTurn } from "./ThreadTurnClassifier.ts";

const shell = (id: string, overrides: Record<string, unknown> = {}) =>
  ({
    id: ThreadId.make(id),
    title: id,
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: id },
    archivedAt: null,
    deletedAt: null,
    pendingRuntimeRequest: null,
    activityRunStatus: null,
    status: "idle",
    lastErrorClass: null,
    latestRunId: null,
    activeRunId: null,
    settledOverride: null,
    ...overrides,
  }) as unknown as OrchestrationV2ThreadShell;

it("places a thread by its state, and marks only a completed turn for the model", () => {
  const request = { id: "req_1", kind: "command", createdAt: DateTime.makeUnsafe(0) };
  const cases: ReadonlyArray<[Record<string, unknown>, string, boolean]> = [
    [{}, "backlog", false],
    [{ status: "running", activeRunId: "run-1", latestRunId: "run-1" }, "in_progress", false],
    [{ status: "running", pendingRuntimeRequest: request }, "needs_you", false],
    [{ status: "failed", latestRunId: "run-1" }, "needs_you", false],
    [{ status: "failed", lastErrorClass: "usage_limit", latestRunId: "run-1" }, "needs_you", false],
    [{ status: "completed", latestRunId: "run-1" }, "review", true],
    // The owner's word outranks whatever the last turn said.
    [{ status: "completed", latestRunId: "run-1", settledOverride: "settled" }, "done", false],
    [{ status: "interrupted", latestRunId: "run-1" }, "backlog", false],
  ];
  for (const [overrides, column, finished] of cases) {
    assert.deepStrictEqual(
      resolveStatusPlacement(shell("thread:case", overrides)),
      { column, finished },
      JSON.stringify(overrides),
    );
  }
});

it.effect("asks the decision model one question and returns the column it chose", () =>
  Effect.gen(function* () {
    const asked: Array<unknown> = [];
    const model = yield* DecisionModel.make({
      decide: ({ state, decisions }) =>
        Effect.sync(() => {
          asked.push({ state, questions: Object.keys(decisions) });
          return {
            answers: {
              column: {
                _tag: "Classify",
                label: "needs_you",
                probabilities: { needs_you: 0.9, review: 0.1, done: 0 },
              },
            },
            usage: { inputTokens: 1, outputTokens: 0 },
          };
        }),
    });
    const column = yield* classifyFinishedTurn({
      title: "Fix the login bug",
      lastUserMessage: "fix it",
      lastAssistantMessage: `${"x".repeat(5_000)} Which database should I use?`,
    }).pipe(Effect.provideService(DecisionModel.DecisionModel, model));
    assert.strictEqual(column, "needs_you");
    assert.strictEqual(asked.length, 1);
    const [{ state, questions }] = asked as [
      { state: { lastAssistantMessage: string }; questions: ReadonlyArray<string> },
    ];
    assert.deepStrictEqual(questions, ["column"]);
    // A long reply keeps its end, where the question is.
    assert.strictEqual(state.lastAssistantMessage.length, 4_000);
    assert.isTrue(state.lastAssistantMessage.endsWith("Which database should I use?"));
  }),
);

const WORKING = ThreadId.make("thread:working");
const FINISHED = ThreadId.make("thread:finished");

const makeHarness = Effect.gen(function* () {
  const events = yield* PubSub.unbounded<OrchestrationV2StoredEvent>({ replay: 16 });
  const state = {
    shells: new Map([
      [WORKING, shell(WORKING, { status: "running", activeRunId: "run-a", latestRunId: "run-a" })],
      [FINISHED, shell(FINISHED, { status: "completed", latestRunId: "run-b" })],
      [
        ThreadId.make("thread:subagent"),
        shell("thread:subagent", {
          status: "completed",
          latestRunId: "run-c",
          lineage: {
            parentThreadId: WORKING,
            relationshipToParent: "subagent",
            rootThreadId: WORKING,
          },
        }),
      ],
    ]),
    asked: [] as Array<string>,
    answer: "done" as ThreadTurnClassifier.FinishedTurnColumn,
  };
  // The threads, event log and decision model are this service's boundaries.
  const context = yield* Layer.build(
    ThreadBoardService.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.succeed(ThreadManagementService.ThreadManagementService, {
            getShellSnapshot: (options?: { readonly threadIds?: ReadonlyArray<ThreadId> }) =>
              Effect.sync(() => ({
                threads: [...state.shells.values()].filter(
                  (candidate) => options?.threadIds?.includes(candidate.id) ?? true,
                ),
                archivedThreads: [],
              })),
            getThreadSnapshotWindow: (threadId: ThreadId) =>
              Effect.succeed({
                projection: { thread: { title: threadId }, messages: [] },
              }),
          } as unknown as ThreadManagementService.ThreadManagementService["Service"]),
          Layer.succeed(EventSink.EventSinkV2, {
            latestSequence: () => Effect.succeed(0),
            stream: () => Stream.fromPubSub(events),
          } as unknown as EventSink.EventSinkV2["Service"]),
          Layer.succeed(ThreadTurnClassifier.ThreadTurnClassifier, {
            configured: Effect.succeed(true),
            configuredChanges: Stream.never,
            classify: (turn) =>
              Effect.sync(() => {
                state.asked.push(turn.title);
                return state.answer;
              }),
          }),
        ),
      ),
    ),
  );
  let sequence = 0;
  const publish = (type: string, threadId: ThreadId) =>
    PubSub.publish(events, {
      sequence: ++sequence,
      event: { type, threadId, payload: {} },
    } as unknown as OrchestrationV2StoredEvent);
  return {
    state,
    publish,
    service: Context.get(context, ThreadBoardService.ThreadBoardService),
  };
});

it.effect(
  "paints every open thread at once, then moves a finished one when the model has read it",
  () =>
    Effect.gen(function* () {
      const { state, publish, service } = yield* makeHarness;
      const frames = yield* Queue.unbounded<ThreadBoardFrame>();
      yield* service.watch.pipe(
        Stream.runForEach((frame) => Queue.offer(frames, frame)),
        Effect.forkScoped,
      );

      assert.deepStrictEqual(yield* Queue.take(frames), {
        placements: [
          { threadId: WORKING, column: "in_progress", source: "status" },
          { threadId: FINISHED, column: "review", source: "status" },
        ],
        removed: [],
        jevConfigured: true,
      });
      assert.deepStrictEqual(yield* Queue.take(frames), {
        placements: [{ threadId: FINISHED, column: "done", source: "jev" }],
        removed: [],
        jevConfigured: true,
      });

      // The working thread's turn ends: it waits in review, then goes where the model says.
      state.answer = "needs_you";
      state.shells.set(WORKING, shell(WORKING, { status: "completed", latestRunId: "run-a" }));
      yield* publish("run.updated", WORKING);
      assert.deepStrictEqual((yield* Queue.take(frames)).placements, [
        { threadId: WORKING, column: "review", source: "status" },
      ]);
      assert.deepStrictEqual((yield* Queue.take(frames)).placements, [
        { threadId: WORKING, column: "needs_you", source: "jev" },
      ]);

      state.shells.set(FINISHED, shell(FINISHED, { archivedAt: DateTime.makeUnsafe(0) }));
      yield* publish("thread.archived", FINISHED);
      assert.deepStrictEqual(yield* Queue.take(frames), {
        placements: [],
        removed: [FINISHED],
        jevConfigured: true,
      });
      // Once per finished run, and never for a subagent.
      assert.deepStrictEqual(state.asked, [FINISHED, WORKING]);
    }).pipe(Effect.scoped),
);
