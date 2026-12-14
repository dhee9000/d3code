import { assert, it } from "@effect/vitest";
import { type GadgetPhase, ProjectId, ThreadId } from "@t3tools/contracts";

import * as GadgetService from "./GadgetService.ts";

const entry = (id: string, phase: GadgetPhase, at: number, project = "project-1") => ({
  projectId: ProjectId.make(project),
  requestId: null,
  row: { id: ThreadId.make(id), title: id, project, phase, at },
});

it("a gadget gets its followed projects' threads, the ones needing its owner first", () => {
  const entries = [
    entry("working", "working", 50),
    entry("done", "done", 40),
    entry("older-approval", "approval", 10),
    entry("approval", "approval", 20),
    entry("question", "input", 30),
    entry("elsewhere", "approval", 99, "project-2"),
  ];
  const ids = (projectIds: ReadonlyArray<string>, limit: number) =>
    GadgetService.selectGadgetRows(
      entries,
      { projectIds: projectIds.map((id) => ProjectId.make(id)) },
      limit,
    ).map((row) => row.id);
  assert.deepStrictEqual(ids(["project-1"], 4), ["approval", "older-approval", "question", "done"]);
  assert.strictEqual(ids([], 16)[0], "elsewhere");
});

it("a row carries its thread's running summary only while it is in the phase the summary describes", () => {
  const lines = new Map([
    [ThreadId.make("working"), { text: "Running the tests.", phase: "working" as const }],
    [ThreadId.make("done"), { text: "Running the tests.", phase: "working" as const }],
  ]);
  const rows = GadgetService.selectGadgetRows(
    [entry("working", "working", 50), entry("done", "done", 40)],
    { projectIds: [] },
    16,
    lines,
  );
  assert.deepStrictEqual(
    rows.map((row) => [row.id, row.line]),
    [
      ["done", undefined],
      ["working", "Running the tests."],
    ],
  );
});

it("text is cut by character, never through one", () => {
  assert.strictEqual(GadgetService.clipGadgetText("  a\n b  ", 10), "a b");
  assert.strictEqual(GadgetService.clipGadgetText("😀😀😀😀", 3), "😀😀…");
});
