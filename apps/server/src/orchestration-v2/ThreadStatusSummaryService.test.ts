import { assert, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import type {
  OrchestrationV2ThreadProjection,
  OrchestrationV2ThreadShell,
} from "@t3tools/contracts";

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
