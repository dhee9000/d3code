import type { GamepadBindings } from "@t3tools/contracts/settings";
import { useSyncExternalStore } from "react";

import { useClientSettings } from "../hooks/useSettings";
import { getConnectedGamepadIds, subscribeGamepadConnections } from "./gamepadInput";
import { type GamepadProfile, gamepadBindingsFor, gamepadProfileFor } from "./gamepadProfiles";

export interface GamepadController {
  readonly profile: GamepadProfile | null;
  readonly bindings: GamepadBindings;
}

/** The connected controller's art and bindings, or null when none is connected and switched on. */
export function useGamepadController(): GamepadController | null {
  const connected = useSyncExternalStore(
    subscribeGamepadConnections,
    getConnectedGamepadIds,
    getConnectedGamepadIds,
  );
  const settings = useClientSettings((current) => ({
    gamepadEnabled: current.gamepadEnabled,
    gamepadBindings: current.gamepadBindings,
    gamepadProfileBindings: current.gamepadProfileBindings,
    gamepadProfile: current.gamepadProfile,
  }));
  const gamepadId = connected[0];
  if (gamepadId === undefined || !settings.gamepadEnabled) return null;
  const profile = gamepadProfileFor(gamepadId, settings.gamepadProfile);
  return { profile, bindings: gamepadBindingsFor(settings, profile) };
}
