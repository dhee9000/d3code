import { useSyncExternalStore } from "react";

export type CompanionView = "thread" | "overview";

/**
 * Whether this window shows the companion board in place of the chat, and which of its two views.
 * The chat stays mounted underneath, so every command a controller sends still lands on the open
 * thread.
 */
let enabled = false;
let view: CompanionView = "thread";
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
  publish();
}

export function toggleCompanionMode(): void {
  setCompanionMode(!enabled);
}

export function setCompanionView(next: CompanionView): void {
  if (view === next) return;
  view = next;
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
  publish();
}

export function useCompanionMode(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => enabled,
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
