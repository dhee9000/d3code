import {
  CommandId,
  EnvironmentId,
  MessageId,
  type ProjectId,
  type RuntimeRequestId,
  type ThreadId,
} from "@t3tools/contracts/baseSchemas";
import {
  type Gadget,
  GADGET_ASK_MAX_LENGTH,
  gadgetGestureAllows,
  GADGET_GESTURES_BY_CONTROL_KIND,
  GADGET_LINE_MAX_LENGTH,
  GADGET_PROJECT_MAX_LENGTH,
  GADGET_PROTOCOL_VERSION,
  GADGET_REQUEST_KEY_LENGTH,
  GADGET_TEXT_MAX_LENGTH,
  GADGET_THREAD_ID_MAX_LENGTH,
  GADGET_TITLE_MAX_LENGTH,
  type GadgetCapabilities,
  type GadgetCommand,
  type GadgetDeviceMessage,
  GadgetError,
  type GadgetHello,
  type GadgetId,
  type GadgetPairingCode,
  type GadgetPairRequest,
  type GadgetPairResult,
  type GadgetPhase,
  type GadgetServerMessage,
  type GadgetSettings,
  type GadgetThreadRow,
  type GadgetUpdateInput,
} from "@t3tools/contracts/gadget";
import { type AgentAwarenessPhase, projectThreadAwarenessV2 } from "@t3tools/shared/agentAwareness";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import type { AgentAwarenessThread } from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import {
  describePendingRequest,
  ThreadStatusSummaryService,
} from "../orchestration-v2/ThreadStatusSummaryService.ts";
import * as GadgetLinkedThreads from "./GadgetLinkedThreads.ts";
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
// A linked environment only answers when asked, so its threads are as fresh as this.
const LINKED_POLL = "5 seconds";
// Finished threads cost the linked environment a read of every open thread, so they are asked for
// when a live thread stops being live and otherwise this seldom.
const LINKED_FINISHED_EVERY_POLLS = 12;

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
  /** Set for a thread on a linked environment, which is read and stopped over the link. */
  readonly linked?: { readonly environmentId: EnvironmentId; readonly label: string };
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

const PHASE_BY_LINKED_STATUS: Record<
  GadgetLinkedThreads.LinkedGadgetThread["status"],
  GadgetPhase | null
> = {
  queued: "working",
  preparing: "working",
  starting: "working",
  running: "working",
  waiting: "working",
  completed: "done",
  failed: "failed",
  idle: null,
  interrupted: null,
  cancelled: null,
  rolled_back: null,
};

/**
 * The row a linked environment's thread takes. It never carries a request key: a link cannot
 * answer a permission request, and a gadget offers to approve only a row that has one.
 */
export function projectLinkedGadgetEntry(
  thread: GadgetLinkedThreads.LinkedGadgetThread,
  nowMs: number,
): GadgetBoardEntry | null {
  const linked = { environmentId: thread.environmentId, label: thread.environmentLabel };
  if (thread.detail !== null) {
    const entry = projectGadgetEntry({
      thread: thread.detail.shell,
      projectTitle: thread.projectTitle,
      ask: thread.detail.ask,
      nowMs,
    });
    if (entry === null) return null;
    const { request: _request, ask, ...row } = entry.row;
    const where = `Answer on ${thread.environmentLabel}`;
    return {
      projectId: thread.projectId,
      requestId: null,
      linked,
      row:
        entry.requestId === null
          ? row
          : {
              ...row,
              ask: clipGadgetText(
                ask === undefined ? where : `${where}: ${ask}`,
                GADGET_ASK_MAX_LENGTH,
              ),
            },
    };
  }
  const phase = PHASE_BY_LINKED_STATUS[thread.status];
  if (
    phase === null ||
    thread.threadId.length > GADGET_THREAD_ID_MAX_LENGTH ||
    Number.isNaN(thread.updatedMs) ||
    ((phase === "done" || phase === "failed") && nowMs - thread.updatedMs > FINISHED_ROW_MAX_AGE_MS)
  ) {
    return null;
  }
  return {
    projectId: thread.projectId,
    requestId: null,
    linked,
    row: {
      id: thread.threadId,
      title: clipGadgetText(thread.title, GADGET_TITLE_MAX_LENGTH),
      project: clipGadgetText(thread.projectTitle, GADGET_PROJECT_MAX_LENGTH),
      phase,
      at: Math.floor(thread.updatedMs / 1000),
    },
  };
}

/** A thread's running summary, and the phase its row was in when the summary arrived. */
export interface GadgetStatusLine {
  readonly text: string;
  readonly phase: GadgetPhase;
}

/** The rows one gadget shows: its followed projects, most urgent first, no more than it asked for. */
export function selectGadgetRows(
  entries: Iterable<GadgetBoardEntry>,
  gadget: Pick<GadgetStore.StoredGadget, "projectIds">,
  limit: number,
  lines: ReadonlyMap<ThreadId, GadgetStatusLine> = new Map(),
): ReadonlyArray<GadgetThreadRow> {
  const rows: Array<GadgetThreadRow> = [];
  for (const entry of entries) {
    if (gadgetFollows(gadget, entry)) rows.push(entry.row);
  }
  return rows
    .sort(
      (left, right) =>
        PHASE_ORDER.indexOf(left.phase) - PHASE_ORDER.indexOf(right.phase) || right.at - left.at,
    )
    .slice(0, limit)
    .map((row) => {
      const line = lines.get(row.id);
      // A summary written in another phase describes a state the thread has left.
      return line === undefined || line.phase !== row.phase ? row : { ...row, line: line.text };
    });
}

// A project-scoped gadget follows projects here; a linked environment's project ids are its own.
const gadgetFollows = (
  gadget: Pick<GadgetStore.StoredGadget, "projectIds">,
  entry: GadgetBoardEntry,
) =>
  gadget.projectIds.length === 0 ||
  (entry.linked === undefined && gadget.projectIds.includes(entry.projectId));

const rowFingerprint = (row: GadgetThreadRow) => JSON.stringify(row);
const rowsFingerprint = (entries: Iterable<GadgetBoardEntry>) =>
  Array.from(entries, (entry) => rowFingerprint(entry.row)).join("\n");

/**
 * Why these settings cannot go to a gadget with these capabilities, or null when they can. A
 * gadget that has never connected has said nothing yet, so nothing is held against it.
 */
export function refuseGadgetSettings(
  settings: GadgetSettings,
  caps: GadgetCapabilities | null,
): string | null {
  const seen = new Set<string>();
  for (const bind of settings.binds) {
    // One gesture may do several things: a hold approves on a request and stops a working thread.
    const key = `${bind.c}:${bind.g}:${bind.a}`;
    if (seen.has(key)) return "A binding is listed twice.";
    if (!gadgetGestureAllows(bind.g, bind.a)) return "That action needs a more deliberate gesture.";
    seen.add(key);
  }
  if (caps === null) return null;
  if (settings.rotation !== 0 && caps.rotate !== true) {
    return "This gadget cannot turn its screen.";
  }
  if (settings.binds.length === 0) return null;
  if (caps.controls === undefined) return "This gadget's firmware cannot change its controls.";
  for (const bind of settings.binds) {
    const control = caps.controls.find((candidate) => candidate.id === bind.c);
    if (control === undefined) return "This gadget has no such control.";
    if (!GADGET_GESTURES_BY_CONTROL_KIND[control.kind].includes(bind.g)) {
      return `A ${control.kind} cannot make that gesture.`;
    }
  }
  return null;
}

interface Connection {
  readonly gadgetId: GadgetId;
  readonly outbound: Queue.Queue<GadgetServerMessage>;
  readonly changed: Queue.Queue<void>;
  /** The threads this gadget has rows for; only these have their summaries kept running. */
  shown: ReadonlySet<ThreadId>;
  battery: number | null;
}

export const layer = Layer.effect(
  GadgetService,
  Effect.gen(function* () {
    const store = yield* GadgetStore.GadgetStore;
    const threads = yield* ThreadManagementService.ThreadManagementService;
    const projects = yield* ProjectStore.ProjectStoreV2;
    const summaries = yield* ThreadStatusSummaryService;
    const linkedThreads = yield* GadgetLinkedThreads.GadgetLinkedThreads;
    const random = yield* SecureRandom.SecureRandom;

    const connections = new Set<Connection>();
    const board = new Map<ThreadId, GadgetBoardEntry>();
    // Linked environments' threads, kept apart because they are polled and the board is not.
    let linkedBoard: ReadonlyMap<ThreadId, GadgetBoardEntry> = new Map();
    let linkedLive: ReadonlySet<ThreadId> = new Set();
    let linkedPolls = 0;
    const linkedLock = yield* Semaphore.make(1);
    // A thread here keeps its row when a linked environment reports the same id.
    const entryOf = (threadId: ThreadId) => board.get(threadId) ?? linkedBoard.get(threadId);
    const entries = () => [
      ...board.values(),
      ...[...linkedBoard].flatMap(([threadId, entry]) => (board.has(threadId) ? [] : [entry])),
    ];
    const dirty = new Set<ThreadId>();
    const wake = yield* Queue.sliding<void>(1);
    const boardLock = yield* Semaphore.make(1);
    const layerScope = yield* Effect.scope;
    const lines = new Map<ThreadId, GadgetStatusLine>();
    const lineWatchers = new Map<ThreadId, Scope.Closeable>();
    const lineLock = yield* Semaphore.make(1);
    // The board is only kept current while a gadget is connected.
    let boardLoaded = false;

    const nowMs = Effect.map(DateTime.now, DateTime.toEpochMillis);
    // The server runs on its owner's machine, so its zone is the one a gadget's clock should show.
    const localOffsetMinutes = Effect.map(DateTime.now, (now) =>
      Math.round(DateTime.zonedOffset(DateTime.setZone(now, DateTime.zoneMakeLocal())) / 60_000),
    );
    const newCommandId = Effect.map(random.uuidV4(), (uuid) => CommandId.make(`gadget:${uuid}`));

    const notify = Effect.suspend(() =>
      Effect.forEach(connections, (connection) => Queue.offer(connection.changed, undefined), {
        discard: true,
      }),
    );

    // The only place that names the summary source, which is asked for as long as this stream is open.
    const statusLines = (threadId: ThreadId) =>
      summaries
        .watch({ threadId, environmentId: entryOf(threadId)?.linked?.environmentId })
        .pipe(Stream.map((result) => result.summary));

    const watchLine = Effect.fn("GadgetService.watchLine")(function* (threadId: ThreadId) {
      yield* Stream.runForEach(statusLines(threadId), (summary) => {
        const phase = entryOf(threadId)?.row.phase;
        if (phase === undefined) return Effect.void;
        lines.set(threadId, { text: clipGadgetText(summary, GADGET_LINE_MAX_LENGTH), phase });
        return notify;
      });
    });

    /**
     * Keeps a summary running for each thread some connected gadget shows, and for no other: every
     * summary spends the owner's model usage.
     */
    const reconcileLines = Effect.suspend(() => {
      const wanted = new Set<ThreadId>();
      for (const connection of connections) {
        for (const threadId of connection.shown) wanted.add(threadId);
      }
      const stale = [...lineWatchers].filter(([threadId]) => !wanted.has(threadId));
      const missing = [...wanted].filter((threadId) => !lineWatchers.has(threadId));
      return Effect.forEach(
        stale,
        ([threadId, watcher]) => {
          lineWatchers.delete(threadId);
          lines.delete(threadId);
          return Scope.close(watcher, Exit.void);
        },
        { discard: true },
      ).pipe(
        Effect.andThen(
          Effect.forEach(
            missing,
            Effect.fnUntraced(function* (threadId) {
              const watcher = yield* Scope.fork(layerScope);
              lineWatchers.set(threadId, watcher);
              yield* watchLine(threadId).pipe(
                // A thread with no summary keeps its row; it only goes without the line.
                Effect.catchCause((cause) =>
                  Effect.logDebug("gadget status line stopped", { threadId, cause }),
                ),
                Effect.forkIn(watcher),
              );
            }),
            { discard: true },
          ),
        ),
      );
    }).pipe(lineLock.withPermits(1));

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

    const readLinked = Effect.fn("GadgetService.readLinked")(function* (finished: boolean) {
      const threads = yield* linkedThreads.read({ finished });
      // The last gadget left while this read was out; its streams must not outlive it.
      if (connections.size === 0) {
        yield* linkedThreads.clear;
        return false;
      }
      const now = yield* nowMs;
      const next = new Map<ThreadId, GadgetBoardEntry>();
      if (!finished) {
        // This read did not ask for finished threads, so the ones already shown stay.
        for (const [threadId, entry] of linkedBoard) {
          if (entry.row.phase === "done" || entry.row.phase === "failed") next.set(threadId, entry);
        }
      }
      const live = new Set<ThreadId>();
      for (const thread of threads) {
        const entry = projectLinkedGadgetEntry(thread, now);
        if (entry === null) continue;
        next.set(thread.threadId, entry);
        if (entry.row.phase !== "done" && entry.row.phase !== "failed") live.add(thread.threadId);
      }
      const stoppedBeingLive = [...linkedLive].some((threadId) => !live.has(threadId));
      const before = rowsFingerprint(linkedBoard.values());
      linkedBoard = next;
      linkedLive = live;
      if (rowsFingerprint(next.values()) !== before) yield* notify;
      return stoppedBeingLive;
    });
    const readLinkedSettled = (finished: boolean) =>
      readLinked(finished).pipe(
        // A thread that just stopped being live has most likely finished; say so now.
        Effect.flatMap((stoppedBeingLive) =>
          stoppedBeingLive && !finished ? readLinked(true) : Effect.void,
        ),
      );
    const refreshLinked = Effect.suspend(() => {
      const finished = linkedPolls % LINKED_FINISHED_EVERY_POLLS === 0;
      linkedPolls += 1;
      return readLinkedSettled(finished);
    }).pipe(linkedLock.withPermits(1));
    yield* Effect.forever(
      Effect.sleep(LINKED_POLL).pipe(
        Effect.andThen(
          Effect.suspend(() => (connections.size === 0 ? Effect.void : refreshLinked)),
        ),
        Effect.catchCause((cause) => Effect.logWarning("gadget linked refresh failed", { cause })),
      ),
    ).pipe(Effect.forkScoped);

    yield* Effect.forever(
      linkedThreads.changed.pipe(
        Effect.andThen(
          Effect.suspend(() =>
            connections.size === 0 ? Effect.void : readLinkedSettled(false),
          ).pipe(linkedLock.withPermits(1)),
        ),
        Effect.catchCause((cause) => Effect.logWarning("gadget linked refresh failed", { cause })),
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
        settings: GadgetStore.settingsOf(stored),
        caps: GadgetStore.capabilitiesOf(stored),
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
      const entry = entryOf(command.thread);
      if (entry === undefined || !gadgetFollows(current, entry)) {
        return yield* new GadgetError({ reason: "not_found", message: "That thread is gone." });
      }
      switch (command.t) {
        case "approve":
        case "decline": {
          if (!current.permissions.respond) return yield* refused("This gadget may not answer.");
          if (entry.linked !== undefined) {
            return yield* refused(`Answer this on ${entry.linked.label}.`);
          }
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
          if (entry.linked !== undefined) {
            yield* linkedThreads
              .stop(entry.linked.environmentId, command.thread)
              .pipe(Effect.catch(failed("Could not stop the thread.")));
            // Not waited for: the ack must not wait on every other linked environment.
            yield* refreshLinked.pipe(Effect.ignore, Effect.forkIn(layerScope));
            return;
          }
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
          if (entry.linked !== undefined) {
            return yield* refused(`Send this from ${entry.linked.label}.`);
          }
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
            .summarize({ threadId: command.thread, environmentId: entry.linked?.environmentId })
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
          shown: new Set(),
          battery: null,
        };
        yield* Effect.acquireRelease(
          Effect.sync(() => connections.add(connection)),
          () =>
            Effect.suspend(() => {
              connections.delete(connection);
              // Nobody keeps an unwatched board current, so the next gadget reloads it.
              if (connections.size === 0) {
                boardLoaded = false;
                linkedBoard = new Map();
                linkedLive = new Set();
                linkedPolls = 0;
                return linkedThreads.clear.pipe(Effect.andThen(reconcileLines));
              }
              return reconcileLines;
            }),
        );
        yield* store
          .markSeen(gadget.id, { board: hello.board, firmware: hello.fw, caps: hello.caps })
          .pipe(Effect.ignore);
        yield* Queue.offer(outbound, {
          t: "welcome",
          v: GADGET_PROTOCOL_VERSION,
          name: gadget.name,
          time: Math.floor((yield* nowMs) / 1000),
          offset: yield* localOffsetMinutes,
          can: gadget.permissions,
        });
        // Firmware from before settings does not know this frame and drops it.
        yield* Queue.offer(outbound, {
          t: "config",
          ...GadgetStore.settingsOf(
            yield* store.get(gadget.id).pipe(Effect.orElseSucceed(() => gadget)),
          ),
        });
        yield* Effect.suspend(() => (boardLoaded ? Effect.void : loadBoard())).pipe(
          boardLock.withPermits(1),
          Effect.catchCause((cause) => Effect.logWarning("gadget board load failed", { cause })),
        );
        // Not waited for: a linked environment that is slow to answer must not hold up the rows here.
        if (linkedPolls === 0) {
          yield* refreshLinked.pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("gadget linked refresh failed", { cause }),
            ),
            Effect.forkIn(layerScope),
          );
        }

        const sent = new Map<ThreadId, string>();
        const sync = Effect.gen(function* () {
          const current = yield* store.get(gadget.id).pipe(Effect.orElseSucceed(() => gadget));
          const rows = selectGadgetRows(entries(), current, hello.caps.rows, lines);
          const visible = new Set(rows.map((row) => row.id));
          connection.shown = visible;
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
          yield* reconcileLines;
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
        const stored = yield* store.get(id);
        if (changes.settings !== undefined) {
          const refusal = refuseGadgetSettings(
            changes.settings,
            GadgetStore.capabilitiesOf(stored),
          );
          if (refusal !== null) {
            return yield* new GadgetError({ reason: "invalid", message: refusal });
          }
        }
        const updated = yield* store.write({ ...stored, ...changes });
        if (changes.settings !== undefined) {
          const config: GadgetServerMessage = { t: "config", ...changes.settings };
          yield* Effect.forEach(
            [...connections].filter((connection) => connection.gadgetId === id),
            (connection) => Queue.offer(connection.outbound, config),
            { discard: true },
          );
        }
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
