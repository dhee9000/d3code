import { useEffect, useRef } from "react";

import {
  getCompanionIdleSince,
  setCompanionIdle,
  useCompanionIdle,
} from "../../companion/companionMode";
import { subscribeGamepadInputs } from "../../gamepad/gamepadInput";
import { gamepadInputKey } from "../../gamepad/gamepadProfiles";
import { useClientSettings } from "../../hooks/useSettings";
import { registerCommands } from "../../shortcuts/dispatcher";
import { hasNewAlert, idleCountdownMs } from "./idleArbitration";

const ACTIVITY_LISTENER = { capture: true, passive: true } as const;
const OPEN_LAYER = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';

interface WakeGuard {
  /** Controller inputs that went down on the idle screen and have not yet come back up. */
  readonly pressed: Set<string>;
  /** The key that woke the screen, until it is let go. */
  wakeCode: string | null;
  /** The threads that needed the owner when the screen last looked. */
  alerts: ReadonlyArray<string>;
}

/**
 * Runs the companion view's idle screen: starts it after the set time without input, ends it on
 * any input or when a thread newly needs the owner, and keeps the input that ended it from also
 * acting on the board underneath. Returns whether the idle screen is showing.
 */
export function useCompanionIdleScreen({
  held,
  alerts,
  controller,
}: {
  /** Something on the board that the idle screen must not start over. */
  readonly held: boolean;
  /** Keys of the threads waiting on the owner or failed. */
  readonly alerts: ReadonlyArray<string>;
  readonly controller: boolean;
}): boolean {
  const idle = useCompanionIdle();
  const minutes = useClientSettings((settings) => settings.companionIdleMinutes);
  const guardRef = useRef<WakeGuard>({ pressed: new Set(), wakeCode: null, alerts });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- watches the window and the controller for input, and starts the idle screen on a timer when there has been none
  useEffect(() => {
    if (idle || idleCountdownMs(minutes, held, 0, 0) === null) return;
    let lastInputAt = Date.now();
    let spot = { x: Number.NaN, y: Number.NaN };
    let timer: number | undefined;
    const note = () => {
      lastInputAt = Date.now();
    };
    // The browser re-sends a resting pointer's position when the board changes under it.
    const onMove = (event: PointerEvent) => {
      if (event.screenX === spot.x && event.screenY === spot.y) return;
      spot = { x: event.screenX, y: event.screenY };
      note();
    };
    const check = () => {
      if (document.querySelector(OPEN_LAYER) !== null) note();
      const left = idleCountdownMs(minutes, false, lastInputAt, Date.now()) ?? 0;
      if (left === 0) setCompanionIdle(true);
      else timer = window.setTimeout(check, left);
    };
    window.addEventListener("pointermove", onMove, ACTIVITY_LISTENER);
    window.addEventListener("pointerdown", note, ACTIVITY_LISTENER);
    window.addEventListener("keydown", note, ACTIVITY_LISTENER);
    window.addEventListener("wheel", note, ACTIVITY_LISTENER);
    const stopPad = controller ? subscribeGamepadInputs(note) : undefined;
    check();
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pointermove", onMove, ACTIVITY_LISTENER);
      window.removeEventListener("pointerdown", note, ACTIVITY_LISTENER);
      window.removeEventListener("keydown", note, ACTIVITY_LISTENER);
      window.removeEventListener("wheel", note, ACTIVITY_LISTENER);
      stopPad?.();
    };
  }, [idle, minutes, held, controller]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- claims window keys and controller presses while the idle screen is up, and until the press that woke it is released
  useEffect(() => {
    const guard = guardRef.current;
    // A controller that went away never reports its buttons coming back up.
    if (!controller) guard.pressed.clear();
    // A key whose release was never heard must not swallow its next press on the board.
    if (idle) guard.wakeCode = null;
    const guarding = () => getCompanionIdleSince() !== null || guard.pressed.size > 0;
    const forget = () => {
      guard.pressed.clear();
      guard.wakeCode = null;
    };

    const onKeyDown = (event: KeyboardEvent) => {
      const wakeRepeat = event.repeat && event.code === guard.wakeCode;
      if (!guarding() && !wakeRepeat) return false;
      event.preventDefault();
      event.stopImmediatePropagation();
      // A controller's presses arrive as untrusted keys; its own listener below wakes for those.
      if (event.isTrusted && !event.repeat && getCompanionIdleSince() !== null) {
        guard.wakeCode = event.code;
        setCompanionIdle(false);
      }
      return true;
    };
    const onKeyUp = (event: KeyboardEvent) => {
      const woke = event.isTrusted && event.code === guard.wakeCode;
      if (woke) guard.wakeCode = null;
      if (!woke && !guarding()) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    // Registered again each time the screen comes or goes, so this is the newest scope and is
    // asked before the board's own.
    const stopKeys = registerCommands({}, { capture: true, onKeyDown });
    window.addEventListener("keyup", onKeyUp, true);
    // The controller forgets held buttons when the window loses focus, with no release reported.
    window.addEventListener("blur", forget);
    const stopPad = controller
      ? subscribeGamepadInputs((event) => {
          const key = gamepadInputKey(event.input);
          if (event.phase === "down") {
            if (!guarding()) return;
            guard.pressed.add(key);
            setCompanionIdle(false);
            return;
          }
          if (!guard.pressed.has(key)) return;
          // A press's command is sent just after this listener returns, so guard through that.
          window.setTimeout(() => guard.pressed.delete(key), 0);
        })
      : undefined;
    return () => {
      stopKeys();
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("blur", forget);
      stopPad?.();
    };
  }, [idle, controller]);

  const signature = alerts.join("\n");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ends the idle screen in the companion store when a thread newly needs the owner
  useEffect(() => {
    const guard = guardRef.current;
    const current = signature === "" ? [] : signature.split("\n");
    if (idle && hasNewAlert(guard.alerts, current)) setCompanionIdle(false);
    guard.alerts = current;
  }, [idle, signature]);

  return idle;
}
