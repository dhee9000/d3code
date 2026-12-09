import {
  DEFAULT_GAMEPAD_BINDINGS,
  type GamepadBinding,
  type KeybindingCommand,
  STATIC_KEYBINDING_COMMANDS,
} from "@t3tools/contracts";
import { Gamepad2Icon, PlusIcon, Trash2Icon, Volume2Icon } from "lucide-react";
import { T, useGT, useMessages } from "gt-react";
import { useEffect, useState, useSyncExternalStore } from "react";

import {
  type GamepadButtonEvent,
  getConnectedGamepadIds,
  subscribeGamepadButtons,
  subscribeGamepadConnections,
} from "../../gamepad/gamepadInput";
import {
  getClientSettings,
  updateClientSettings,
  useClientSettings,
} from "../../hooks/useSettings";
import { listSpeechOutputVoices, speak, speechOutputAvailable } from "../../speech/speechOutput";
import { Button } from "../ui/button";
import { Kbd } from "../ui/kbd";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { commandLabel } from "./KeybindingsSettings.logic";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

const NONE = "none";
const SPEECH_RATES = [0.75, 1, 1.25, 1.5, 1.75, 2] as const;

function useSpeechVoices(): ReadonlyArray<SpeechSynthesisVoice> {
  const [voices, setVoices] = useState(listSpeechOutputVoices);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- browsers load voices lazily and announce them with a voiceschanged event
  useEffect(() => {
    if (!speechOutputAvailable()) return;
    const refresh = () => setVoices(listSpeechOutputVoices());
    refresh();
    window.speechSynthesis.addEventListener("voiceschanged", refresh);
    return () => window.speechSynthesis.removeEventListener("voiceschanged", refresh);
  }, []);
  return voices;
}

function CommandSelect({
  value,
  label,
  onChange,
}: {
  value: KeybindingCommand | undefined;
  label: string;
  onChange: (command: KeybindingCommand | undefined) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const options = [...STATIC_KEYBINDING_COMMANDS].toSorted((left, right) =>
    commandLabel(left, messages).localeCompare(commandLabel(right, messages)),
  );
  return (
    <Select
      value={value ?? NONE}
      onValueChange={(next) => {
        if (next) onChange(next === NONE ? undefined : (next as KeybindingCommand));
      }}
    >
      <SelectTrigger size="sm" aria-label={label} className="w-56">
        <SelectValue>
          {value === undefined ? gt("Nothing") : commandLabel(value, messages)}
        </SelectValue>
      </SelectTrigger>
      <SelectPopup align="end" alignItemWithTrigger={false}>
        <SelectItem value={NONE}>{gt("Nothing")}</SelectItem>
        {options.map((command) => (
          <SelectItem key={command} value={command}>
            {commandLabel(command, messages)}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

export function CompanionSettingsPanel() {
  const gt = useGT();
  const setting = useSearchableSetting();
  const settings = useClientSettings((current) => ({
    gamepadEnabled: current.gamepadEnabled,
    gamepadBindings: current.gamepadBindings,
    speechOutputRate: current.speechOutputRate,
    speechOutputVoice: current.speechOutputVoice,
    announceAttentionEnabled: current.announceAttentionEnabled,
  }));
  const connected = useSyncExternalStore(
    subscribeGamepadConnections,
    getConnectedGamepadIds,
    getConnectedGamepadIds,
  );
  const voices = useSpeechVoices();
  const [lastButton, setLastButton] = useState<GamepadButtonEvent | null>(null);
  const [learningRow, setLearningRow] = useState<number | null>(null);
  const bindings = settings.gamepadBindings;

  const saveBindings = (next: ReadonlyArray<GamepadBinding>) =>
    void updateClientSettings({ gamepadBindings: next });
  const updateBinding = (index: number, patch: Partial<GamepadBinding>) =>
    saveBindings(
      bindings.map((binding, candidate) =>
        candidate === index ? { ...binding, ...patch } : binding,
      ),
    );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the gamepad poller so the page can show presses and learn a button
  useEffect(() => {
    return subscribeGamepadButtons((event) => {
      setLastButton(event);
      if (learningRow === null) return;
      setLearningRow(null);
      // Buttons stay unique: a row that already had the learned button takes the old one.
      const current = getClientSettings().gamepadBindings;
      const previous = current[learningRow]?.button;
      void updateClientSettings({
        gamepadBindings: current.map((binding, index) =>
          index === learningRow
            ? { ...binding, button: event.button }
            : binding.button === event.button && previous !== undefined
              ? { ...binding, button: previous }
              : binding,
        ),
      });
    });
  }, [learningRow]);

  const speechAvailable = speechOutputAvailable();

  return (
    <SettingsPageContainer>
      <SettingsSection id="companion-controller" title={gt("Game controller")}>
        <SettingsRow
          {...setting("companion-controller")}
          description={gt(
            "Use a Bluetooth game controller as a second keyboard. Each button runs a command while this window is in front.",
          )}
          status={
            connected.length === 0
              ? gt("No controller detected. Pair one and press any button.")
              : connected.join(", ")
          }
          control={
            <Switch
              checked={settings.gamepadEnabled}
              aria-label={gt("Enable game controller")}
              onCheckedChange={(checked) => void updateClientSettings({ gamepadEnabled: checked })}
            />
          }
        />
        <SettingsRow
          {...setting("companion-bindings")}
          description={gt(
            "A short press runs the press command on release. Holding runs the hold command instead. A button with only a press command passes the whole press through, which is what dictation's hold mode needs.",
          )}
          status={
            lastButton === null
              ? undefined
              : gt("Last pressed: button {button}", { button: String(lastButton.button) })
          }
        >
          <div className="flex flex-col gap-2 px-3 pb-3 sm:px-4">
            {bindings.map((binding, index) => (
              <div
                key={binding.button}
                className="flex flex-wrap items-center gap-2 rounded-md border border-border/60 px-2 py-1.5"
              >
                <Kbd variant={lastButton?.button === binding.button ? "outline" : "default"}>
                  <Gamepad2Icon aria-hidden />
                  {binding.button}
                </Kbd>
                <Button
                  size="xs"
                  variant={learningRow === index ? "default" : "outline"}
                  onClick={() => setLearningRow(learningRow === index ? null : index)}
                >
                  {learningRow === index ? gt("Press a button…") : gt("Learn")}
                </Button>
                <span className="text-xs text-muted-foreground">{gt("Press")}</span>
                <CommandSelect
                  value={binding.press}
                  label={gt("Command on press")}
                  onChange={(press) => updateBinding(index, { press })}
                />
                <span className="text-xs text-muted-foreground">{gt("Hold")}</span>
                <CommandSelect
                  value={binding.hold}
                  label={gt("Command on hold")}
                  onChange={(hold) => updateBinding(index, { hold })}
                />
                <Button
                  size="icon-micro"
                  variant="ghost-muted"
                  aria-label={gt("Remove binding")}
                  onClick={() =>
                    saveBindings(bindings.filter((_, candidate) => candidate !== index))
                  }
                >
                  <Trash2Icon className="size-3" />
                </Button>
              </div>
            ))}
            <div className="flex gap-2">
              <Button
                size="xs"
                variant="outline"
                onClick={() => {
                  const used = new Set(bindings.map((binding) => binding.button));
                  let button = 0;
                  while (used.has(button)) button += 1;
                  saveBindings([...bindings, { button }]);
                }}
              >
                <PlusIcon className="size-3.5" />
                <T>Add button</T>
              </Button>
              <Button
                size="xs"
                variant="ghost"
                onClick={() => saveBindings(DEFAULT_GAMEPAD_BINDINGS)}
              >
                <T>Reset to defaults</T>
              </Button>
            </div>
          </div>
        </SettingsRow>
      </SettingsSection>
      <SettingsSection id="companion-speech" title={gt("Spoken status")}>
        <SettingsRow
          {...setting("companion-speech")}
          description={gt(
            "Read a thread's status aloud on demand, and announce threads that need you as it happens.",
          )}
          status={speechAvailable ? undefined : gt("This browser cannot speak.")}
          control={
            <Switch
              checked={settings.announceAttentionEnabled}
              disabled={!speechAvailable}
              aria-label={gt("Announce threads that need attention")}
              onCheckedChange={(checked) =>
                void updateClientSettings({ announceAttentionEnabled: checked })
              }
            />
          }
        />
        <SettingsRow
          title={gt("Voice")}
          control={
            <Select
              value={settings.speechOutputVoice === "" ? NONE : settings.speechOutputVoice}
              disabled={!speechAvailable}
              onValueChange={(value) => {
                if (value)
                  void updateClientSettings({ speechOutputVoice: value === NONE ? "" : value });
              }}
            >
              <SelectTrigger size="sm" aria-label={gt("Speech voice")} className="max-w-72">
                <SelectValue>
                  {settings.speechOutputVoice === ""
                    ? gt("System default")
                    : settings.speechOutputVoice}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                <SelectItem value={NONE}>{gt("System default")}</SelectItem>
                {voices.map((voice) => (
                  <SelectItem key={voice.voiceURI} value={voice.name}>
                    {voice.name} <span className="text-xs text-muted-foreground">{voice.lang}</span>
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          }
        />
        <SettingsRow
          title={gt("Speaking rate")}
          control={
            <div className="flex items-center gap-2">
              <Select
                value={String(settings.speechOutputRate)}
                disabled={!speechAvailable}
                onValueChange={(value) => {
                  if (value) void updateClientSettings({ speechOutputRate: Number(value) });
                }}
              >
                <SelectTrigger size="sm" aria-label={gt("Speaking rate")}>
                  <SelectValue>{`${settings.speechOutputRate}×`}</SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  {SPEECH_RATES.map((rate) => (
                    <SelectItem key={rate} value={String(rate)}>
                      {`${rate}×`}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
              <Button
                size="xs"
                variant="outline"
                disabled={!speechAvailable}
                onClick={() =>
                  speak(gt("The agent finished the auth refactor and is waiting for you."))
                }
              >
                <Volume2Icon className="size-3.5" />
                <T>Test</T>
              </Button>
            </div>
          }
        />
      </SettingsSection>
    </SettingsPageContainer>
  );
}
