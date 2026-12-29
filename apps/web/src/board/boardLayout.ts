import type { BoardView } from "@t3tools/contracts/settings";
import {
  THREAD_BOARD_ACTIVITIES,
  THREAD_BOARD_COLUMNS,
  THREAD_BOARD_DOMAINS,
  type ThreadBoardActivity,
  type ThreadBoardColumn,
  type ThreadBoardDomain,
} from "@t3tools/contracts/threadBoard";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

import { type BoardRow, type BoardTone, TONE_RANK } from "../components/companion/boardState";

/**
 * The column a thread's state alone puts it in, for a server that keeps no board and for a
 * thread a board has not placed yet. Mirrors the server's own rules for every state but a
 * finished turn, which the server may have Jev read instead.
 */
export function placeByStatus(
  thread: Pick<EnvironmentThreadShell, "settledOverride" | "latestRun">,
  tone: BoardTone,
): ThreadBoardColumn {
  if (thread.settledOverride === "settled") return "done";
  if (tone === "working") return "in_progress";
  if (tone === "attention" || tone === "failed") return "needs_you";
  if (tone === "done") return "review";
  return thread.latestRun === null ? "backlog" : "done";
}

/** A thread with everything a view may group it by. */
export interface BoardCardData {
  readonly row: BoardRow;
  readonly column: ThreadBoardColumn;
  /** Null until Jev has read the turn, and when it could not tell. */
  readonly activity: Exclude<ThreadBoardActivity, "unclear"> | null;
  readonly domain: Exclude<ThreadBoardDomain, "unclear"> | null;
  readonly languages: ReadonlyArray<string>;
  /** The agent carrying the thread, as the app names its model. */
  readonly crew: string;
  readonly placedByJev: boolean;
  /** False when the thread's server keeps no board, so only its state is known. */
  readonly placedByServer: boolean;
}

const BOARD_FRESHNESS = ["now", "hour", "today", "week", "dust"] as const;
export type BoardFreshness = (typeof BOARD_FRESHNESS)[number];

/** What a column or a section stands for; `named` carries its own words, such as a language. */
export type BoardGroup =
  | { readonly kind: "status"; readonly id: ThreadBoardColumn }
  | { readonly kind: "activity"; readonly id: Exclude<ThreadBoardActivity, "unclear"> }
  | { readonly kind: "domain"; readonly id: Exclude<ThreadBoardDomain, "unclear"> }
  | { readonly kind: "freshness"; readonly id: BoardFreshness }
  | { readonly kind: "named"; readonly id: string }
  | { readonly kind: "unsorted"; readonly id: "unsorted" };

export interface BoardSection {
  /** Null for the one section that needs no heading. */
  readonly group: BoardGroup | null;
  readonly cards: ReadonlyArray<BoardCardData>;
}

export interface BoardColumn {
  readonly group: BoardGroup;
  /** Every thread in the column, before the title filter. */
  readonly total: number;
  readonly sections: ReadonlyArray<BoardSection>;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

function freshnessOf(updatedAt: string, now: number): BoardFreshness {
  const age = now - Date.parse(updatedAt);
  if (age < 10 * MINUTE) return "now";
  if (age < HOUR) return "hour";
  if (age < 24 * HOUR) return "today";
  if (age < 7 * 24 * HOUR) return "week";
  return "dust";
}

const UNSORTED: BoardGroup = { kind: "unsorted", id: "unsorted" };
const status = (id: ThreadBoardColumn): BoardGroup => ({ kind: "status", id });
const activity = (card: BoardCardData): BoardGroup =>
  card.activity === null ? UNSORTED : { kind: "activity", id: card.activity };

function columnGroupOf(view: BoardView, card: BoardCardData, now: number): BoardGroup {
  switch (view) {
    case "status":
      return status(card.column);
    case "activity":
      return activity(card);
    case "language": {
      const primary = card.languages[0];
      return primary === undefined ? UNSORTED : { kind: "named", id: primary };
    }
    case "domain":
      return card.domain === null ? UNSORTED : { kind: "domain", id: card.domain };
    case "crew":
      return { kind: "named", id: card.crew };
    case "freshness":
      return { kind: "freshness", id: freshnessOf(card.row.thread.updatedAt, now) };
  }
}

const groupKey = (group: BoardGroup) => `${group.kind}:${group.id}`;

/** Needs you first, wherever the view has put it. */
const SECTION_STATUS_ORDER: ReadonlyArray<ThreadBoardColumn> = [
  "needs_you",
  "in_progress",
  "review",
  "backlog",
  "done",
];

const FIXED_ORDER: ReadonlyArray<string> = [
  ...THREAD_BOARD_COLUMNS.map((id) => `status:${id}`),
  ...THREAD_BOARD_ACTIVITIES.map((id) => `activity:${id}`),
  ...THREAD_BOARD_DOMAINS.map((id) => `domain:${id}`),
  ...BOARD_FRESHNESS.map((id) => `freshness:${id}`),
];

function byUrgency(left: BoardCardData, right: BoardCardData): number {
  return (
    Number(right.column === "needs_you") - Number(left.column === "needs_you") ||
    TONE_RANK[left.row.tone] - TONE_RANK[right.row.tone] ||
    right.row.thread.updatedAt.localeCompare(left.row.thread.updatedAt)
  );
}

function sectionsOf(view: BoardView, cards: ReadonlyArray<BoardCardData>): BoardSection[] {
  const sorted = cards.toSorted(byUrgency);
  // Only these two views have a second thing worth splitting a column by.
  if (view !== "status" && view !== "activity") {
    return sorted.length === 0 ? [] : [{ group: null, cards: sorted }];
  }
  const groups: ReadonlyArray<BoardGroup> =
    view === "status"
      ? THREAD_BOARD_ACTIVITIES.flatMap((id) =>
          id === "unclear" ? [] : [{ kind: "activity", id } as const],
        )
      : SECTION_STATUS_ORDER.map(status);
  const sectionGroupOf = (card: BoardCardData) =>
    view === "status" ? activity(card) : status(card.column);
  const sections: BoardSection[] = groups.flatMap((group) => {
    const members = sorted.filter((card) => groupKey(sectionGroupOf(card)) === groupKey(group));
    return members.length === 0 ? [] : [{ group, cards: members }];
  });
  const rest = sorted.filter((card) => sectionGroupOf(card).kind === "unsorted");
  return rest.length === 0 ? sections : [...sections, { group: null, cards: rest }];
}

/**
 * The board for one view: which columns exist, and each column's cards in the order focus walks
 * them. The status view always shows its five columns; every other view shows only columns that
 * hold a thread, the largest first unless the vocabulary has an order of its own.
 */
export function layoutBoard(
  view: BoardView,
  cards: ReadonlyArray<BoardCardData>,
  options: { readonly now: number; readonly matches: (card: BoardCardData) => boolean },
): ReadonlyArray<BoardColumn> {
  const byColumn = new Map<string, { group: BoardGroup; cards: BoardCardData[] }>();
  if (view === "status") {
    for (const id of THREAD_BOARD_COLUMNS) {
      byColumn.set(groupKey(status(id)), { group: status(id), cards: [] });
    }
  }
  for (const card of cards) {
    const group = columnGroupOf(view, card, options.now);
    const entry = byColumn.get(groupKey(group)) ?? { group, cards: [] };
    entry.cards.push(card);
    byColumn.set(groupKey(group), entry);
  }
  const rank = (group: BoardGroup) => {
    if (group.kind === "unsorted") return Number.POSITIVE_INFINITY;
    const fixed = FIXED_ORDER.indexOf(groupKey(group));
    return fixed === -1 ? 0 : fixed;
  };
  return [...byColumn.values()]
    .toSorted(
      (left, right) =>
        rank(left.group) - rank(right.group) ||
        right.cards.length - left.cards.length ||
        left.group.id.localeCompare(right.group.id),
    )
    .map((entry) => ({
      group: entry.group,
      total: entry.cards.length,
      sections: sectionsOf(view, entry.cards.filter(options.matches)),
    }));
}

export type BoardMove = "up" | "down" | "left" | "right";

/**
 * The card focus lands on after one move. Sideways it skips empty columns and keeps the card's
 * height in the list where the next column is long enough; at an edge it stays put.
 */
export function moveBoardFocus(
  columns: ReadonlyArray<ReadonlyArray<string>>,
  focused: string | null,
  move: BoardMove,
): string | null {
  const first = columns.find((column) => column.length > 0)?.[0] ?? null;
  const columnIndex = columns.findIndex((column) => focused !== null && column.includes(focused));
  const column = columns[columnIndex];
  if (focused === null || column === undefined) return first;
  const index = column.indexOf(focused);
  if (move === "up") return column[index - 1] ?? focused;
  if (move === "down") return column[index + 1] ?? focused;
  const step = move === "left" ? -1 : 1;
  for (let next = columnIndex + step; next >= 0 && next < columns.length; next += step) {
    const target = columns[next];
    if (target !== undefined && target.length > 0) {
      return target[Math.min(index, target.length - 1)] ?? focused;
    }
  }
  return focused;
}
