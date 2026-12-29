import type { KeybindingCommand } from "@t3tools/contracts/keybindings";
import { msg, useGT, useMessages } from "gt-react";
import { gamepadBindingKey } from "../../gamepad/gamepadProfiles";
import { type GamepadController, useGamepadController } from "../../gamepad/useGamepadController";
import type { MessageResolver } from "../../i18n/messages";
import { commandLabel } from "../settings/KeybindingsSettings.logic";
import { GamepadGlyph } from "./GamepadGlyph";

// A guide read at a glance wants one word, not the settings page's full command name.
const SHORT_COMMAND_LABELS: Partial<Record<KeybindingCommand, string>> = {
  "request.accept": msg("Accept"),
  "request.decline": msg("Decline"),
  "composer.dictation": msg("Talk"),
  "composer.send": msg("Send"),
  "composer.sendAndNextThread": msg("Send and next"),
  "chat.new": msg("New thread"),
  "thread.readStatus": msg("Status"),
  "thread.previousAttention": msg("Previous waiting"),
  "thread.nextAttention": msg("Next waiting"),
  "thread.previous": msg("Previous thread"),
  "thread.next": msg("Next thread"),
  "thread.stop": msg("Stop"),
  "navigation.back": msg("Back"),
  "navigation.forward": msg("Forward"),
  "announce.toggle": msg("Announcements"),
  "companion.toggle": msg("Exit"),
  "companion.overview": msg("All threads"),
  "commandPalette.toggle": msg("Commands"),
};

function shortCommandLabel(command: KeybindingCommand, messages: MessageResolver): string {
  const label = SHORT_COMMAND_LABELS[command];
  return label === undefined ? commandLabel(command, messages) : messages(label);
}

export type Controller = GamepadController;
export const useController = useGamepadController;

/** The button to press for a command, with what it does: the next step, spelled out. */
export function ControllerHint({
  controller,
  command,
  label,
}: {
  controller: Controller | null;
  command: KeybindingCommand;
  label: string;
}) {
  const binding = controller?.bindings.find((candidate) => candidate.press === command);
  if (controller === null || binding === undefined) return null;
  return (
    <span className="flex shrink-0 items-center gap-2 text-lg text-foreground">
      <GamepadGlyph binding={binding} profile={controller.profile} />
      {label}
    </span>
  );
}

/** Every input the controller has, for learning them; the bar shows only the few that matter now. */
export function ControllerLegend({ controller }: { controller: Controller }) {
  const gt = useGT();
  const messages = useMessages();
  // A command bound twice, as on a D-pad and a stick, is listed once.
  const bindings = controller.bindings.filter(
    (binding, index, all) =>
      all.findIndex(
        (candidate) => candidate.press === binding.press && candidate.hold === binding.hold,
      ) === index,
  );
  return (
    <ul className="grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-x-6 gap-y-3 text-base">
      {bindings.map((binding) =>
        binding.press === undefined ? null : (
          <li key={gamepadBindingKey(binding)} className="flex items-center gap-3">
            <GamepadGlyph binding={binding} profile={controller.profile} />
            <span className="min-w-0 leading-tight">
              <span className="block">{shortCommandLabel(binding.press, messages)}</span>
              {binding.hold === undefined ? null : (
                <span className="block text-sm text-muted-foreground">
                  {gt`Hold: ${shortCommandLabel(binding.hold, messages)}`}
                </span>
              )}
            </span>
          </li>
        ),
      )}
    </ul>
  );
}

export interface ControllerGuideHint {
  readonly command: KeybindingCommand;
  /** What the command does on this screen, when that differs from its usual name. */
  readonly label?: string;
}

/** The few inputs that matter on this screen, in one line. */
export function ControllerHints({
  controller,
  hints,
}: {
  controller: Controller;
  hints: ReadonlyArray<ControllerGuideHint>;
}) {
  const messages = useMessages();
  return (
    <ul className="flex min-w-0 items-center gap-5 overflow-hidden">
      {hints.map((hint) => {
        const binding = controller.bindings.find((candidate) => candidate.press === hint.command);
        return binding === undefined ? null : (
          <li key={hint.command} className="flex shrink-0 items-center gap-2">
            <GamepadGlyph binding={binding} profile={controller.profile} />
            {hint.label ?? shortCommandLabel(hint.command, messages)}
          </li>
        );
      })}
    </ul>
  );
}
