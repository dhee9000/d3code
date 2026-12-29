import { type KeybindingCommand, STATIC_KEYBINDING_COMMANDS } from "@t3tools/contracts/keybindings";
import { READ_ALOUD_LABELS } from "@t3tools/contracts/readAloud";
import { DEFAULT_GAMEPAD_BINDINGS, type GamepadBinding } from "@t3tools/contracts/settings";
import { useNavigate } from "@tanstack/react-router";
import {
  Gamepad2Icon,
  KanbanIcon,
  MonitorIcon,
  PlusIcon,
  Trash2Icon,
  Volume2Icon,
} from "lucide-react";
import { T, useGT, useMessages } from "gt-react";
import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from "react";

import { setCompanionMode } from "../../companion/companionMode";
import {
  type GamepadInputEvent,
  getConnectedGamepadIds,
  subscribeGamepadConnections,
  subscribeGamepadInputs,
} from "../../gamepad/gamepadInput";
import {
  AUTO_GAMEPAD_PROFILE,
  GAMEPAD_PROFILES,
  GENERIC_GAMEPAD_PROFILE,
  type GamepadInput,
  gamepadBindingKey,
  gamepadBindingLabel,
  gamepadBindingsFor,
  gamepadInputLabel,
  gamepadProfileFor,
  sameGamepadInput,
} from "../../gamepad/gamepadProfiles";
import {
  getClientSettings,
  updateClientSettings,
  useClientSettings,
} from "../../hooks/useSettings";
import {
  getLastSpoken,
  listSpeechOutputVoices,
  speak,
  speechOutputAvailable,
  subscribeLastSpoken,
} from "../../speech/speechOutput";
import { serverVoiceConfigured } from "../../speech/speechOutputQueue";
import { useEnvironments } from "../../state/environments";
import { IdleTimeoutSelect } from "../companion/IdleTimeoutSelect";
import { SceneSelect } from "../companion/ScenePicker";
import { Button } from "../ui/button";
import { Kbd } from "../ui/kbd";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { JevKeySetting } from "./JevKeySetting";
import { commandLabel } from "./KeybindingsSettings.logic";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

const NONE = "none";
const SPEECH_RATES = [0.75, 1, 1.25, 1.5, 1.75, 2] as const;

function useSpeechVoices(): ReadonlyArray<SpeechSynthesisVoice> {
  const [voices, setVoices] = useState(listSpeechOutputVoices);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- browsers load voices lazily and announce them with a voiceschanged event
  useEffect(() => {
    if (!("speechSynthesis" in window)) return;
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
          {value === undefined ? gt`Nothing` : commandLabel(value, messages)}
        </SelectValue>
      </SelectTrigger>
      <SelectPopup align="end" alignItemWithTrigger={false}>
        <SelectItem value={NONE}>{gt`Nothing`}</SelectItem>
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
  const messages = useMessages();
  const setting = useSearchableSetting();
  const navigate = useNavigate();
  const settings = useClientSettings((current) => ({
    gamepadEnabled: current.gamepadEnabled,
    gamepadBindings: current.gamepadBindings,
    gamepadProfileBindings: current.gamepadProfileBindings,
    gamepadProfile: current.gamepadProfile,
    speechOutputRate: current.speechOutputRate,
    speechOutputVoice: current.speechOutputVoice,
    speechOutputEngine: current.speechOutputEngine,
    readAloud: current.readAloud,
    announceAttentionEnabled: current.announceAttentionEnabled,
  }));
  const connected = useSyncExternalStore(
    subscribeGamepadConnections,
    getConnectedGamepadIds,
    getConnectedGamepadIds,
  );
  const voices = useSpeechVoices();
  const [lastInput, setLastInput] = useState<GamepadInput | null>(null);
  const [learningRow, setLearningRow] = useState<number | null>(null);
  const learnedInputs = useRef<Array<GamepadInput>>([]);
  const profile = gamepadProfileFor(connected[0] ?? "", settings.gamepadProfile);
  const bindings = gamepadBindingsFor(settings, profile);

  const saveBindings = (next: ReadonlyArray<GamepadBinding>) => {
    const current = getClientSettings();
    void updateClientSettings(
      profile === null
        ? { gamepadBindings: next }
        : { gamepadProfileBindings: { ...current.gamepadProfileBindings, [profile.id]: next } },
    );
  };
  const resetBindings = () => {
    if (profile === null) {
      void updateClientSettings({ gamepadBindings: DEFAULT_GAMEPAD_BINDINGS });
      return;
    }
    void updateClientSettings({
      gamepadProfileBindings: Object.fromEntries(
        Object.entries(getClientSettings().gamepadProfileBindings).filter(
          ([id]) => id !== profile.id,
        ),
      ),
    });
  };
  const updateBinding = (index: number, patch: Partial<GamepadBinding>) =>
    saveBindings(
      bindings.map((binding, candidate) =>
        candidate === index ? { ...binding, ...patch } : binding,
      ),
    );

  const onGamepadInput = useEffectEvent(({ input, phase }: GamepadInputEvent) => {
    if (phase === "down") {
      setLastInput(input);
      if (learningRow !== null) learnedInputs.current.push(input);
      return;
    }
    // The first release ends the take: one input is a button, two held together are a chord.
    const [first, second] = learnedInputs.current;
    if (learningRow === null || first === undefined) return;
    learnedInputs.current = [];
    setLearningRow(null);
    const previous = bindings[learningRow];
    if (previous === undefined) return;
    const learned: GamepadBinding =
      second === undefined ? { ...first } : { ...second, chord: { ...first } };
    const learnedKey = gamepadBindingKey(learned);
    const place = (binding: GamepadBinding, at: GamepadBinding): GamepadBinding => ({
      button: at.button,
      ...(at.axis === undefined ? {} : { axis: at.axis }),
      ...(at.chord === undefined ? {} : { chord: at.chord }),
      ...(binding.press === undefined ? {} : { press: binding.press }),
      ...(binding.hold === undefined || at.chord !== undefined ? {} : { hold: binding.hold }),
    });
    // Inputs stay unique: a row that already had the learned input takes the old one.
    saveBindings(
      bindings.map((binding, index) =>
        index === learningRow
          ? place(binding, learned)
          : gamepadBindingKey(binding) === learnedKey
            ? place(binding, previous)
            : binding,
      ),
    );
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the gamepad poller so the page can show presses and learn an input
  useEffect(() => subscribeGamepadInputs((event) => onGamepadInput(event)), []);

  const speechAvailable = speechOutputAvailable();
  const { environments } = useEnvironments();
  const spoken = useSyncExternalStore(subscribeLastSpoken, getLastSpoken, getLastSpoken);
  const serverVoice = settings.speechOutputEngine === "server";
  const serverVoiceReady = serverVoiceConfigured(settings.readAloud);
  const serverEnvironment =
    environments.find(
      (environment) => environment.environmentId === settings.readAloud.environmentId,
    )?.label ?? gt`an environment that is not connected`;
  const serverProvider = READ_ALOUD_LABELS[settings.readAloud.provider];
  const serverVoiceSummary =
    settings.readAloud.voice === ""
      ? gt`${{ provider: serverProvider }} with its default voice, on ${{ environment: serverEnvironment }}.`
      : gt`${{ provider: serverProvider }} with the voice ${{ voice: settings.readAloud.voice }}, on ${{ environment: serverEnvironment }}.`;

  return (
    <SettingsPageContainer>
      <SettingsSection title={gt`Companion view`}>
        <SettingsRow
          {...setting("companion-view")}
          description={gt`Shows the open thread's status, and the other threads that want you, large enough to read from across the room. Controller buttons and shortcuts keep working on the open thread.`}
          control={
            <Button size="sm" variant="outline" onClick={() => setCompanionMode(true)}>
              <MonitorIcon />
              <T>Open companion view</T>
            </Button>
          }
        />
        <SettingsRow
          {...setting("companion-scene")}
          devicePreference
          description={gt`The moving backdrop behind the companion view and the board, drawn in your theme's colors a few times a second. Still turns it off.`}
          control={<SceneSelect />}
        />
        <SettingsRow
          {...setting("companion-idle")}
          devicePreference
          description={gt`With no mouse, keyboard or controller input for this long, the companion view shows a clock with your threads drawn around it. Any input brings the board back, and so does a thread that starts waiting on you or fails. It never starts while a thread is waiting on you or while you are dictating.`}
          control={<IdleTimeoutSelect />}
        />
      </SettingsSection>
      <SettingsSection title={gt({ context: "the board of threads" })`Board`}>
        <SettingsRow
          {...setting("companion-board-open")}
          description={gt`Every open thread as a card in one of five columns, from not started to done.`}
          control={
            <Button size="sm" variant="outline" onClick={() => void navigate({ to: "/board" })}>
              <KanbanIcon />
              <T>Open board</T>
            </Button>
          }
        />
        <JevKeySetting />
      </SettingsSection>
      <SettingsSection title={gt`Game controller`}>
        <SettingsRow
          {...setting("companion-controller")}
          description={gt`Use a Bluetooth game controller as a second keyboard. Each button runs a command while this window is in front.`}
          status={
            connected.length === 0
              ? gt`No controller detected. Pair one and press any button.`
              : connected.join(", ")
          }
          control={
            <Switch
              checked={settings.gamepadEnabled}
              aria-label={gt`Enable game controller`}
              onCheckedChange={(checked) => void updateClientSettings({ gamepadEnabled: checked })}
            />
          }
        />
        <SettingsRow
          {...setting("companion-bindings")}
          description={gt`Pick your controller to get its button names. Some controllers announce themselves as another model, so Automatic can guess wrong. A short press runs the press command on release; holding runs the hold command instead. Learn takes a button, a direction, or two held together as a chord.`}
          status={
            lastInput === null
              ? undefined
              : gt`Last pressed: ${gamepadInputLabel(lastInput, profile, messages)}`
          }
          control={
            <Select
              value={settings.gamepadProfile}
              onValueChange={(value) => {
                if (!value) return;
                learnedInputs.current = [];
                setLearningRow(null);
                void updateClientSettings({ gamepadProfile: value });
              }}
            >
              <SelectTrigger size="sm" aria-label={gt`Controller`} className="w-56">
                <SelectValue>
                  {settings.gamepadProfile === AUTO_GAMEPAD_PROFILE
                    ? gt`Automatic: ${profile?.name ?? gt`Generic`}`
                    : (profile?.name ?? gt`Generic`)}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                <SelectItem value={AUTO_GAMEPAD_PROFILE}>{gt`Automatic`}</SelectItem>
                {GAMEPAD_PROFILES.map((candidate) => (
                  <SelectItem key={candidate.id} value={candidate.id}>
                    {candidate.name}
                  </SelectItem>
                ))}
                <SelectItem value={GENERIC_GAMEPAD_PROFILE}>{gt`Generic`}</SelectItem>
              </SelectPopup>
            </Select>
          }
        >
          <div className="flex flex-col gap-2 px-3 pb-3 sm:px-4">
            {bindings.map((binding, index) => (
              <div
                key={gamepadBindingKey(binding)}
                className="flex flex-wrap items-center gap-2 rounded-md border border-border/60 px-2 py-1.5"
              >
                <Kbd
                  variant={
                    lastInput !== null &&
                    binding.chord === undefined &&
                    sameGamepadInput(lastInput, binding)
                      ? "outline"
                      : "default"
                  }
                >
                  <Gamepad2Icon aria-hidden />
                  {gamepadBindingLabel(binding, profile, messages)}
                </Kbd>
                <Button
                  size="xs"
                  variant={learningRow === index ? "default" : "outline"}
                  onClick={() => {
                    learnedInputs.current = [];
                    setLearningRow(learningRow === index ? null : index);
                  }}
                >
                  {learningRow === index
                    ? gt`Press one, or hold one and press another…`
                    : gt`Learn`}
                </Button>
                <span className="text-xs text-muted-foreground">{gt`Press`}</span>
                <CommandSelect
                  value={binding.press}
                  label={gt`Command on press`}
                  onChange={(press) => updateBinding(index, { press })}
                />
                {binding.chord === undefined ? (
                  <>
                    <span className="text-xs text-muted-foreground">{gt`Hold`}</span>
                    <CommandSelect
                      value={binding.hold}
                      label={gt`Command on hold`}
                      onChange={(hold) => updateBinding(index, { hold })}
                    />
                  </>
                ) : null}
                <Button
                  size="icon-micro"
                  variant="ghost-muted"
                  aria-label={gt`Remove binding`}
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
                  const used = new Set(
                    bindings
                      .filter(
                        (binding) => binding.axis === undefined && binding.chord === undefined,
                      )
                      .map((binding) => binding.button),
                  );
                  let button = 0;
                  while (used.has(button)) button += 1;
                  saveBindings([...bindings, { button }]);
                }}
              >
                <PlusIcon className="size-3.5" />
                <T>Add button</T>
              </Button>
              <Button size="xs" variant="ghost" onClick={resetBindings}>
                <T>Reset to defaults</T>
              </Button>
            </div>
          </div>
        </SettingsRow>
      </SettingsSection>
      <SettingsSection title={gt`Spoken status`}>
        <SettingsRow
          {...setting("companion-speech")}
          description={gt`Read a thread's status aloud on demand, and announce threads that need you as it happens.`}
          status={speechAvailable ? undefined : gt`This browser cannot speak.`}
          control={
            <Switch
              checked={settings.announceAttentionEnabled}
              disabled={!speechAvailable}
              aria-label={gt`Announce threads that need attention`}
              onCheckedChange={(checked) =>
                void updateClientSettings({ announceAttentionEnabled: checked })
              }
            />
          }
        />
        <SettingsRow
          {...setting("companion-speech-engine")}
          description={gt`The system voice works with no setup. The server voice speaks with the provider, model and voice chosen for read aloud, and falls back to the system voice when it cannot.`}
          control={
            <Select
              value={settings.speechOutputEngine}
              onValueChange={(value) => {
                if (value) void updateClientSettings({ speechOutputEngine: value });
              }}
            >
              <SelectTrigger size="sm" aria-label={gt`Voice engine`}>
                <SelectValue>{serverVoice ? gt`Server voice` : gt`System voice`}</SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                <SelectItem value="system">{gt`System voice`}</SelectItem>
                <SelectItem value="server">{gt`Server voice`}</SelectItem>
              </SelectPopup>
            </Select>
          }
        />
        {serverVoice && (
          <SettingsRow
            title={gt`Server voice`}
            description={
              serverVoiceReady
                ? serverVoiceSummary
                : gt`Read aloud has no environment voice yet, so the system voice speaks. Choose a provider and voice under Read aloud in Voice settings.`
            }
            status={
              spoken.fallback
                ? spoken.fallback.timedOut
                  ? gt`The server voice took too long, so the system voice spoke the last line.`
                  : gt`The system voice spoke the last line: ${{ reason: spoken.fallback.detail }}`
                : undefined
            }
            control={
              <Button
                size="xs"
                variant="outline"
                onClick={() => void navigate({ to: "/settings/voice" })}
              >
                <T>Open Voice settings</T>
              </Button>
            }
          />
        )}
        <SettingsRow
          title={serverVoice ? gt`Fallback voice` : gt`Voice`}
          control={
            <Select
              value={settings.speechOutputVoice === "" ? NONE : settings.speechOutputVoice}
              disabled={voices.length === 0}
              onValueChange={(value) => {
                if (value)
                  void updateClientSettings({ speechOutputVoice: value === NONE ? "" : value });
              }}
            >
              <SelectTrigger size="sm" aria-label={gt`Speech voice`} className="max-w-72">
                <SelectValue>
                  {settings.speechOutputVoice === ""
                    ? gt`System default`
                    : settings.speechOutputVoice}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                <SelectItem value={NONE}>{gt`System default`}</SelectItem>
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
          title={gt`Speaking rate`}
          control={
            <div className="flex items-center gap-2">
              <Select
                value={String(settings.speechOutputRate)}
                disabled={!speechAvailable}
                onValueChange={(value) => {
                  if (value) void updateClientSettings({ speechOutputRate: Number(value) });
                }}
              >
                <SelectTrigger size="sm" aria-label={gt`Speaking rate`}>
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
                  speak(gt`The agent finished the auth refactor and is waiting for you.`)
                }
              >
                <Volume2Icon className="size-3.5" />
                <T>Test voice</T>
              </Button>
            </div>
          }
        />
      </SettingsSection>
    </SettingsPageContainer>
  );
}
