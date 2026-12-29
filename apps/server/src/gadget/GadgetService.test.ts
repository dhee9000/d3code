import { assert, it } from "@effect/vitest";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  GADGET_DEFAULT_SETTINGS,
  type GadgetBinding,
  type GadgetCapabilities,
  type GadgetPhase,
} from "@t3tools/contracts/gadget";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";

import * as DateTime from "effect/DateTime";

import type * as GadgetLinkedThreads from "./GadgetLinkedThreads.ts";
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

it("settings are refused when they bind a control or gesture the gadget does not have", () => {
  const caps: GadgetCapabilities = {
    display: null,
    rows: 4,
    led: true,
    haptic: false,
    mic: false,
    speaker: false,
    controls: [
      { id: 9, kind: "button", label: "Boot" },
      { id: 2, kind: "dial", label: "Dial" },
    ],
  };
  const refuse = (binds: ReadonlyArray<GadgetBinding>, known: GadgetCapabilities | null = caps) =>
    GadgetService.refuseGadgetSettings({ ...GADGET_DEFAULT_SETTINGS, binds }, known);
  assert.isNull(refuse([]));
  assert.isNull(
    refuse([
      { c: 9, g: "triple", a: "decline" },
      { c: 2, g: "cw", a: "down" },
    ]),
  );
  assert.isNotNull(refuse([{ c: 7, g: "tap", a: "ok" }]));
  assert.isNotNull(refuse([{ c: 2, g: "hold", a: "approve" }]));
  // One gesture may do two things, as a hold both approves and stops, but not the same thing twice.
  assert.isNull(
    refuse([
      { c: 9, g: "hold", a: "approve" },
      { c: 9, g: "hold", a: "stop" },
    ]),
  );
  assert.isNotNull(
    refuse([
      { c: 9, g: "tap", a: "ok" },
      { c: 9, g: "tap", a: "ok" },
    ]),
  );
  // Firmware from before settings reports no controls and cannot turn its screen.
  const { controls: _controls, ...old } = caps;
  assert.isNotNull(refuse([{ c: 9, g: "tap", a: "ok" }], old));
  assert.isNotNull(
    GadgetService.refuseGadgetSettings({ ...GADGET_DEFAULT_SETTINGS, rotation: 1 }, old),
  );
  // Nothing is known about a gadget that has never connected.
  assert.isNull(refuse([{ c: 7, g: "tap", a: "ok" }], null));
});

it("a linked environment's thread never carries a request key, so the gadget cannot approve it", () => {
  const threadId = ThreadId.make("thread:linked");
  const shell = {
    id: threadId,
    projectId: ProjectId.make("project-1"),
    title: "Linked",
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
    archivedAt: null,
    deletedAt: null,
    status: "running",
    activityRunStatus: "running",
    pendingRuntimeRequest: { id: "req_1", kind: "command", createdAt: DateTime.makeUnsafe(0) },
    settledOverride: null,
    modelSelection: { instanceId: "codex", model: "gpt" },
    updatedAt: DateTime.makeUnsafe(1_000),
  } as unknown as OrchestrationV2ThreadShell;
  const linked = {
    environmentId: EnvironmentId.make("env-laptop"),
    environmentLabel: "Laptop",
    threadId,
    projectId: ProjectId.make("project-1"),
    projectTitle: "Project",
    title: "Linked",
    status: "running",
    updatedMs: 1_000,
    detail: { shell, ask: "Run rm?" },
  } satisfies GadgetLinkedThreads.LinkedGadgetThread;
  const entry = GadgetService.projectLinkedGadgetEntry(linked, 2_000);
  assert.strictEqual(entry?.row.phase, "approval");
  assert.isNull(entry?.requestId);
  assert.isUndefined(entry?.row.request);
  assert.strictEqual(entry?.row.ask, "Answer on Laptop: Run rm?");
  // Before the thread itself has been read, the list alone only says it is at work.
  assert.strictEqual(
    GadgetService.projectLinkedGadgetEntry({ ...linked, detail: null }, 2_000)?.row.phase,
    "working",
  );
  // Its project id is the other environment's, even when it matches one here.
  const scoped = { projectIds: [ProjectId.make("project-1")] };
  assert.deepStrictEqual(GadgetService.selectGadgetRows([entry!], scoped, 8), []);
  assert.lengthOf(GadgetService.selectGadgetRows([entry!], { projectIds: [] }, 8), 1);
});
