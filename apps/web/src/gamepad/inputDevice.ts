import { useSyncExternalStore } from "react";

export type InputDevice = "pointer" | "controller";

export type InputSignal =
  | { readonly kind: "controller" }
  | { readonly kind: "key" | "press" | "wheel"; readonly trusted: boolean }
  /** `distance` is how far the pointer is from where it sat when the controller took over. */
  | { readonly kind: "move"; readonly trusted: boolean; readonly distance: number };

// A mouse nudged by a hand reaching for the controller is not a choice to use the mouse.
const POINTER_SLOP_PX = 6;

/**
 * Which device the UI should dress for after `signal`. The controller replays its buttons as
 * untrusted key events, and the browser re-sends a resting pointer's position when the page
 * scrolls under it; neither is the user picking up the mouse or keyboard.
 */
export function resolveInputDevice(current: InputDevice, signal: InputSignal): InputDevice {
  if (signal.kind === "controller") return "controller";
  if (!signal.trusted) return current;
  if (signal.kind === "move" && signal.distance < POINTER_SLOP_PX) return current;
  return "pointer";
}

let device: InputDevice = "pointer";
let pointerRest: { readonly x: number; readonly y: number } | null = null;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function onKeyDown(event: KeyboardEvent): void {
  apply({ kind: "key", trusted: event.isTrusted });
}

function onPointerDown(event: PointerEvent): void {
  apply({ kind: "press", trusted: event.isTrusted });
}

function onWheel(event: WheelEvent): void {
  apply({ kind: "wheel", trusted: event.isTrusted });
}

function onPointerMove(event: PointerEvent): void {
  pointerRest ??= { x: event.screenX, y: event.screenY };
  apply({
    kind: "move",
    trusted: event.isTrusted,
    distance: Math.hypot(event.screenX - pointerRest.x, event.screenY - pointerRest.y),
  });
}

const LISTENER_OPTIONS = { capture: true, passive: true } as const;

function apply(signal: InputSignal): void {
  const next = resolveInputDevice(device, signal);
  if (next === device) return;
  device = next;
  // Pointer and key listeners exist only while the controller has the UI, so ordinary mouse and
  // keyboard use pays nothing for this.
  if (next === "controller") {
    pointerRest = null;
    window.addEventListener("keydown", onKeyDown, LISTENER_OPTIONS);
    window.addEventListener("pointerdown", onPointerDown, LISTENER_OPTIONS);
    window.addEventListener("pointermove", onPointerMove, LISTENER_OPTIONS);
    window.addEventListener("wheel", onWheel, LISTENER_OPTIONS);
    document.documentElement.dataset.inputDevice = "controller";
  } else {
    window.removeEventListener("keydown", onKeyDown, LISTENER_OPTIONS);
    window.removeEventListener("pointerdown", onPointerDown, LISTENER_OPTIONS);
    window.removeEventListener("pointermove", onPointerMove, LISTENER_OPTIONS);
    window.removeEventListener("wheel", onWheel, LISTENER_OPTIONS);
    delete document.documentElement.dataset.inputDevice;
  }
  for (const listener of listeners) listener();
}

/** A button went down or a stick left its deadzone on a controller the app is listening to. */
export function noteControllerInput(): void {
  apply({ kind: "controller" });
}

/** The controller is gone or switched off, so nothing can press its way back out. */
export function releaseControllerInput(): void {
  apply({ kind: "press", trusted: true });
}

function getInputDevice(): InputDevice {
  return device;
}

/**
 * The device used last. Styles that only restyle for the controller read
 * `data-input-device="controller"` on the root element instead, which re-renders nothing.
 */
export function useInputDevice(): InputDevice {
  return useSyncExternalStore(subscribe, getInputDevice, () => "pointer" as const);
}
