import type { KeybindingCommand } from "@t3tools/contracts/keybindings";

import { TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR } from "../components/chat/composerFocusRedirect";

type ControllerDirection = "up" | "down" | "left" | "right";
type ControllerIntent = ControllerDirection | "confirm" | "back";

/**
 * What a bound command means as a plain gesture. The D-pad and the two face buttons keep their
 * commands (next thread, accept, ...) in the chat; an open popup reads the same press as "down"
 * or "confirm" instead. Keyed by command, so it follows a rebound controller.
 */
const INTENT_BY_COMMAND: Partial<Record<KeybindingCommand, ControllerIntent>> = {
  "thread.previous": "up",
  "thread.next": "down",
  "navigation.back": "left",
  "navigation.forward": "right",
  "request.accept": "confirm",
  "request.decline": "back",
};

function controllerIntentForCommand(command: KeybindingCommand): ControllerIntent | null {
  return INTENT_BY_COMMAND[command] ?? null;
}

const KEY_BY_INTENT: Readonly<Record<ControllerIntent, string>> = {
  up: "ArrowUp",
  down: "ArrowDown",
  left: "ArrowLeft",
  right: "ArrowRight",
  confirm: "Enter",
  back: "Escape",
};

/**
 * An open menu, picker, dialog or palette: they all already answer arrows, Enter and Escape, so
 * the controller drives them as those keys.
 */
const popupContext = {
  active: () => document.querySelector(TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR) !== null,
  handle: (intent: ControllerIntent) => {
    const key = KEY_BY_INTENT[intent];
    const target =
      document.activeElement instanceof HTMLElement ? document.activeElement : document.body;
    const init = { key, code: key, bubbles: true, cancelable: true, composed: true };
    const unhandled = target.dispatchEvent(new KeyboardEvent("keydown", init));
    target.dispatchEvent(new KeyboardEvent("keyup", init));
    // A scripted Enter never activates a native control, so the press is finished for it.
    if (
      intent === "confirm" &&
      unhandled &&
      (target instanceof HTMLButtonElement || target instanceof HTMLAnchorElement)
    ) {
      target.click();
    }
    return true;
  },
};

/** Offers a controller press to an open popup. False means: run the bound command. */
export function routeControllerCommand(command: KeybindingCommand): boolean {
  const intent = controllerIntentForCommand(command);
  if (intent === null) return false;
  if (popupContext.active()) return popupContext.handle(intent);
  return false;
}
