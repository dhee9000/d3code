import { useSyncExternalStore } from "react";

/**
 * Whether this window shows the companion board in place of the chat. The chat stays mounted
 * underneath, so every command a controller sends still lands on the open thread.
 */
let enabled = false;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function isCompanionModeOn(): boolean {
  return enabled;
}

export function setCompanionMode(next: boolean): void {
  if (enabled === next) return;
  enabled = next;
  for (const listener of listeners) listener();
}

export function toggleCompanionMode(): void {
  setCompanionMode(!enabled);
}

export function useCompanionMode(): boolean {
  return useSyncExternalStore(subscribe, isCompanionModeOn, () => false);
}
