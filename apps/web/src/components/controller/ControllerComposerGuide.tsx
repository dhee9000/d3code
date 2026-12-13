import { msg, useGT, useMessages } from "gt-react";

import {
  type ControllerGuideAction,
  type ControllerGuideActionId,
  type ControllerGuideState,
  controllerBindingForCommand,
  controllerGuideActions,
} from "../../gamepad/controllerGuide";
import { useInputDevice } from "../../gamepad/inputDevice";
import { type GamepadController, useGamepadController } from "../../gamepad/useGamepadController";
import { cn } from "~/lib/utils";
import { ComposerDictationLevel } from "../chat/ComposerSpeechButton";
import { GamepadGlyph } from "../companion/GamepadGlyph";

const ACTION_LABELS: Readonly<Record<ControllerGuideActionId, string>> = {
  approve: msg("Approve"),
  decline: msg("Decline"),
  hearQuestion: msg("Hear question"),
  dismissQuestion: msg("Dismiss"),
  stop: msg("Stop"),
  talk: msg("Talk"),
  answer: msg("Answer"),
  finish: msg("Finish"),
  send: msg("Send"),
  threads: msg("Threads"),
  model: msg("Model"),
  status: msg("Status"),
  companion: msg("Companion view"),
};

function GuideAction({
  action,
  controller,
}: {
  action: ControllerGuideAction;
  controller: GamepadController;
}) {
  const gt = useGT();
  const messages = useMessages();
  const inputs = action.commands.flatMap((command) => {
    const found = controllerBindingForCommand(controller.bindings, command);
    return found === null ? [] : [{ command, ...found }];
  });
  // An action the controller has no input for is one it cannot take, so it is not offered.
  if (inputs.length !== action.commands.length) return null;
  return (
    <li
      className={cn(
        "flex shrink-0 items-center gap-1.5",
        action.standing ? "text-muted-foreground" : "font-medium text-foreground",
      )}
    >
      {inputs.some((input) => input.hold) ? (
        <span className="text-xs font-normal text-muted-foreground">
          {gt({ context: "verb, keep a controller button pressed" })`Hold`}
        </span>
      ) : null}
      {/* The glyphs are drawn for the companion board, read from across a room; here they sit in a line of text. */}
      <span className="inline-flex items-center gap-0.5 [zoom:0.7]">
        {inputs.map((input) => (
          <GamepadGlyph key={input.command} binding={input.binding} profile={controller.profile} />
        ))}
      </span>
      {messages(ACTION_LABELS[action.id])}
    </li>
  );
}

/**
 * What the composer shows in place of its text box while a controller is the device in hand: the
 * draft, if there is one, and the buttons that act on the thread as it is now.
 */
export function ControllerComposerGuide({
  draftText,
  voiceMeterKey,
  ...state
}: ControllerGuideState & {
  readonly draftText: string;
  /** The dictation whose level this row draws, when the composer would have drawn it over the text box. */
  readonly voiceMeterKey: string | null;
}) {
  const gt = useGT();
  const device = useInputDevice();
  const controller = useGamepadController();
  if (device !== "controller" || controller === null) return null;
  const actions = controllerGuideActions(state);
  const current = actions.filter((action) => !action.standing);
  const standing = actions.filter((action) => action.standing);
  const draft = draftText.trim();
  return (
    <div
      role="group"
      aria-label={gt`Controller actions`}
      data-controller-composer-guide="true"
      className="flex min-h-11 flex-col justify-center gap-2 pb-1 text-sm"
    >
      {draft === "" ? null : (
        <p dir="auto" className="line-clamp-3 text-base whitespace-pre-wrap text-foreground">
          {draft}
        </p>
      )}
      <div className="flex min-w-0 flex-wrap items-center justify-center gap-x-4 gap-y-1.5">
        {state.voice === "idle" ? null : (
          <span className="flex min-w-0 items-center gap-3 text-muted-foreground">
            {voiceMeterKey === null ? null : (
              <ComposerDictationLevel
                size="compact"
                ownerKey={voiceMeterKey}
                live={state.voice === "listening"}
              />
            )}
            {state.voice === "listening" ? gt`Listening…` : gt`Writing it down…`}
          </span>
        )}
        <ul className="flex min-w-0 flex-wrap items-center justify-center gap-x-4 gap-y-1.5">
          {current.map((action) => (
            <GuideAction key={action.id} action={action} controller={controller} />
          ))}
          {current.length === 0 || standing.length === 0 ? null : (
            <li aria-hidden className="h-4 w-px shrink-0 bg-border" />
          )}
          {standing.map((action) => (
            <GuideAction key={action.id} action={action} controller={controller} />
          ))}
        </ul>
      </div>
    </div>
  );
}
