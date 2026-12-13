import type { ThreadBoardColumn } from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

import type { BoardTone } from "../components/companion/boardState";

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
