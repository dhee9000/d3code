import {
  CommandId,
  EnvironmentId,
  GADGET_ASK_MAX_LENGTH,
  GADGET_PROJECT_MAX_LENGTH,
  GADGET_PROTOCOL_VERSION,
  GADGET_REQUEST_KEY_LENGTH,
  GADGET_TEXT_MAX_LENGTH,
  GADGET_THREAD_ID_MAX_LENGTH,
  GADGET_TITLE_MAX_LENGTH,
  type Gadget,
  type GadgetCommand,
  type GadgetDeviceMessage,
  GadgetError,
  type GadgetHello,
  type GadgetId,
  type GadgetPairRequest,
  type GadgetPairResult,
  type GadgetPairingCode,
  type GadgetPhase,
  type GadgetServerMessage,
  type GadgetThreadRow,
  type GadgetUpdateInput,
  MessageId,
  type ProjectId,
  type RuntimeRequestId,
  type ThreadId,
} from "@t3tools/contracts";
import { type AgentAwarenessPhase, projectThreadAwarenessV2 } from "@t3tools/shared/agentAwareness";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import type { AgentAwarenessThread } from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import {
  describePendingRequest,
  ThreadStatusSummaryService,
} from "../orchestration-v2/ThreadStatusSummaryService.ts";
import * as GadgetStore from "./GadgetStore.ts";

/** One live gadget connection: frames to write, and a handler for frames read. */
export interface GadgetSession {
  readonly outbound: Queue.Dequeue<GadgetServerMessage>;
  readonly receive: (message: GadgetDeviceMessage) => Effect.Effect<void>;
}

export class GadgetService extends Context.Service<
  GadgetService,
  {
    readonly createPairingCode: Effect.Effect<GadgetPairingCode>;
    readonly pair: (request: GadgetPairRequest) => Effect.Effect<GadgetPairResult, GadgetError>;
    readonly authenticate: (
      token: string,
    ) => Effect.Effect<Option.Option<GadgetStore.StoredGadget>, GadgetError>;
    readonly list: Effect.Effect<ReadonlyArray<Gadget>, GadgetError>;
    readonly update: (input: GadgetUpdateInput) => Effect.Effect<Gadget, GadgetError>;
    /** Forgets the gadget and closes its socket; its token stops working at once. */
    readonly revoke: (id: GadgetId) => Effect.Effect<void, GadgetError>;
    readonly open: (
      gadget: GadgetStore.StoredGadget,
      hello: GadgetHello,
    ) => Effect.Effect<GadgetSession, never, Scope.Scope>;
  }
>()("t3/gadget/GadgetService") {}

// A person pressing buttons stays far under this; a stuck or hostile gadget does not.
const COMMAND_LIMIT = 20;
const COMMAND_WINDOW_MS = 10_000;
// A finished thread stays on a gadget this long, then stops taking a row.
const FINISHED_ROW_MAX_AGE_MS = 12 * 60 * 60 * 1000;
// Lets a burst of events for one thread settle into one read and one frame.
const REFRESH_SETTLE = "250 millis";
const ASK_SNAPSHOT_ROW_LIMIT = 60;

const PHASE_BY_AWARENESS: Record<AgentAwarenessPhase, GadgetPhase | null> = {
  starting: "working",
  running: "working",
  waiting_for_approval: "approval",
  waiting_for_input: "input",
  completed: "done",
  failed: "failed",
  stale: null,
};

// Most urgent first: what needs the owner, then what went wrong, then what finished.
const PHASE_ORDER: ReadonlyArray<GadgetPhase> = ["approval", "input", "failed", "done", "working"];

/** Cuts by code point so a multi-byte character is never split on the wire. */
export function clipGadgetText(text: string, maxLength: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const points = Array.from(flat);
  return points.length <= maxLength ? flat : `${points.slice(0, maxLength - 1).join("")}…`;
}

export interface GadgetBoardEntry {
  readonly projectId: ProjectId;
  /** The pending request the row's short key stands for. */
  readonly requestId: RuntimeRequestId | null;
  readonly row: GadgetThreadRow;
}

/** The row a thread takes on a gadget, or null when it has nothing to show there. */
function projectGadgetEntry(input: {
  readonly thread: AgentAwarenessThread;
  readonly projectTitle: string;
  readonly ask: string | undefined;
  readonly nowMs: number;
}): GadgetBoardEntry | null {
  const { thread } = input;
  if (thread.archivedAt != null || thread.id.length > GADGET_THREAD_ID_MAX_LENGTH) return null;
  const awareness = projectThreadAwarenessV2({
    // Only the deep link uses it, and a gadget has no use for a link.
    environmentId: EnvironmentId.make("gadget"),
    project: { title: input.projectTitle },
    thread,
  });
  const phase = awareness === null ? null : PHASE_BY_AWARENESS[awareness.phase];
  if (phase === null) return null;
  const updatedMs = DateTime.toEpochMillis(thread.updatedAt);
  if (
    (phase === "done" || phase === "failed") &&
    input.nowMs - updatedMs > FINISHED_ROW_MAX_AGE_MS
  ) {
    return null;
  }
  const request = thread.pendingRuntimeRequest;
  const waiting = (phase === "approval" || phase === "input") && request !== null;
  return {
    projectId: thread.projectId,
    requestId: waiting ? request.id : null,
    row: {
      id: thread.id,
      title: clipGadgetText(thread.title, GADGET_TITLE_MAX_LENGTH),
      project: clipGadgetText(input.projectTitle, GADGET_PROJECT_MAX_LENGTH),
      phase,
      ...(waiting
        ? { request: GadgetStore.sha256Hex(request.id).slice(0, GADGET_REQUEST_KEY_LENGTH) }
        : {}),
      ...(waiting && input.ask !== undefined
        ? { ask: clipGadgetText(input.ask, GADGET_ASK_MAX_LENGTH) }
        : {}),
      at: Math.floor(updatedMs / 1000),
    },
  };
}

/** The rows one gadget shows: its followed projects, most urgent first, no more than it asked for. */
export function selectGadgetRows(
  entries: Iterable<GadgetBoardEntry>,
  gadget: Pick<GadgetStore.StoredGadget, "projectIds">,
  limit: number,
): ReadonlyArray<GadgetThreadRow> {
  const rows: Array<GadgetThreadRow> = [];
  for (const entry of entries) {
    if (gadget.projectIds.length === 0 || gadget.projectIds.includes(entry.projectId)) {
      rows.push(entry.row);
    }
  }
  return rows
    .sort(
      (left, right) =>
        PHASE_ORDER.indexOf(left.phase) - PHASE_ORDER.indexOf(right.phase) || right.at - left.at,
    )
    .slice(0, limit);
}

const rowFingerprint = (row: GadgetThreadRow) => JSON.stringify(row);

interface Connection {
  readonly gadgetId: GadgetId;
  readonly outbound: Queue.Queue<GadgetServerMessage>;
  readonly changed: Queue.Queue<void>;
  battery: number | null;
}

export const layer = Layer.effect(
  GadgetService,
  Effect.gen(function* () {
    const store = yield* GadgetStore.GadgetStore;
    const threads = yield* ThreadManagementService.ThreadManagementService;
    const projects = yield* ProjectStore.ProjectStoreV2;
    const summaries = yield* ThreadStatusSummaryService;
    const random = yield* SecureRandom.SecureRandom;

    const connections = new Set<Connection>();
    const board = new Map<ThreadId, GadgetBoardEntry>();
    const dirty = new Set<ThreadId>();
    const wake = yield* Queue.sliding<void>(1);
    const boardLock = yield* Semaphore.make(1);
    // The board is only kept current while a gadget is connected.
    let boardLoaded = false;

    const nowMs = Effect.map(DateTime.now, DateTime.toEpochMillis);
    const newCommandId = Effect.map(random.uuidV4(), (uuid) => CommandId.make(`gadget:${uuid}`));

    const notify = Effect.suspend(() =>
      Effect.forEach(connections, (connection) => Queue.offer(connection.changed, undefined), {
        discard: true,
      }),
    );

    const readEntry = Effect.fn("GadgetService.readEntry")(function* (
      thread: AgentAwarenessThread,
    ) {
      const project = yield* projects.get(thread.projectId);
      if (Option.isNone(project)) return null;
      const request = thread.pendingRuntimeRequest;
      const ask =
        request === null || request.kind === "auth_refresh"
          ? undefined
          : yield* threads
              .getThreadSnapshotWindow(thread.id, { rowLimit: ASK_SNAPSHOT_ROW_LIMIT })
              .pipe(
                Effect.map(({ projection }) => describePendingRequest(projection)),
                Effect.orElseSucceed(() => undefined),
              );
      return projectGadgetEntry({
        thread,
        projectTitle: project.value.title,
        ask,
        nowMs: yield* nowMs,
      });
    });

    const loadBoard = Effect.fn("GadgetService.loadBoard")(function* () {
      const completedAfter = DateTime.formatIso(
        DateTime.makeUnsafe((yield* nowMs) - FINISHED_ROW_MAX_AGE_MS),
      );
      const snapshot = yield* threads.getAgentAwarenessSnapshot(undefined, { completedAfter });
      board.clear();
      for (const thread of snapshot.threads) {
        const entry = yield* readEntry(thread);
        if (entry !== null) board.set(thread.id, entry);
      }
      boardLoaded = true;
    });

    const refreshThread = Effect.fn("GadgetService.refreshThread")(function* (threadId: ThreadId) {
      const snapshot = yield* threads.getAgentAwarenessSnapshot(threadId);
      const thread = snapshot.threads[0];
      const entry = thread === undefined ? null : yield* readEntry(thread);
      if (entry === null) board.delete(threadId);
      else board.set(threadId, entry);
    });

    // One reader for every gadget: events only mark threads, and the marks are read in batches.
    yield* Stream.runForEach(threads.streamDomainEvents, (event) => {
      if (
        connections.size === 0 ||
        !(
          event.type.startsWith("thread.") ||
          event.type.startsWith("run.") ||
          event.type.startsWith("runtime-request.")
        )
      ) {
        return Effect.void;
      }
      dirty.add(event.threadId);
      return Queue.offer(wake, undefined);
    }).pipe(
      Effect.catchCause((cause) => Effect.logWarning("gadget event reader stopped", { cause })),
      Effect.forkScoped,
    );
    yield* Effect.forever(
      Queue.take(wake).pipe(
        Effect.andThen(Effect.sleep(REFRESH_SETTLE)),
        Effect.andThen(
          Effect.suspend(() => {
            const threadIds = [...dirty];
            dirty.clear();
            if (!boardLoaded) return Effect.void;
            return Effect.forEach(threadIds, refreshThread, { discard: true }).pipe(
              Effect.andThen(notify),
              boardLock.withPermits(1),
            );
          }),
        ),
        Effect.catchCause((cause) => Effect.logWarning("gadget board refresh failed", { cause })),
      ),
    ).pipe(Effect.forkScoped);

    const toGadget = (stored: GadgetStore.StoredGadget): Gadget => {
      const live = [...connections].find((connection) => connection.gadgetId === stored.id);
      return {
        id: stored.id,
        name: stored.name,
        permissions: stored.permissions,
        projectIds: stored.projectIds,
        createdAt: stored.createdAt,
        lastSeenAt: stored.lastSeenAt,
        board: stored.board,
        firmware: stored.firmware,
        connected: live !== undefined,
        battery: live?.battery ?? null,
      };
    };

    const closeConnections = (id: GadgetId) =>
      Effect.forEach(
        [...connections].filter((connection) => connection.gadgetId === id),
        (connection) =>
          Queue.offer(connection.outbound, {
            t: "bye",
            reason: "revoked",
            v: GADGET_PROTOCOL_VERSION,
          }),
        { discard: true },
      );

    const perform = Effect.fn("GadgetService.perform")(function* (
      gadget: GadgetStore.StoredGadget,
      connection: Connection,
      command: GadgetCommand,
    ) {
      const refused = (message: string) => new GadgetError({ reason: "forbidden", message });
      const failed = (message: string) => (cause: unknown) =>
        Effect.logWarning(message, { cause }).pipe(
          Effect.andThen(Effect.fail(new GadgetError({ reason: "failed", message }))),
        );
      // Permissions are read fresh so a change in Settings applies to a connected gadget.
      const current = yield* store.get(gadget.id);
      const entry = board.get(command.thread);
      if (
        entry === undefined ||
        (current.projectIds.length > 0 && !current.projectIds.includes(entry.projectId))
      ) {
        return yield* new GadgetError({ reason: "not_found", message: "That thread is gone." });
      }
      switch (command.t) {
        case "approve":
        case "decline": {
          if (!current.permissions.respond) return yield* refused("This gadget may not answer.");
          if (
            entry.requestId === null ||
            entry.row.request !== command.request ||
            entry.row.phase !== "approval"
          ) {
            return yield* new GadgetError({
              reason: "invalid",
              message: "That request is no longer waiting.",
            });
          }
          yield* threads
            .dispatch({
              type: "runtime-request.respond",
              commandId: yield* newCommandId,
              threadId: command.thread,
              requestId: entry.requestId,
              decision: command.t === "approve" ? "accept" : "decline",
              createdBy: "user",
              creationSource: "server",
            })
            .pipe(Effect.catch(failed("Could not answer the request.")));
          return;
        }
        case "stop": {
          if (!current.permissions.stop) return yield* refused("This gadget may not stop threads.");
          yield* threads
            .interruptThread({
              projectId: entry.projectId,
              commandId: yield* newCommandId,
              threadId: command.thread,
              reason: "Stopped from a companion gadget.",
            })
            .pipe(Effect.catch(failed("Could not stop the thread.")));
          return;
        }
        case "send": {
          if (!current.permissions.send)
            return yield* refused("This gadget may not send messages.");
          yield* threads
            .sendToThread({
              projectId: entry.projectId,
              commandId: yield* newCommandId,
              threadId: command.thread,
              messageId: MessageId.make(yield* random.uuidV4()),
              text: command.text,
              attachments: [],
              mode: "auto",
              createdBy: "user",
              creationSource: "server",
            })
            .pipe(Effect.catch(failed("Could not send the message.")));
          return;
        }
        case "summarize": {
          const summary = yield* summaries
            .summarize(command.thread)
            .pipe(Effect.catch(failed("Could not summarize the thread.")));
          yield* Queue.offer(connection.outbound, {
            t: "summary",
            thread: command.thread,
            text: clipGadgetText(summary.summary, GADGET_TEXT_MAX_LENGTH),
          });
          return;
        }
      }
    });

    const open: GadgetService["Service"]["open"] = Effect.fn("GadgetService.open")(
      function* (gadget, hello) {
        const outbound = yield* Queue.unbounded<GadgetServerMessage>();
        if (hello.v !== GADGET_PROTOCOL_VERSION) {
          yield* Queue.offer(outbound, { t: "bye", reason: "version", v: GADGET_PROTOCOL_VERSION });
          return { outbound, receive: () => Effect.void };
        }
        const connection: Connection = {
          gadgetId: gadget.id,
          outbound,
          changed: yield* Queue.sliding<void>(1),
          battery: null,
        };
        yield* Effect.acquireRelease(
          Effect.sync(() => connections.add(connection)),
          () =>
            Effect.sync(() => {
              connections.delete(connection);
              // Nobody keeps an unwatched board current, so the next gadget reloads it.
              if (connections.size === 0) boardLoaded = false;
            }),
        );
        yield* store
          .markSeen(gadget.id, { board: hello.board, firmware: hello.fw })
          .pipe(Effect.ignore);
        yield* Queue.offer(outbound, {
          t: "welcome",
          v: GADGET_PROTOCOL_VERSION,
          name: gadget.name,
          time: Math.floor((yield* nowMs) / 1000),
          can: gadget.permissions,
        });
        yield* Effect.suspend(() => (boardLoaded ? Effect.void : loadBoard())).pipe(
          boardLock.withPermits(1),
          Effect.catchCause((cause) => Effect.logWarning("gadget board load failed", { cause })),
        );

        const sent = new Map<ThreadId, string>();
        const sync = Effect.gen(function* () {
          const current = yield* store.get(gadget.id).pipe(Effect.orElseSucceed(() => gadget));
          const rows = selectGadgetRows(board.values(), current, hello.caps.rows);
          const visible = new Set(rows.map((row) => row.id));
          for (const id of sent.keys()) {
            if (visible.has(id)) continue;
            sent.delete(id);
            yield* Queue.offer(outbound, { t: "gone", id });
          }
          for (const row of rows) {
            const encoded = rowFingerprint(row);
            if (sent.get(row.id) === encoded) continue;
            sent.set(row.id, encoded);
            yield* Queue.offer(outbound, { t: "thread", row });
          }
        });
        yield* sync;
        yield* Effect.forever(Queue.take(connection.changed).pipe(Effect.andThen(sync))).pipe(
          Effect.forkScoped,
        );

        const commands = GadgetStore.makeRateWindow(COMMAND_LIMIT, COMMAND_WINDOW_MS);
        const admit = Effect.flatMap(nowMs, (now) => {
          if (commands.full(now)) {
            return Effect.fail(
              new GadgetError({ reason: "forbidden", message: "Too many commands. Slow down." }),
            );
          }
          commands.record(now);
          return Effect.void;
        });
        const receive: GadgetSession["receive"] = (message) => {
          if (message.t === "hello") return Effect.void;
          if (message.t === "status") {
            connection.battery = message.battery ?? null;
            return Effect.void;
          }
          return admit.pipe(
            Effect.andThen(perform(gadget, connection, message)),
            Effect.matchEffect({
              onSuccess: () => Queue.offer(outbound, { t: "ack", id: message.id, ok: true }),
              onFailure: (error) =>
                Queue.offer(outbound, {
                  t: "ack",
                  id: message.id,
                  ok: false,
                  error: error.message,
                }),
            }),
            Effect.asVoid,
          );
        };
        return { outbound, receive };
      },
    );

    return GadgetService.of({
      createPairingCode: store.createPairingCode,
      pair: store.pair,
      authenticate: store.findByToken,
      list: Effect.map(store.list, (gadgets) => gadgets.map(toGadget)),
      update: Effect.fn("GadgetService.update")(function* (input) {
        const { id, ...changes } = input;
        const updated = yield* store.write({ ...(yield* store.get(id)), ...changes });
        yield* notify;
        return toGadget(updated);
      }),
      revoke: Effect.fn("GadgetService.revoke")(function* (id) {
        yield* store.remove(id);
        yield* closeConnections(id);
      }),
      open,
    });
  }),
);
