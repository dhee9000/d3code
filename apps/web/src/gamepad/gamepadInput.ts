import type { GamepadBinding, KeybindingCommand, KeybindingShortcut } from "@t3tools/contracts";
import { EVENT_CODE_SHORTCUT_KEYS, isMacPlatform } from "@t3tools/shared/keybindings";
import { msg } from "gt-react";

import { toastManager } from "~/components/ui/toast";
import { m } from "~/i18n/messages";
import { getClientSettings, subscribeClientSettings } from "../hooks/useSettings";
import { effectiveShortcutsForCommand } from "../keybindings";
import { commandLabel } from "../components/settings/KeybindingsSettings.logic";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { primaryServerKeybindingsAtom } from "../state/server";

/**
 * A Bluetooth gamepad as a second keyboard. Each button is bound to a keybinding command and
 * presses are replayed as that command's chord, so the chat, sidebar, and dictation handlers
 * run unchanged. Chromium only reports gamepads to the focused page, so nothing here fights for
 * input while another window is in front.
 */

const POLL_MS = 16;
const HOLD_MS = 450;
const PRESSED_THRESHOLD = 0.5;

export interface GamepadButtonEvent {
  readonly gamepadId: string;
  readonly button: number;
}

type ButtonState = {
  readonly binding: GamepadBinding | undefined;
  /** A `press`-only binding passes the whole press through: keydown now, keyup on release. */
  readonly passthrough: boolean;
  readonly downAt: number;
  holdFired: boolean;
};

const buttonListeners = new Set<(event: GamepadButtonEvent) => void>();
const connectionListeners = new Set<() => void>();
const held = new Map<number, Map<number, ButtonState>>();
let timer: ReturnType<typeof setInterval> | null = null;
let connectedIds: ReadonlyArray<string> = [];

const NAMED_KEYS: Readonly<Record<string, string>> = {
  arrowup: "ArrowUp",
  arrowdown: "ArrowDown",
  arrowleft: "ArrowLeft",
  arrowright: "ArrowRight",
  enter: "Enter",
  escape: "Escape",
  tab: "Tab",
  backspace: "Backspace",
  delete: "Delete",
  home: "Home",
  end: "End",
  pageup: "PageUp",
  pagedown: "PageDown",
  " ": " ",
};

const CODE_BY_KEY = new Map(
  Object.entries(EVENT_CODE_SHORTCUT_KEYS).map(([code, key]) => [key, code] as const),
);

function keyboardEventInit(shortcut: KeybindingShortcut): KeyboardEventInit {
  const mac = isMacPlatform(navigator.platform);
  const key = shortcut.key;
  const named = NAMED_KEYS[key];
  const code = /^[a-z]$/.test(key)
    ? `Key${key.toUpperCase()}`
    : /^[0-9]$/.test(key)
      ? `Digit${key}`
      : key === " "
        ? "Space"
        : /^f[0-9]{1,2}$/.test(key)
          ? key.toUpperCase()
          : (CODE_BY_KEY.get(key) ?? named ?? "");
  return {
    key: named ?? (/^f[0-9]{1,2}$/.test(key) ? key.toUpperCase() : key),
    code,
    metaKey: shortcut.metaKey || (shortcut.modKey && mac),
    ctrlKey: shortcut.ctrlKey || (shortcut.modKey && !mac),
    shiftKey: shortcut.shiftKey,
    altKey: shortcut.altKey,
    bubbles: true,
    cancelable: true,
    composed: true,
  };
}

function shortcutFor(command: KeybindingCommand): KeybindingShortcut | null {
  const keybindings = appAtomRegistry.get(primaryServerKeybindingsAtom);
  return effectiveShortcutsForCommand(keybindings, command)[0] ?? null;
}

const warnedUnbound = new Set<KeybindingCommand>();

function dispatchKey(type: "keydown" | "keyup", command: KeybindingCommand): void {
  const shortcut = shortcutFor(command);
  if (shortcut === null) {
    if (type === "keydown" && !warnedUnbound.has(command)) {
      warnedUnbound.add(command);
      toastManager.add({
        type: "warning",
        title: m(msg("No keyboard shortcut for {command}", { command: commandLabel(command) })),
        description: m(msg("Give it one in Settings → Keybindings so the controller can use it.")),
      });
    }
    return;
  }
  const target =
    document.activeElement instanceof HTMLElement ? document.activeElement : document.body;
  target.dispatchEvent(new KeyboardEvent(type, keyboardEventInit(shortcut)));
}

function tapCommand(command: KeybindingCommand): void {
  dispatchKey("keydown", command);
  dispatchKey("keyup", command);
}

function bindingFor(button: number): GamepadBinding | undefined {
  return getClientSettings().gamepadBindings.find((binding) => binding.button === button);
}

function listConnected(): ReadonlyArray<Gamepad> {
  if (typeof navigator.getGamepads !== "function") return [];
  return navigator.getGamepads().filter((gamepad): gamepad is Gamepad => gamepad !== null);
}

function publishConnected(gamepads: ReadonlyArray<Gamepad>): void {
  const ids = gamepads.map((gamepad) => gamepad.id);
  if (ids.length === connectedIds.length && ids.every((id, index) => id === connectedIds[index]))
    return;
  connectedIds = ids;
  for (const listener of connectionListeners) listener();
}

function poll(): void {
  const gamepads = listConnected();
  publishConnected(gamepads);
  const now = performance.now();
  const bindingsActive = getClientSettings().gamepadEnabled;
  for (const gamepad of gamepads) {
    const states = held.get(gamepad.index) ?? new Map<number, ButtonState>();
    held.set(gamepad.index, states);
    gamepad.buttons.forEach((button, index) => {
      const down = button.pressed || button.value > PRESSED_THRESHOLD;
      const state = states.get(index);
      if (down && state === undefined) {
        for (const listener of buttonListeners) listener({ gamepadId: gamepad.id, button: index });
        const binding = bindingsActive ? bindingFor(index) : undefined;
        const passthrough = binding?.press !== undefined && binding.hold === undefined;
        states.set(index, { binding, passthrough, downAt: now, holdFired: false });
        if (passthrough && binding?.press) dispatchKey("keydown", binding.press);
        return;
      }
      if (down && state !== undefined) {
        if (
          !state.holdFired &&
          state.binding?.hold !== undefined &&
          now - state.downAt >= HOLD_MS
        ) {
          state.holdFired = true;
          tapCommand(state.binding.hold);
        }
        return;
      }
      if (!down && state !== undefined) {
        states.delete(index);
        if (state.passthrough) {
          if (state.binding?.press) dispatchKey("keyup", state.binding.press);
        } else if (!state.holdFired && state.binding?.press !== undefined) {
          tapCommand(state.binding.press);
        }
      }
    });
  }
}

function releaseAll(): void {
  for (const states of held.values()) {
    for (const state of states.values()) {
      if (state.passthrough && state.binding?.press) dispatchKey("keyup", state.binding.press);
    }
    states.clear();
  }
}

function shouldPoll(): boolean {
  return (
    listConnected().length > 0 && (getClientSettings().gamepadEnabled || buttonListeners.size > 0)
  );
}

function syncPolling(): void {
  if (shouldPoll()) {
    if (timer === null) timer = setInterval(poll, POLL_MS);
    return;
  }
  if (timer !== null) {
    clearInterval(timer);
    timer = null;
  }
  releaseAll();
  publishConnected(listConnected());
}

/** Starts listening for the life of the page; the disposer exists for tests. */
export function startGamepadInput(): () => void {
  if (typeof window === "undefined" || typeof navigator.getGamepads !== "function") {
    return () => {};
  }
  window.addEventListener("gamepadconnected", syncPolling);
  window.addEventListener("gamepaddisconnected", syncPolling);
  // Chromium stops updating gamepads while the page is in the background; forget held buttons
  // rather than firing them on return.
  window.addEventListener("blur", releaseAll);
  const unsubscribe = subscribeClientSettings(syncPolling);
  syncPolling();
  return () => {
    window.removeEventListener("gamepadconnected", syncPolling);
    window.removeEventListener("gamepaddisconnected", syncPolling);
    window.removeEventListener("blur", releaseAll);
    unsubscribe();
    if (timer !== null) clearInterval(timer);
    timer = null;
    releaseAll();
  };
}

/** Every button-down, bound or not; the settings page uses it to learn a button. */
export function subscribeGamepadButtons(listener: (event: GamepadButtonEvent) => void): () => void {
  buttonListeners.add(listener);
  syncPolling();
  return () => {
    buttonListeners.delete(listener);
    syncPolling();
  };
}

export function subscribeGamepadConnections(listener: () => void): () => void {
  connectionListeners.add(listener);
  return () => {
    connectionListeners.delete(listener);
  };
}

export function getConnectedGamepadIds(): ReadonlyArray<string> {
  return connectedIds;
}
