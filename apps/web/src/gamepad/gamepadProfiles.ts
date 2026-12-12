import type { ClientSettings, GamepadBinding, GamepadBindings } from "@t3tools/contracts";
import { type M, msg } from "gt-react";

export type GamepadInput = Pick<GamepadBinding, "button" | "axis">;

export function gamepadInputKey(input: GamepadInput): string {
  if (input.axis === undefined) return `b${input.button}`;
  return `a${input.button}${input.axis === "negative" ? "-" : "+"}`;
}

export function sameGamepadInput(left: GamepadInput, right: GamepadInput): boolean {
  return left.button === right.button && left.axis === right.axis;
}

/** A controller the app knows by name: what its inputs are called and what they do out of the box. */
export interface GamepadProfile {
  readonly id: string;
  readonly name: string;
  readonly matches: (gamepadId: string) => boolean;
  /** The marking on each input, by input key. */
  readonly labels: Readonly<Record<string, string>>;
  readonly bindings: GamepadBindings;
}

/** The marking on an input, or its number on a controller with no profile. */
export function gamepadInputLabel(
  input: GamepadInput,
  profile: GamepadProfile | null,
  messages: M,
): string {
  const label = profile?.labels[gamepadInputKey(input)];
  if (label !== undefined) return messages(label);
  if (input.axis === undefined) return String(input.button);
  return `${messages(msg`Axis ${{ axis: String(input.button) }}`)} ${input.axis === "negative" ? "−" : "+"}`;
}

const DPAD_UP = msg("D-pad up");
const DPAD_DOWN = msg("D-pad down");
const DPAD_LEFT = msg("D-pad left");
const DPAD_RIGHT = msg("D-pad right");

// Outside its Xbox and Switch modes the Zero 2 has no standard layout: the D-pad arrives as the
// left stick and the buttons keep their raw order, which leaves gaps at 2 and 5.
const EIGHTBITDO_ZERO_2: GamepadProfile = {
  id: "8bitdo-zero-2",
  name: "8BitDo Zero 2",
  matches: (gamepadId) => /zero 2/i.test(gamepadId) || /2dc8\D+3230/i.test(gamepadId),
  labels: {
    b0: "B",
    b1: "A",
    b3: "Y",
    b4: "X",
    b6: "L",
    b7: "R",
    b10: "Select",
    b11: "Start",
    "a1-": DPAD_UP,
    "a1+": DPAD_DOWN,
    "a0-": DPAD_LEFT,
    "a0+": DPAD_RIGHT,
  },
  bindings: [
    { button: 0, press: "request.accept" },
    { button: 1, press: "request.decline", hold: "thread.stop" },
    { button: 3, press: "composer.dictation" },
    { button: 4, press: "thread.readStatus" },
    { button: 6, press: "thread.previousAttention" },
    { button: 7, press: "thread.nextAttention" },
    { button: 10, press: "announce.toggle", hold: "companion.toggle" },
    { button: 11, press: "composer.send", hold: "commandPalette.toggle" },
    { button: 1, axis: "negative", press: "thread.previous" },
    { button: 1, axis: "positive", press: "thread.next" },
    { button: 0, axis: "negative", press: "navigation.back" },
    { button: 0, axis: "positive", press: "navigation.forward" },
  ],
};

export const GAMEPAD_PROFILES: ReadonlyArray<GamepadProfile> = [EIGHTBITDO_ZERO_2];

export function gamepadProfileFor(gamepadId: string): GamepadProfile | null {
  return GAMEPAD_PROFILES.find((profile) => profile.matches(gamepadId)) ?? null;
}

/** The bindings a controller runs: the user's for its profile, else the profile's own, else the shared set. */
export function gamepadBindingsFor(
  settings: Pick<ClientSettings, "gamepadBindings" | "gamepadProfileBindings">,
  profile: GamepadProfile | null,
): GamepadBindings {
  if (profile === null) return settings.gamepadBindings;
  return settings.gamepadProfileBindings[profile.id] ?? profile.bindings;
}
