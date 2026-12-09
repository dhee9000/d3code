import {
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadShell,
  type TextGenerationError,
  type ThreadId,
  type ThreadStatusPhase,
  ThreadStatusSummaryError,
  type ThreadStatusSummaryResult,
} from "@t3tools/contracts";
import { formatThreadTitleContext } from "@t3tools/provider-core/server/threadTitleContext";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as ProjectStore from "./ProjectStore.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";

/**
 * A short spoken-register account of what a thread is doing and what it needs, for a reader who
 * cannot see the screen: a companion device, a screen reader, or an agent checking on a sibling.
 */
export class ThreadStatusSummaryService extends Context.Service<
  ThreadStatusSummaryService,
  {
    readonly summarize: (
      threadId: ThreadId,
    ) => Effect.Effect<ThreadStatusSummaryResult, ThreadStatusSummaryError | TextGenerationError>;
  }
>()("t3/orchestration-v2/ThreadStatusSummaryService") {}

// Enough recent rows to hold the pending request and the last exchanges without paging a long thread.
const SNAPSHOT_ROW_LIMIT = 60;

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

const make = Effect.gen(function* () {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const textGeneration = yield* TextGeneration.TextGeneration;
  const fileSystem = yield* FileSystem.FileSystem;

  const summarize: ThreadStatusSummaryService["Service"]["summarize"] = Effect.fn(
    "ThreadStatusSummaryService.summarize",
  )(function* (threadId) {
    const failed = (message: string) => (cause: unknown) =>
      new ThreadStatusSummaryError({ threadId, message, cause });
    const shell = yield* threads
      .getThreadShell(threadId)
      .pipe(Effect.mapError(failed("Failed to load the thread.")));
    if (shell === null || shell.deletedAt !== null) {
      return yield* new ThreadStatusSummaryError({
        threadId,
        message: "This thread is no longer available.",
      });
    }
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
    const phase = resolveThreadStatusPhase(shell);
    const pendingRequest = describePendingRequest(projection);
    // Storage cleanup removes worktrees but keeps the path; CLIs cannot spawn in a missing cwd.
    const worktreePath = shell.worktreePath;
    const worktreeExists =
      worktreePath !== null &&
      (yield* fileSystem.exists(worktreePath).pipe(Effect.orElseSucceed(() => false)));
    const generated = yield* textGeneration.generateThreadStatusSummary({
      cwd: worktreeExists ? worktreePath : project.value.workspaceRoot,
      title: shell.title,
      statusLabel: STATUS_LABELS[phase],
      pendingRequest,
      lastError: shell.lastError ?? undefined,
      conversation: formatThreadTitleContext(projection.messages).message,
      modelSelection: settings.textGenerationModelSelection,
      projectId: shell.projectId,
    });
    return {
      threadId,
      title: shell.title,
      phase,
      summary: generated.summary,
      ...(pendingRequest === undefined ? {} : { pendingRequest }),
    };
  });

  return ThreadStatusSummaryService.of({ summarize });
});

export const layer = Layer.effect(ThreadStatusSummaryService, make);
