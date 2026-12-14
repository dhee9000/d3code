import { useSyncExternalStore } from "react";

export type CompanionView = "thread" | "overview";
export type CompanionFocusDirection = "up" | "down" | "left" | "right";

/** The overview's blocks in reading order, as the grid on screen lays them out. */
export interface CompanionGrid {
  readonly keys: ReadonlyArray<string>;
  readonly columns: number;
  /** Where focus rests until it is moved: the open thread's block. */
  readonly home: string | null;
  readonly open: (key: string) => void;
}

/**
 * Whether this window shows the companion board in place of the chat, and which of its two views.
 * The chat stays mounted underneath, so every command a controller sends still lands on the open
 * thread.
 */
let enabled = false;
let view: CompanionView = "thread";
let focus: string | null = null;
let guideOpen = false;
/** When the idle screen took over the board, on the clock event timestamps use; null while it has not. */
let idleSince: number | null = null;
let grid: CompanionGrid | null = null;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function publish(): void {
  for (const listener of listeners) listener();
}

export function setCompanionMode(next: boolean): void {
  if (enabled === next) return;
  enabled = next;
  idleSince = null;
  guideOpen = false;
  publish();
}

/** Covers the board with the idle screen, or uncovers it as it was left. */
export function setCompanionIdle(next: boolean): void {
  if (!enabled || (idleSince !== null) === next) return;
  idleSince = next ? performance.now() : null;
  publish();
}

export function getCompanionIdleSince(): number | null {
  return idleSince;
}

export function toggleCompanionMode(): void {
  setCompanionMode(!enabled);
}

export function setCompanionView(next: CompanionView): void {
  if (view === next) return;
  view = next;
  focus = null;
  guideOpen = false;
  publish();
}

/** Switches between all threads and the open one, opening the board first if it is closed. */
export function toggleCompanionOverview(): void {
  if (!enabled) {
    enabled = true;
    view = "overview";
  } else {
    view = view === "overview" ? "thread" : "overview";
  }
  focus = null;
  guideOpen = false;
  publish();
}

/** Shows or hides the full list of what each controller input does. */
export function toggleCompanionGuide(): void {
  guideOpen = !guideOpen;
  publish();
}

/** The focused block among `keys`: the one moved to, else `home`, else the first. */
export function resolveCompanionFocus(
  keys: ReadonlyArray<string>,
  focused: string | null,
  home: string | null,
): string | null {
  if (focused !== null && keys.includes(focused)) return focused;
  if (home !== null && keys.includes(home)) return home;
  return keys[0] ?? null;
}

/** The overview tells the store what is on screen, so focus can move without a component in hand. */
export function setCompanionGrid(next: CompanionGrid | null): void {
  grid = next;
}

export function setCompanionFocus(key: string): void {
  if (focus === key) return;
  focus = key;
  publish();
}

/** Moves the overview's focus one block; stays put at an edge. Returns whether a grid took it. */
export function moveCompanionFocus(direction: CompanionFocusDirection): boolean {
  if (!enabled || view !== "overview" || grid === null) return false;
  const { keys, columns, home } = grid;
  const current = resolveCompanionFocus(keys, focus, home);
  if (current === null) return true;
  const index = keys.indexOf(current);
  const column = index % columns;
  let next = index;
  if (direction === "left" && column > 0) next = index - 1;
  if (direction === "right" && column < columns - 1) next = index + 1;
  if (direction === "up") next = index - columns;
  // A short last row still takes focus from the block above its gap.
  if (direction === "down" && index - column + columns < keys.length) {
    next = Math.min(index + columns, keys.length - 1);
  }
  const key = keys[next];
  if (key !== undefined) setCompanionFocus(key);
  return true;
}

/** Opens the focused block's thread in the thread view. Returns whether a grid took it. */
export function openFocusedCompanionThread(): boolean {
  if (!enabled || view !== "overview" || grid === null) return false;
  const key = resolveCompanionFocus(grid.keys, focus, grid.home);
  if (key !== null) grid.open(key);
  return true;
}

export function useCompanionMode(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => enabled,
    () => false,
  );
}

export function useCompanionIdle(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => idleSince !== null,
    () => false,
  );
}

export function useCompanionView(): CompanionView {
  return useSyncExternalStore(
    subscribe,
    () => view,
    () => "thread" as const,
  );
}

/** The block focus was last moved to; pass it through `resolveCompanionFocus` before use. */
export function useCompanionFocus(): string | null {
  return useSyncExternalStore(
    subscribe,
    () => focus,
    () => null,
  );
}

export function useCompanionGuideOpen(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => guideOpen,
    () => false,
  );
}
