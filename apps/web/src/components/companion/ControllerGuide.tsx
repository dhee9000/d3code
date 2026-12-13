import type { KeybindingCommand } from "@t3tools/contracts";
import { msg, useGT, useMessages } from "gt-react";
import { ChevronDownIcon, ChevronUpIcon } from "lucide-react";

import { toggleCompanionGuide, useCompanionGuideOpen } from "../../companion/companionMode";
import { gamepadBindingKey } from "../../gamepad/gamepadProfiles";
import { type GamepadController, useGamepadController } from "../../gamepad/useGamepadController";
import type { MessageResolver } from "../../i18n/messages";
import { commandLabel } from "../settings/KeybindingsSettings.logic";
import { Button } from "../ui/button";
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

function ControllerLegend({ controller }: { controller: Controller }) {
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

/**
 * The few inputs that matter on this screen, floating in the board's bottom margin. The whole
 * list opens above it on request.
 */
export function ControllerGuide({
  controller,
  hints,
}: {
  controller: Controller | null;
  hints: ReadonlyArray<ControllerGuideHint>;
}) {
  const gt = useGT();
  const messages = useMessages();
  const open = useCompanionGuideOpen();
  if (controller === null) return null;
  const shown = hints.flatMap((hint) => {
    const binding = controller.bindings.find((candidate) => candidate.press === hint.command);
    return binding === undefined ? [] : [{ ...hint, binding }];
  });
  return (
    <div className="pointer-events-none absolute inset-x-3 bottom-3 z-10 flex flex-col items-center gap-3">
      {open ? (
        <div
          id="companion-controller-legend"
          className="pointer-events-auto max-h-[70dvh] w-full max-w-6xl overflow-y-auto rounded-3xl border border-border bg-popover p-6 text-popover-foreground shadow-xl motion-safe:animate-step-in"
        >
          <ControllerLegend controller={controller} />
        </div>
      ) : null}
      <div className="pointer-events-auto flex max-w-full items-center gap-5 overflow-hidden rounded-full border border-border bg-popover py-1 pr-1 pl-4 text-base text-popover-foreground shadow-lg">
        {shown.map((hint) => (
          <span key={hint.command} className="flex shrink-0 items-center gap-2">
            <GamepadGlyph binding={hint.binding} profile={controller.profile} />
            {hint.label ?? shortCommandLabel(hint.command, messages)}
          </span>
        ))}
        <Button
          size="sm"
          variant="ghost"
          aria-expanded={open}
          aria-controls="companion-controller-legend"
          onClick={toggleCompanionGuide}
        >
          {open ? <ChevronDownIcon /> : <ChevronUpIcon />}
          {open ? gt`Hide controls` : gt`All controls`}
        </Button>
      </div>
    </div>
  );
}
