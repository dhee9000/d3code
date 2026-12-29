import type { KeybindingCommand } from "@t3tools/contracts/keybindings";
import type { GamepadBinding, GamepadBindings } from "@t3tools/contracts/settings";

export interface ControllerGuideState {
  readonly voice: "idle" | "listening" | "transcribing";
  readonly hasDraft: boolean;
  readonly running: boolean;
  readonly pending: "approval" | "question" | null;
  /** Whether the pending question may be closed without an answer. */
  readonly dismissible: boolean;
  /** A thread the server knows has a status to read; a new, unsent one does not. */
  readonly serverThread: boolean;
}

export type ControllerGuideActionId =
  | "approve"
  | "decline"
  | "hearQuestion"
  | "dismissQuestion"
  | "stop"
  | "talk"
  | "answer"
  | "finish"
  | "send"
  | "threads"
  | "model"
  | "status"
  | "companion";

export interface ControllerGuideAction {
  readonly id: ControllerGuideActionId;
  /** One command, or the pair a D-pad axis runs. */
  readonly commands: ReadonlyArray<KeybindingCommand>;
  /** Always there, as opposed to offered by what the thread is doing now. */
  readonly standing: boolean;
}

const now = (
  id: ControllerGuideActionId,
  ...commands: ReadonlyArray<KeybindingCommand>
): ControllerGuideAction => ({ id, commands, standing: false });
const always = (
  id: ControllerGuideActionId,
  ...commands: ReadonlyArray<KeybindingCommand>
): ControllerGuideAction => ({ id, commands, standing: true });

/** What the controller can do in the chat right now, most pressing first. */
export function controllerGuideActions(
  state: ControllerGuideState,
): ReadonlyArray<ControllerGuideAction> {
  // Dictation owns the controller until it ends; the same button finishes it.
  if (state.voice === "listening") return [now("finish", "composer.dictation")];
  if (state.voice === "transcribing") return [];
  return [
    ...(state.pending === "approval"
      ? [now("approve", "request.accept"), now("decline", "request.decline")]
      : []),
    ...(state.pending === "question" ? [now("hearQuestion", "request.accept")] : []),
    state.pending === "question"
      ? now("answer", "composer.dictation")
      : now("talk", "composer.dictation"),
    ...(state.hasDraft ? [now("send", "composer.send")] : []),
    ...(state.pending === "question" && state.dismissible
      ? [now("dismissQuestion", "request.decline")]
      : []),
    ...(state.running ? [now("stop", "thread.stop")] : []),
    always("threads", "thread.previous", "thread.next"),
    always("model", "modelPicker.toggle"),
    ...(state.serverThread ? [always("status", "thread.readStatus")] : []),
    always("companion", "companion.toggle"),
  ];
}

export interface ControllerGuideBinding {
  readonly binding: GamepadBinding;
  readonly hold: boolean;
}

/** The input that runs `command`: a plain press if there is one, else a chord, else a hold. */
export function controllerBindingForCommand(
  bindings: GamepadBindings,
  command: KeybindingCommand,
): ControllerGuideBinding | null {
  const press =
    bindings.find((binding) => binding.press === command && binding.chord === undefined) ??
    bindings.find((binding) => binding.press === command);
  if (press !== undefined) return { binding: press, hold: false };
  const hold = bindings.find((binding) => binding.hold === command);
  return hold === undefined ? null : { binding: hold, hold: true };
}
