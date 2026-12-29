import type { KeybindingCommand, KeybindingShortcut } from "@t3tools/contracts/keybindings";
import type { GamepadBinding, GamepadBindings } from "@t3tools/contracts/settings";
import { EVENT_CODE_SHORTCUT_KEYS, isMacPlatform } from "@t3tools/shared/keybindings";
import { getMessages, msg } from "gt-react";

import { toastManager } from "~/components/ui/toast";
import { getClientSettings, subscribeClientSettings } from "../hooks/useSettings";
import { effectiveShortcutsForCommand } from "../keybindings";
import { commandLabel } from "../components/settings/KeybindingsSettings.logic";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { primaryServerKeybindingsAtom } from "../state/server";
import { routeControllerCommand } from "./controllerContexts";
import {
  type GamepadInput,
  gamepadBindingsFor,
  gamepadProfileFor,
  sameGamepadInput,
} from "./gamepadProfiles";
import { noteControllerInput, releaseControllerInput } from "./inputDevice";

/**
 * A Bluetooth gamepad as a second keyboard. Each input (a button, or an axis pushed one way) is
 * bound to a keybinding command and presses are replayed as that command's chord, so the chat, sidebar, and dictation handlers
 * run unchanged. Chromium only reports gamepads to the focused page, so nothing here fights for
 * input while another window is in front.
 */

const POLL_MS = 16;
const HOLD_MS = 450;
const PRESSED_THRESHOLD = 0.5;
const AXIS_MAX = 1.05;
const AXIS_SLOT_BASE = 1000;

export interface GamepadInputEvent {
  readonly gamepadId: string;
  readonly input: GamepadInput;
  readonly phase: "down" | "up";
}

type InputState = {
  readonly input: GamepadInput;
  /** Set once the input has fired as half of a chord; its own press and hold are then spent. */
  chorded: boolean;
  readonly binding: GamepadBinding | undefined;
  /** A `press`-only binding passes the whole press through: keydown now, keyup on release. */
  readonly passthrough: boolean;
  readonly downAt: number;
  holdFired: boolean;
};

const inputListeners = new Set<(event: GamepadInputEvent) => void>();
const connectionListeners = new Set<() => void>();
/** Per controller, the inputs that are down, keyed by `inputSlot`. */
const held = new Map<number, Map<number, InputState>>();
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
/** Commands whose press a screen took as a gesture; their release is that screen's too. */
const routedDown = new Set<KeybindingCommand>();

function keyTarget(command: KeybindingCommand): HTMLElement {
  const active =
    document.activeElement instanceof HTMLElement ? document.activeElement : document.body;
  // Escape in a draft with text is the editor's own, so a controller's stop goes around it.
  if (command === "thread.stop" && active.closest('[data-testid="composer-editor"]')) {
    return document.body;
  }
  return active;
}

function dispatchKey(type: "keydown" | "keyup", command: KeybindingCommand): void {
  if (type === "keydown") {
    if (routeControllerCommand(command)) {
      routedDown.add(command);
      return;
    }
  } else if (routedDown.delete(command)) return;
  const shortcut = shortcutFor(command);
  if (shortcut === null) {
    if (type === "keydown" && !warnedUnbound.has(command)) {
      warnedUnbound.add(command);
      void getMessages().then((m) =>
        toastManager.add({
          type: "warning",
          title: m(msg`No keyboard shortcut for ${{ command: commandLabel(command) }}`),
          description: m(
            msg("Give it one in Settings → Keybindings so the controller can use it."),
          ),
        }),
      );
    }
    return;
  }
  keyTarget(command).dispatchEvent(new KeyboardEvent(type, keyboardEventInit(shortcut)));
}

function tapCommand(command: KeybindingCommand): void {
  dispatchKey("keydown", command);
  dispatchKey("keyup", command);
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

function isDown(states: Map<number, InputState>, input: GamepadInput): InputState | undefined {
  for (const state of states.values()) {
    if (sameGamepadInput(state.input, input)) return state;
  }
  return undefined;
}

function step(
  gamepad: Gamepad,
  states: Map<number, InputState>,
  slot: number,
  down: boolean,
  input: GamepadInput,
  bindings: GamepadBindings | null,
  now: number,
): void {
  const state = states.get(slot);
  if (down && state === undefined) {
    if (bindings !== null) noteControllerInput();
    for (const listener of inputListeners) {
      listener({ gamepadId: gamepad.id, input, phase: "down" });
    }
    for (const candidate of bindings ?? []) {
      if (candidate.chord === undefined || candidate.press === undefined) continue;
      const partner = sameGamepadInput(candidate, input)
        ? isDown(states, candidate.chord)
        : sameGamepadInput(candidate.chord, input)
          ? isDown(states, candidate)
          : undefined;
      if (partner === undefined || partner.chorded) continue;
      partner.chorded = true;
      states.set(slot, {
        input,
        chorded: true,
        binding: undefined,
        passthrough: false,
        downAt: now,
        holdFired: false,
      });
      tapCommand(candidate.press);
      return;
    }
    const binding = bindings?.find(
      (candidate) => candidate.chord === undefined && sameGamepadInput(candidate, input),
    );
    // An input that is half of a chord waits for release, so the chord can claim it first.
    const inChord =
      bindings?.some(
        (candidate) =>
          candidate.chord !== undefined &&
          (sameGamepadInput(candidate, input) || sameGamepadInput(candidate.chord, input)),
      ) ?? false;
    const passthrough = binding?.press !== undefined && binding.hold === undefined && !inChord;
    states.set(slot, {
      input,
      chorded: false,
      binding,
      passthrough,
      downAt: now,
      holdFired: false,
    });
    if (passthrough && binding?.press) dispatchKey("keydown", binding.press);
    return;
  }
  if (down && state !== undefined) {
    if (
      !state.chorded &&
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
    states.delete(slot);
    for (const listener of inputListeners) {
      listener({ gamepadId: gamepad.id, input, phase: "up" });
    }
    if (state.chorded) return;
    if (state.passthrough) {
      if (state.binding?.press) dispatchKey("keyup", state.binding.press);
    } else if (!state.holdFired && state.binding?.press !== undefined) {
      tapCommand(state.binding.press);
    }
  }
}

function poll(): void {
  const gamepads = listConnected();
  publishConnected(gamepads);
  const now = performance.now();
  const settings = getClientSettings();
  for (const gamepad of gamepads) {
    const states = held.get(gamepad.index) ?? new Map<number, InputState>();
    held.set(gamepad.index, states);
    const bindings = settings.gamepadEnabled
      ? gamepadBindingsFor(settings, gamepadProfileFor(gamepad.id, settings.gamepadProfile))
      : null;
    gamepad.buttons.forEach((button, index) => {
      const down = button.pressed || button.value > PRESSED_THRESHOLD;
      step(gamepad, states, index, down, { button: index }, bindings, now);
    });
    gamepad.axes.forEach((value, index) => {
      // A hat switch reported as one axis rests outside the -1..1 range; that is not a push.
      const pushed = Math.abs(value) <= AXIS_MAX ? value : 0;
      const slot = AXIS_SLOT_BASE + index * 2;
      step(
        gamepad,
        states,
        slot,
        pushed < -PRESSED_THRESHOLD,
        { button: index, axis: "negative" },
        bindings,
        now,
      );
      step(
        gamepad,
        states,
        slot + 1,
        pushed > PRESSED_THRESHOLD,
        { button: index, axis: "positive" },
        bindings,
        now,
      );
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
    listConnected().length > 0 && (getClientSettings().gamepadEnabled || inputListeners.size > 0)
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
  releaseControllerInput();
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

/** Every input going down and coming back up, bound or not; the settings page uses it to learn an input. */
export function subscribeGamepadInputs(listener: (event: GamepadInputEvent) => void): () => void {
  inputListeners.add(listener);
  syncPolling();
  return () => {
    inputListeners.delete(listener);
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
