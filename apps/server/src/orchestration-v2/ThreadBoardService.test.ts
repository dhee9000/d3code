import { assert, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2StoredEvent,
  OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import {
  THREAD_BOARD_ACTIVITIES,
  THREAD_BOARD_DOMAINS,
  type ThreadBoardFrame,
} from "@t3tools/contracts/threadBoard";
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
import { languagesOfPaths } from "./threadBoardLanguages.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";
import * as ThreadTurnClassifier from "./ThreadTurnClassifier.ts";
import { readBoardTurn } from "./ThreadTurnClassifier.ts";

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

it("names the languages of the files a thread touched, most files first", () => {
  assert.deepStrictEqual(
    languagesOfPaths([
      "apps/web/src/Board.tsx",
      "apps/web/src/Board.tsx",
      "apps/web/src/board.ts",
      "apps/server/main.rs",
      "apps/web/src/board.css",
      "README.md",
      "Dockerfile",
      ".gitignore",
      "assets/logo.png",
    ]),
    // Capped at three; a repeated file counts once and ties go by name.
    ["TypeScript", "CSS", "Docker"],
  );
  assert.deepStrictEqual(languagesOfPaths(["LICENSE", "bin/run"]), []);
});

it.effect("asks the decision model every question about a turn in one request", () =>
  Effect.gen(function* () {
    const asked: Array<{
      state: { lastAssistantMessage: string };
      questions: ReadonlyArray<string>;
    }> = [];
    const classify = (label: string, labels: ReadonlyArray<string>) => ({
      _tag: "Classify" as const,
      label,
      probabilities: Object.fromEntries(labels.map((each) => [each, each === label ? 1 : 0])),
    });
    const model = yield* DecisionModel.make({
      decide: ({ state, decisions }) =>
        Effect.sync(() => {
          const questions = Object.keys(decisions);
          asked.push({ state: state as { lastAssistantMessage: string }, questions });
          const answers = {
            column: classify("needs_you", ["needs_you", "review", "done"]),
            activity: classify("triaging", THREAD_BOARD_ACTIVITIES),
            domain: classify("backend", THREAD_BOARD_DOMAINS),
          };
          return {
            answers: Object.fromEntries(
              questions.map((question) => [question, answers[question as keyof typeof answers]]),
            ),
            usage: { inputTokens: 1, outputTokens: 0 },
          };
        }),
    });
    const turn = {
      title: "Fix the login bug",
      lastUserMessage: "fix it",
      lastAssistantMessage: `Looking at the session code. ${"x".repeat(5_000)} Which database should I use?`,
    };
    const read = (kind: "running" | "finished") =>
      readBoardTurn({ kind, ...turn }).pipe(
        Effect.provideService(DecisionModel.DecisionModel, model),
      );

    assert.deepStrictEqual(yield* read("finished"), {
      column: "needs_you",
      activity: "triaging",
      domain: "backend",
    });
    // A running turn has no column to decide.
    assert.deepStrictEqual(yield* read("running"), { activity: "triaging", domain: "backend" });
    assert.deepStrictEqual(
      asked.map((request) => request.questions),
      [
        ["column", "activity", "domain"],
        ["activity", "domain"],
      ],
    );
    // A finished reply keeps its end, where the question is; a running one its start.
    assert.strictEqual(asked[0]?.state.lastAssistantMessage.length, 4_000);
    assert.isTrue(asked[0]?.state.lastAssistantMessage.endsWith("Which database should I use?"));
    assert.isTrue(asked[1]?.state.lastAssistantMessage.startsWith("Looking at the session code."));
    assert.strictEqual(asked[1]?.state.lastAssistantMessage.length, 1_000);
  }),
);

const WORKING = ThreadId.make("thread:working");
const FINISHED = ThreadId.make("thread:finished");

const makeHarness = (jevConfigured: boolean) =>
  Effect.gen(function* () {
    const events = yield* PubSub.unbounded<OrchestrationV2StoredEvent>({ replay: 16 });
    const state = {
      shells: new Map([
        [
          WORKING,
          shell(WORKING, { status: "running", activeRunId: "run-a", latestRunId: "run-a" }),
        ],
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
      column: "done" as ThreadTurnClassifier.FinishedTurnColumn,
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
                  projection: {
                    thread: { title: threadId },
                    messages: [],
                    turnItems: [
                      { type: "file_change", fileName: "src/board.ts" },
                      { type: "command_execution", input: "ls" },
                    ],
                  },
                }),
            } as unknown as ThreadManagementService.ThreadManagementService["Service"]),
            Layer.succeed(EventSink.EventSinkV2, {
              latestSequence: () => Effect.succeed(0),
              stream: () => Stream.fromPubSub(events),
            } as unknown as EventSink.EventSinkV2["Service"]),
            Layer.succeed(ThreadTurnClassifier.ThreadTurnClassifier, {
              configured: Effect.succeed(jevConfigured),
              configuredChanges: Stream.never,
              classify: (turn) =>
                Effect.sync(() => {
                  state.asked.push(`${turn.kind}:${turn.title}`);
                  return turn.kind === "running"
                    ? { activity: "writing_code" as const, domain: "frontend" as const }
                    : {
                        column: state.column,
                        activity: "testing" as const,
                        domain: "frontend" as const,
                      };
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
    const frames = yield* Queue.unbounded<ThreadBoardFrame>();
    yield* Context.get(context, ThreadBoardService.ThreadBoardService).watch.pipe(
      Stream.runForEach((frame) => Queue.offer(frames, frame)),
      Effect.forkScoped,
    );
    /** The next `count` single-thread frames' placements, by thread: two reads may land in either order. */
    const takePlacements = (count: number) =>
      Queue.takeN(frames, count).pipe(
        Effect.map((taken) =>
          taken
            .flatMap((frame) => frame.placements)
            .toSorted((left, right) => right.threadId.localeCompare(left.threadId)),
        ),
      );
    return { state, publish, frames, takePlacements };
  });

const languages = ["TypeScript"];

it.effect(
  "paints every open thread at once, then adds what the model read of each running and finished turn",
  () =>
    Effect.gen(function* () {
      const { state, publish, frames, takePlacements } = yield* makeHarness(true);

      assert.deepStrictEqual(yield* Queue.take(frames), {
        placements: [
          { threadId: WORKING, column: "in_progress", source: "status" },
          { threadId: FINISHED, column: "review", source: "status" },
        ],
        removed: [],
        jevConfigured: true,
      });
      assert.deepStrictEqual(yield* takePlacements(2), [
        {
          threadId: WORKING,
          column: "in_progress",
          source: "status",
          activity: "writing_code",
          domain: "frontend",
          languages,
        },
        {
          threadId: FINISHED,
          column: "done",
          source: "jev",
          activity: "testing",
          domain: "frontend",
          languages,
        },
      ]);

      // The working thread's turn ends: it waits in review, still showing what it was doing, then
      // goes where the model says with the finished turn's reading in place of the running one.
      state.column = "needs_you";
      state.shells.set(WORKING, shell(WORKING, { status: "completed", latestRunId: "run-a" }));
      yield* publish("run.updated", WORKING);
      assert.deepStrictEqual(yield* takePlacements(2), [
        {
          threadId: WORKING,
          column: "review",
          source: "status",
          activity: "writing_code",
          domain: "frontend",
          languages,
        },
        {
          threadId: WORKING,
          column: "needs_you",
          source: "jev",
          activity: "testing",
          domain: "frontend",
          languages,
        },
      ]);

      state.shells.set(FINISHED, shell(FINISHED, { archivedAt: DateTime.makeUnsafe(0) }));
      yield* publish("thread.archived", FINISHED);
      assert.deepStrictEqual(yield* Queue.take(frames), {
        placements: [],
        removed: [FINISHED],
        jevConfigured: true,
      });
      // Once per running turn and once per finished one, and never for a subagent.
      assert.deepStrictEqual(state.asked.toSorted(), [
        `finished:${FINISHED}`,
        `finished:${WORKING}`,
        `running:${WORKING}`,
      ]);
    }).pipe(Effect.scoped),
);

it.effect("without a Jev key a thread shows its languages and no kind of work", () =>
  Effect.gen(function* () {
    const { state, frames, takePlacements } = yield* makeHarness(false);
    assert.strictEqual((yield* Queue.take(frames)).jevConfigured, false);
    assert.deepStrictEqual(yield* takePlacements(2), [
      { threadId: WORKING, column: "in_progress", source: "status", languages },
      { threadId: FINISHED, column: "review", source: "status", languages },
    ]);
    assert.deepStrictEqual(state.asked, []);
  }).pipe(Effect.scoped),
);
