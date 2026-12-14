import type { BoardRow, BoardTone } from "./boardState";

/** Tracks on the idle dial, outermost first; each holds one thread. */
export const IDLE_RING_COUNT = 4;

const TAU = Math.PI * 2;
const HOUR_MS = 3_600_000;
/** The shortest arc a thread gets, so one that began a moment ago can still be seen. */
const MIN_SPAN = 0.14;
/** The longest, which leaves a gap so a thread an hour in does not read as a closed circle. */
const MAX_SPAN = TAU - 0.5;

export type IdleRingTone = Exclude<BoardTone, "quiet">;
export type IdleMood = "calm" | "busy" | "stuck";

export interface IdleRing {
  readonly row: BoardRow;
  readonly tone: IdleRingTone;
  readonly startedAt: number;
  /** When it stopped moving: asked, finished or failed. Null while it is still working. */
  readonly endedAt: number | null;
}

export interface IdleFleet {
  readonly waiting: number;
  readonly working: number;
  readonly rings: ReadonlyArray<IdleRing>;
  /** Threads with something to show that did not fit a track. */
  readonly more: number;
  readonly mood: IdleMood;
  /** Every working thread, on a track or not, so one that leaves its track can be told from one that finished. */
  readonly workingKeys: ReadonlyArray<string>;
}

function timeOf(iso: string | null | undefined): number | null {
  if (iso === null || iso === undefined) return null;
  const time = Date.parse(iso);
  return Number.isNaN(time) ? null : time;
}

function idleRing(row: BoardRow, tone: IdleRingTone): IdleRing {
  const { thread } = row;
  const run = thread.latestRun;
  const updatedAt = timeOf(thread.updatedAt) ?? 0;
  const stopped =
    tone === "working"
      ? null
      : tone === "attention"
        ? (timeOf(thread.pendingUserInputAt) ?? updatedAt)
        : (timeOf(run?.completedAt) ?? updatedAt);
  const startedAt = timeOf(run?.startedAt) ?? timeOf(run?.requestedAt) ?? stopped ?? updatedAt;
  return { row, tone, startedAt, endedAt: stopped === null ? null : Math.max(stopped, startedAt) };
}

/**
 * What the idle screen shows for a board: its counts, and the few threads that get a track.
 * `rows` arrive in the board's order, most urgent first.
 */
export function idleFleet(
  rows: ReadonlyArray<BoardRow>,
  waiting: number,
  working: number,
): IdleFleet {
  const shown = rows.flatMap((row) => (row.tone === "quiet" ? [] : [idleRing(row, row.tone)]));
  return {
    waiting,
    working,
    rings: shown.slice(0, IDLE_RING_COUNT),
    more: Math.max(0, shown.length - IDLE_RING_COUNT),
    mood: waiting > 0 ? "stuck" : working > 0 ? "busy" : "calm",
    workingKeys: rows.filter((row) => row.tone === "working").map((row) => row.key),
  };
}

/** Where a moment sits on a dial that turns once an hour, with the top of the hour at twelve. */
export function hourAngle(date: Date): number {
  const seconds = date.getMinutes() * 60 + date.getSeconds() + date.getMilliseconds() / 1000;
  return (seconds / 3600) * TAU - Math.PI / 2;
}

export interface IdleArc {
  readonly from: number;
  readonly to: number;
  /** How far past `to` the hand has moved since the thread stopped; zero while it works. */
  readonly since: number;
}

/**
 * A thread's arc on the hour dial: it began where the hand was when the run started and ends
 * where the hand was when it stopped, or at the hand while it works. Runs and waits longer than
 * the dial are held short of a full turn, and the wait wins the room.
 */
export function idleArc(ring: IdleRing, now: Date): IdleArc {
  const nowMs = now.getTime();
  const end = Math.min(ring.endedAt ?? nowMs, nowMs);
  const since = Math.min(((nowMs - end) / HOUR_MS) * TAU, MAX_SPAN - MIN_SPAN);
  const span = Math.min(
    Math.max((Math.max(0, end - ring.startedAt) / HOUR_MS) * TAU, MIN_SPAN),
    MAX_SPAN - since,
  );
  const to = hourAngle(now) - since;
  return { from: to - span, to, since };
}
