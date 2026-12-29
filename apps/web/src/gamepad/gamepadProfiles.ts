import {
  type ClientSettings,
  DEFAULT_GAMEPAD_BINDINGS,
  type GamepadBinding,
  type GamepadBindings,
} from "@t3tools/contracts/settings";
import { type M, msg } from "gt-react";

export type GamepadInput = Pick<GamepadBinding, "button" | "axis">;

export const AUTO_GAMEPAD_PROFILE = "auto";
export const GENERIC_GAMEPAD_PROFILE = "generic";

export function gamepadInputKey(input: GamepadInput): string {
  if (input.axis === undefined) return `b${input.button}`;
  return `a${input.button}${input.axis === "negative" ? "-" : "+"}`;
}

export function gamepadBindingKey(binding: GamepadBinding): string {
  const key = gamepadInputKey(binding);
  return binding.chord === undefined ? key : `${gamepadInputKey(binding.chord)}+${key}`;
}

export function sameGamepadInput(left: GamepadInput, right: GamepadInput): boolean {
  return left.button === right.button && left.axis === right.axis;
}

/** A controller the app knows by name: what its inputs are called and what they do out of the box. */
export interface GamepadProfile {
  readonly id: string;
  readonly name: string;
  readonly matches: (gamepadId: string) => boolean;
  /** Whose button art to draw. */
  readonly family: "playstation" | "xbox" | "retro";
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

export function gamepadBindingLabel(
  binding: GamepadBinding,
  profile: GamepadProfile | null,
  messages: M,
): string {
  const label = gamepadInputLabel(binding, profile, messages);
  return binding.chord === undefined
    ? label
    : `${gamepadInputLabel(binding.chord, profile, messages)} + ${label}`;
}

const DPAD_UP = msg("D-pad up");
const DPAD_DOWN = msg("D-pad down");
const DPAD_LEFT = msg("D-pad left");
const DPAD_RIGHT = msg("D-pad right");

// What the Gamepad API's standard layout shares across full-size controllers.
const STANDARD_LABELS = {
  b12: DPAD_UP,
  b13: DPAD_DOWN,
  b14: DPAD_LEFT,
  b15: DPAD_RIGHT,
  "a1-": msg("Left stick up"),
  "a1+": msg("Left stick down"),
  "a0-": msg("Left stick left"),
  "a0+": msg("Left stick right"),
  "a3-": msg("Right stick up"),
  "a3+": msg("Right stick down"),
  "a2-": msg("Right stick left"),
  "a2+": msg("Right stick right"),
};

const PLAYSTATION_LABELS = {
  ...STANDARD_LABELS,
  b0: "✕",
  b1: "○",
  b2: "□",
  b3: "△",
  b4: "L1",
  b5: "R1",
  b6: "L2",
  b7: "R2",
  b9: "Options",
  b10: "L3",
  b11: "R3",
  b16: "PS",
  b17: msg("Touchpad"),
};

const DUALSHOCK_4: GamepadProfile = {
  id: "dualshock-4",
  name: "DualShock 4",
  matches: (gamepadId) => /dualshock 4|054c\D+(05c4|09cc)/i.test(gamepadId),
  family: "playstation",
  labels: { ...PLAYSTATION_LABELS, b8: "Share" },
  bindings: DEFAULT_GAMEPAD_BINDINGS,
};

const DUALSENSE: GamepadProfile = {
  id: "dualsense",
  name: "DualSense",
  matches: (gamepadId) => /dualsense|054c\D+(0ce6|0df2)/i.test(gamepadId),
  family: "playstation",
  labels: { ...PLAYSTATION_LABELS, b8: "Create" },
  bindings: DEFAULT_GAMEPAD_BINDINGS,
};

// The 360, One, and Series pads share one layout; only the names of the two middle buttons moved.
const XBOX: GamepadProfile = {
  id: "xbox",
  name: "Xbox",
  matches: (gamepadId) => /xbox|xinput|045e\D+[0-9a-f]{4}/i.test(gamepadId),
  family: "xbox",
  labels: {
    ...STANDARD_LABELS,
    b0: "A",
    b1: "B",
    b2: "X",
    b3: "Y",
    b4: "LB",
    b5: "RB",
    b6: "LT",
    b7: "RT",
    b8: "View",
    b9: "Menu",
    b10: "LS",
    b11: "RS",
    b16: "Xbox",
  },
  bindings: DEFAULT_GAMEPAD_BINDINGS,
};

// In its macOS mode the Zero 2 announces itself as a DualShock 4, so it is rarely matched by name
// and has to be picked. Its buttons follow the standard layout; its D-pad arrives as the left stick.
const EIGHTBITDO_ZERO_2: GamepadProfile = {
  id: "8bitdo-zero-2",
  name: "8BitDo Zero 2",
  matches: (gamepadId) => /zero 2/i.test(gamepadId) || /2dc8\D+3230/i.test(gamepadId),
  family: "retro",
  labels: {
    b0: "B",
    b1: "A",
    b2: "Y",
    b3: "X",
    b4: "L",
    b5: "R",
    b8: "Select",
    b9: "Start",
    "a1-": DPAD_UP,
    "a1+": DPAD_DOWN,
    "a0-": DPAD_LEFT,
    "a0+": DPAD_RIGHT,
  },
  bindings: DEFAULT_GAMEPAD_BINDINGS.filter(
    (binding) => binding.axis !== undefined || binding.button < 12,
  ),
};

export const GAMEPAD_PROFILES: ReadonlyArray<GamepadProfile> = [
  DUALSHOCK_4,
  DUALSENSE,
  XBOX,
  EIGHTBITDO_ZERO_2,
];

/** The preset a controller runs: the one the user picked, else the one its name gives away. */
export function gamepadProfileFor(gamepadId: string, chosen: string): GamepadProfile | null {
  if (chosen === GENERIC_GAMEPAD_PROFILE) return null;
  return (
    GAMEPAD_PROFILES.find((profile) => profile.id === chosen) ??
    GAMEPAD_PROFILES.find((profile) => profile.matches(gamepadId)) ??
    null
  );
}

/** The bindings a controller runs: the user's for its profile, else the profile's own, else the shared set. */
export function gamepadBindingsFor(
  settings: Pick<ClientSettings, "gamepadBindings" | "gamepadProfileBindings">,
  profile: GamepadProfile | null,
): GamepadBindings {
  if (profile === null) return settings.gamepadBindings;
  return settings.gamepadProfileBindings[profile.id] ?? profile.bindings;
}
