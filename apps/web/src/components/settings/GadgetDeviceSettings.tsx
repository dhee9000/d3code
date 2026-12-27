import {
  GADGET_DEBOUNCE_MS_MAX,
  GADGET_DEBOUNCE_MS_MIN,
  GADGET_DEFAULT_SETTINGS,
  GADGET_GESTURES_BY_CONTROL_KIND,
  GADGET_HOLD_MS_MAX,
  GADGET_HOLD_MS_MIN,
  GADGET_MAX_BINDINGS,
  gadgetGestureAllows,
  GADGET_MULTI_MS_MAX,
  GADGET_MULTI_MS_MIN,
  type Gadget,
  type GadgetAction,
  type GadgetBinding,
  type GadgetCapabilities,
  type GadgetColors,
  type GadgetControl,
  type GadgetGesture,
  type GadgetSettings,
} from "@t3tools/contracts/gadget";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { T, msg, useGT, useMessages } from "gt-react";
import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
} from "react";

import { hexToHsv, hsvToHex, type HsvColor } from "../../lib/color";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { ColorHueSlider, ColorSaturationValuePlane } from "../ui/color-picker";
import { Input } from "../ui/input";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Toggle, ToggleGroup } from "../ui/toggle-group";

/** Long enough that dragging a slider sends a handful of updates, short enough to feel live. */
const SAVE_DELAY_MS = 250;

type ColorKey = keyof GadgetColors;
type LedShow = GadgetSettings["led"]["show"];
type LedPattern = GadgetSettings["led"]["pattern"];
type Rotation = GadgetSettings["rotation"];

const COLOR_ROWS = [
  { key: "approval", label: msg("Needs approval") },
  { key: "input", label: msg("Has a question") },
  { key: "working", label: msg("Working") },
  { key: "done", label: msg({ context: "a thread finished its work" })`Done` },
  { key: "failed", label: msg({ context: "a thread's run failed" })`Failed` },
  { key: "offline", label: msg({ context: "the gadget lost its connection" })`Offline` },
  { key: "unpaired", label: msg("Not paired") },
] as const satisfies ReadonlyArray<{ key: ColorKey; label: unknown }>;

const THEMES = [
  { id: "default", label: msg("Standard"), colors: GADGET_DEFAULT_SETTINGS.colors },
  {
    id: "distinct",
    label: msg("Easier to tell apart"),
    // Okabe and Ito's palette, which stays distinct with the common kinds of colour blindness.
    colors: {
      working: "56b4e9",
      approval: "e69f00",
      input: "cc79a7",
      done: "009e73",
      failed: "d55e00",
      offline: "6b7280",
      unpaired: "f0e442",
    },
  },
  {
    id: "night",
    label: msg("Warm, for night"),
    colors: {
      working: "b8763a",
      approval: "ff8a00",
      input: "d9a066",
      done: "8a9a5b",
      failed: "c0392b",
      offline: "4a3f35",
      unpaired: "e8d5b0",
    },
  },
] as const satisfies ReadonlyArray<{ id: string; label: string; colors: GadgetColors }>;

const SHOW_OPTIONS = [
  { value: "attention", label: msg("Only when something needs you") },
  { value: "all", label: msg("Also while threads work") },
  { value: "off", label: msg({ context: "the gadget's light never turns on" })`Off` },
] as const satisfies ReadonlyArray<{ value: LedShow; label: unknown }>;

const PATTERN_OPTIONS = [
  { value: "breathe", label: msg({ context: "a light slowly brightens and dims" })`Breathe` },
  { value: "blink", label: msg({ context: "a light turns on and off" })`Blink` },
  { value: "solid", label: msg({ context: "a light stays on steadily" })`Solid` },
] as const satisfies ReadonlyArray<{ value: LedPattern; label: unknown }>;

const ACTION_OPTIONS = [
  { value: "up", label: msg("Move up") },
  { value: "down", label: msg("Move down") },
  { value: "left", label: msg({ context: "direction a button moves the selection" })`Left` },
  { value: "right", label: msg({ context: "direction a button moves the selection" })`Right` },
  { value: "ok", label: msg("Open or select") },
  { value: "back", label: msg("Go back") },
  { value: "approve", label: msg({ context: "action: approve an agent's request" })`Approve` },
  { value: "decline", label: msg({ context: "action: decline an agent's request" })`Decline` },
  { value: "stop", label: msg("Stop the thread") },
  { value: "talk", label: msg({ context: "action: speak into the gadget's microphone" })`Talk` },
  { value: "sleep", label: msg("Turn the screen off") },
] as const satisfies ReadonlyArray<{ value: Exclude<GadgetAction, "none">; label: unknown }>;

const GESTURE_LABELS = {
  tap: msg({ context: "one press of a button" })`Press`,
  double: msg("Double press"),
  triple: msg("Triple press"),
  hold: msg({ context: "keeping a button pressed down" })`Hold`,
  cw: msg("Turn clockwise"),
  ccw: msg("Turn counterclockwise"),
} as const satisfies Record<GadgetGesture, unknown>;

const sameColors = (left: GadgetColors, right: GadgetColors) =>
  COLOR_ROWS.every((row) => left[row.key] === right[row.key]);

function sliderStyle(value: number, min: number, max: number): CSSProperties {
  const ratio = max === min ? 0 : (value - min) / (max - min);
  return {
    "--settings-slider-progress": `${ratio * 100}%`,
    "--settings-slider-fill-offset": `${0.5 - ratio}rem`,
  } as CSSProperties;
}

function Row({
  title,
  description,
  children,
}: {
  readonly title: ReactNode;
  readonly description?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
      <div className="min-w-0">
        <p className="text-xs font-medium text-foreground">{title}</p>
        {description ? (
          <p className="text-xs leading-snug text-muted-foreground">{description}</p>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </div>
  );
}

function SliderControl({
  label,
  value,
  min,
  max,
  step,
  unit,
  disabled,
  onChange,
}: {
  readonly label: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly unit: "%" | "ms";
  readonly disabled: boolean;
  readonly onChange: (value: number) => void;
}) {
  const id = useId();
  return (
    <div className="flex w-full items-center gap-3 sm:w-52">
      <output
        className="min-w-14 rounded-md bg-muted px-2 py-1 text-center font-mono text-xs font-medium tabular-nums text-foreground"
        htmlFor={id}
      >
        {unit === "%" ? `${value}%` : `${value} ms`}
      </output>
      <input
        aria-label={label}
        className="settings-slider min-w-0 flex-1"
        disabled={disabled}
        id={id}
        max={max}
        min={min}
        onChange={(event) => {
          const next = Number(event.currentTarget.value);
          if (Number.isInteger(next) && next >= min && next <= max) onChange(next);
        }}
        step={step}
        style={sliderStyle(value, min, max)}
        type="range"
        value={value}
      />
    </div>
  );
}

function ColorSwatchPicker({
  label,
  value,
  disabled,
  onPreview,
  onChange,
}: {
  readonly label: string;
  readonly value: string;
  readonly disabled: boolean;
  readonly onPreview: () => void;
  readonly onChange: (value: string) => void;
}) {
  const gt = useGT();
  const [hsv, setHsv] = useState<HsvColor>(() => hexToHsv(`#${value}`));
  const [hexDraft, setHexDraft] = useState<string | null>(null);
  // The picker's hue survives a trip through grey, which a hex value alone cannot hold.
  const [seenValue, setSeenValue] = useState(value);
  if (seenValue !== value) {
    setSeenValue(value);
    if (hsvToHex(hsv.h, hsv.s, hsv.v).slice(1) !== value) setHsv(hexToHsv(`#${value}`));
  }

  const changeHsv = (next: HsvColor) => {
    setHsv(next);
    setHexDraft(null);
    onChange(hsvToHex(next.h, next.s, next.v).slice(1));
  };

  return (
    <Popover
      onOpenChange={(open) => {
        if (open) onPreview();
        else setHexDraft(null);
      }}
    >
      <PopoverTrigger
        render={
          <Button
            size="xs"
            variant="outline"
            disabled={disabled}
            aria-label={gt`${{ label }} colour: #${{ value }}`}
          />
        }
      >
        <span
          aria-hidden
          className="size-3 rounded-full border border-border"
          style={{ backgroundColor: `#${value}` }}
        />
        <span className="font-mono text-xs">#{value}</span>
      </PopoverTrigger>
      <PopoverPopup align="end" className="w-56">
        <div className="grid gap-3">
          <ColorSaturationValuePlane label={label} value={hsv} onChange={changeHsv} />
          <ColorHueSlider
            label={gt`${{ label }} hue`}
            value={hsv.h}
            onChange={(h) => changeHsv({ ...hsv, h })}
          />
          <Input
            nativeInput
            size="compact"
            aria-label={gt`${{ label }} colour as hex`}
            value={hexDraft ?? `#${value}`}
            onChange={(event) => {
              const draft = event.currentTarget.value;
              setHexDraft(draft);
              const match = /^#?([0-9a-fA-F]{6})$/.exec(draft.trim());
              if (match?.[1] !== undefined) onChange(match[1].toLowerCase());
            }}
            spellCheck={false}
          />
        </div>
      </PopoverPopup>
    </Popover>
  );
}

/**
 * The gadget drawn small: its screen in the chosen orientation with one status row, and its light
 * around it. It moves only while pointed at or focused, and never for reduced motion.
 */
function GadgetPreview({
  caps,
  settings,
  colorKey,
}: {
  readonly caps: GadgetCapabilities;
  readonly settings: GadgetSettings;
  readonly colorKey: ColorKey;
}) {
  const gt = useGT();
  const display = caps.display;
  const color = `#${settings.colors[colorKey]}`;
  const lit = caps.led && settings.led.show !== "off" && settings.led.brightness > 0;
  const turned = settings.rotation % 2 === 1;
  const round = display?.round === true;
  const longSide = 96;
  const native = display === null ? null : { w: display.w, h: display.h };
  const shape =
    native === null
      ? { w: 28, h: 28 }
      : (() => {
          const w = turned ? native.h : native.w;
          const h = turned ? native.w : native.h;
          const scale = longSide / Math.max(w, h);
          return { w: Math.round(w * scale), h: Math.round(h * scale) };
        })();
  const rows: ReadonlyArray<ColorKey> = [
    colorKey,
    ...(["approval", "working", "done"] as const).filter((key) => key !== colorKey).slice(0, 2),
  ];

  return (
    <div
      role="img"
      aria-label={gt`Preview of the gadget with these settings`}
      tabIndex={0}
      className="group flex size-32 shrink-0 items-center justify-center rounded-lg bg-muted/40 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <div className="relative" style={{ width: shape.w, height: shape.h }}>
        {lit ? (
          <div
            aria-hidden
            className="absolute -inset-1.5"
            style={{ opacity: 0.25 + (settings.led.brightness / 100) * 0.75 }}
          >
            <div
              className={cn(
                "size-full",
                round || display === null ? "rounded-full" : "rounded-lg",
                settings.led.pattern === "breathe" &&
                  "motion-safe:group-hover:animate-status-pulse motion-safe:group-focus-visible:animate-status-pulse",
                settings.led.pattern === "blink" &&
                  "motion-safe:group-hover:animate-gadget-blink motion-safe:group-focus-visible:animate-gadget-blink",
              )}
              style={{ backgroundColor: color, boxShadow: `0 0 14px 2px ${color}` }}
            />
          </div>
        ) : null}
        <div
          aria-hidden
          className={cn(
            "relative flex size-full flex-col justify-center gap-1 overflow-hidden bg-black p-1.5",
            round || display === null ? "rounded-full" : "rounded-md",
            round && "px-4",
          )}
        >
          {display === null
            ? null
            : rows.map((key, index) => (
                <div
                  key={key}
                  className={cn(
                    "flex items-center gap-1 rounded-sm px-0.5 py-0.5",
                    index === 0 && "bg-white/15",
                  )}
                  style={{ opacity: 0.3 + (settings.screen / 100) * 0.7 }}
                >
                  <span
                    className="h-2.5 w-0.5 shrink-0 rounded-full"
                    style={{ backgroundColor: `#${settings.colors[key]}` }}
                  />
                  <span className="h-1 min-w-0 flex-1 rounded-full bg-white/70" />
                </div>
              ))}
        </div>
      </div>
    </div>
  );
}

function BindingPicker({
  label,
  gesture,
  actions,
  disabled,
  atLimit,
  onChange,
}: {
  readonly label: string;
  readonly gesture: GadgetGesture;
  readonly actions: ReadonlyArray<GadgetAction>;
  readonly disabled: boolean;
  readonly atLimit: boolean;
  readonly onChange: (actions: ReadonlyArray<GadgetAction>) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const chosen = ACTION_OPTIONS.filter((option) => actions.includes(option.value));
  const summary =
    chosen.length === 0
      ? gt({ context: "a button gesture does nothing" })`Nothing`
      : chosen.map((option) => m(option.label)).join(", ");

  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            size="xs"
            variant="outline"
            disabled={disabled}
            className="max-w-56"
            aria-label={gt`${{ label }}: ${{ summary }}`}
          />
        }
      >
        <span className="min-w-0 truncate">{summary}</span>
        <ChevronDownIcon aria-hidden />
      </PopoverTrigger>
      <PopoverPopup align="end" className="w-64">
        <p className="mb-2 text-xs text-muted-foreground">
          <T>
            A gesture can do more than one thing. The gadget does whichever fits the screen it is
            on.
          </T>
        </p>
        <div className="space-y-0.5">
          {ACTION_OPTIONS.filter((option) => gadgetGestureAllows(gesture, option.value)).map(
            (option) => {
              const checked = actions.includes(option.value);
              return (
                <label
                  key={option.value}
                  className="flex cursor-pointer items-center gap-2.5 rounded-md px-1.5 py-1.5 text-sm hover:bg-muted/40"
                >
                  <Checkbox
                    checked={checked}
                    disabled={disabled || (!checked && atLimit)}
                    onCheckedChange={(next) =>
                      onChange(
                        next === true
                          ? [...actions.filter((action) => action !== "none"), option.value]
                          : actions.filter((action) => action !== option.value),
                      )
                    }
                  />
                  <span className="min-w-0 truncate">{m(option.label)}</span>
                </label>
              );
            },
          )}
        </div>
      </PopoverPopup>
    </Popover>
  );
}

function orientationOptions(
  display: NonNullable<GadgetCapabilities["display"]>,
  gt: ReturnType<typeof useGT>,
): ReadonlyArray<{ readonly value: Rotation; readonly label: string }> {
  const vertical = gt({ context: "screen orientation, taller than wide" })`Vertical`;
  const horizontal = gt({ context: "screen orientation, wider than tall" })`Horizontal`;
  const verticalFlipped = gt`Vertical, upside down`;
  const horizontalFlipped = gt`Horizontal, upside down`;
  return display.h >= display.w
    ? [
        { value: 0, label: vertical },
        { value: 1, label: horizontal },
        { value: 2, label: verticalFlipped },
        { value: 3, label: horizontalFlipped },
      ]
    : [
        { value: 0, label: horizontal },
        { value: 1, label: vertical },
        { value: 2, label: horizontalFlipped },
        { value: 3, label: verticalFlipped },
      ];
}

function GroupHeading({ children }: { readonly children: ReactNode }) {
  return <h4 className="text-sm font-medium text-foreground">{children}</h4>;
}

export function GadgetDeviceSettings({
  gadget,
  disabled,
  onSave,
}: {
  readonly gadget: Gadget;
  readonly disabled: boolean;
  /** Resolves once the server has answered, saved or refused. */
  readonly onSave: (settings: GadgetSettings) => Promise<void>;
}) {
  const gt = useGT();
  const m = useMessages();
  const [open, setOpen] = useState(false);
  // What the owner has chosen but the list has not caught up with yet.
  const [draft, setDraft] = useState<GadgetSettings | null>(null);
  const [previewKey, setPreviewKey] = useState<ColorKey>("approval");
  const pending = useRef<{ timer: number; settings: GadgetSettings } | null>(null);
  const latestSave = useRef(0);
  const settings = draft ?? gadget.settings;
  const caps = gadget.caps;

  const send = async (next: GadgetSettings) => {
    const mine = ++latestSave.current;
    await onSave(next);
    // A later change is already on its way; its answer decides what is shown.
    if (mine !== latestSave.current || pending.current !== null) return;
    // Saved or refused, the row now holds what the server has.
    setDraft(null);
  };

  const change = (next: GadgetSettings) => {
    setDraft(next);
    if (pending.current !== null) window.clearTimeout(pending.current.timer);
    const timer = window.setTimeout(() => {
      pending.current = null;
      void send(next);
    }, SAVE_DELAY_MS);
    pending.current = { timer, settings: next };
  };

  const flush = useEffectEvent(() => {
    const waiting = pending.current;
    if (waiting === null) return;
    window.clearTimeout(waiting.timer);
    pending.current = null;
    void onSave(waiting.settings);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a change still waiting on its timer is sent when the row goes away, so closing Settings never drops it
  useEffect(() => () => flush(), []);

  const controls: ReadonlyArray<GadgetControl> = caps?.controls ?? [];
  const boardBinds: ReadonlyArray<GadgetBinding> = caps?.binds ?? [];
  const customBinds = settings.binds.length > 0;
  const binds = customBinds ? settings.binds : boardBinds;
  const actionsFor = (control: GadgetControl, gesture: GadgetGesture) =>
    binds
      .filter((bind) => bind.c === control.id && bind.g === gesture && bind.a !== "none")
      .map((bind) => bind.a);
  const setActions = (
    control: GadgetControl,
    gesture: GadgetGesture,
    actions: ReadonlyArray<GadgetAction>,
  ) => {
    const others = binds.filter((bind) => !(bind.c === control.id && bind.g === gesture));
    const mine = actions.map((a) => ({ c: control.id, g: gesture, a }));
    const next = [...others, ...mine];
    change({
      ...settings,
      // An empty list means "the board's own", so an owner who unbinds everything keeps one
      // entry that says so.
      binds: next.length > 0 ? next : [{ c: control.id, g: gesture, a: "none" }],
    });
  };
  const bound = new Set(binds.map((bind) => bind.a));
  const cannotOpen = controls.length > 0 && !bound.has("ok");
  const cannotMove = controls.length > 0 && !bound.has("up") && !bound.has("down");

  const display = caps?.display ?? null;
  const canRotate = display !== null && display.round !== true && caps?.rotate === true;
  const theme = THEMES.find((candidate) => sameColors(candidate.colors, settings.colors));
  const customTheme = gt({ context: "a colour theme the owner edited by hand" })`Custom`;

  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger className="flex min-h-7 items-center gap-1.5 rounded-md text-xs font-medium text-foreground outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
        <ChevronRightIcon
          aria-hidden
          className={cn(
            "size-3.5 shrink-0 text-muted-foreground transition-transform duration-150 motion-reduce:transition-none",
            open && "rotate-90",
          )}
        />
        <T>Screen, light and buttons</T>
      </CollapsibleTrigger>
      <CollapsiblePanel>
        {caps === null ? (
          <p className="pt-2 text-xs text-muted-foreground">
            <T>These settings appear after the gadget has connected once.</T>
          </p>
        ) : (
          <div className="space-y-5 pt-3">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
              <GadgetPreview caps={caps} settings={settings} colorKey={previewKey} />
              <div className="min-w-0 flex-1 space-y-3">
                {display !== null ? (
                  <>
                    <GroupHeading>
                      <T>Screen</T>
                    </GroupHeading>
                    {canRotate ? (
                      <Row
                        title={gt`Orientation`}
                        description={gt`Which way up you hold or stand the gadget.`}
                      >
                        <Select
                          value={String(settings.rotation)}
                          onValueChange={(next) => {
                            const rotation = Number(next);
                            if (
                              rotation === 0 ||
                              rotation === 1 ||
                              rotation === 2 ||
                              rotation === 3
                            )
                              change({ ...settings, rotation });
                          }}
                        >
                          <SelectTrigger
                            size="sm"
                            className="w-auto"
                            aria-label={gt`Orientation`}
                            disabled={disabled}
                          >
                            <SelectValue>
                              {(value: string) =>
                                orientationOptions(display, gt).find(
                                  (option) => String(option.value) === value,
                                )?.label ?? null
                              }
                            </SelectValue>
                          </SelectTrigger>
                          <SelectPopup alignItemWithTrigger={false}>
                            {orientationOptions(display, gt).map((option) => (
                              <SelectItem key={option.value} value={String(option.value)}>
                                {option.label}
                              </SelectItem>
                            ))}
                          </SelectPopup>
                        </Select>
                      </Row>
                    ) : null}
                    <Row title={gt`Screen brightness`}>
                      <SliderControl
                        label={gt`Screen brightness`}
                        value={settings.screen}
                        min={5}
                        max={100}
                        step={5}
                        unit="%"
                        disabled={disabled}
                        onChange={(screen) => change({ ...settings, screen })}
                      />
                    </Row>
                  </>
                ) : null}
              </div>
            </div>

            <div className="space-y-3">
              <GroupHeading>{caps.led ? <T>Light and colours</T> : <T>Colours</T>}</GroupHeading>
              {caps.led ? (
                <>
                  <Row title={gt`Light brightness`}>
                    <SliderControl
                      label={gt`Light brightness`}
                      value={settings.led.brightness}
                      min={0}
                      max={100}
                      step={5}
                      unit="%"
                      disabled={disabled}
                      onChange={(brightness) =>
                        change({ ...settings, led: { ...settings.led, brightness } })
                      }
                    />
                  </Row>
                  <Row title={gt`When the light is on`}>
                    <Select
                      value={settings.led.show}
                      onValueChange={(next) => {
                        const option = SHOW_OPTIONS.find((candidate) => candidate.value === next);
                        if (option !== undefined)
                          change({ ...settings, led: { ...settings.led, show: option.value } });
                      }}
                    >
                      <SelectTrigger
                        size="sm"
                        className="w-auto"
                        aria-label={gt`When the light is on`}
                        disabled={disabled}
                      >
                        <SelectValue>
                          {(value: LedShow) => {
                            const option = SHOW_OPTIONS.find(
                              (candidate) => candidate.value === value,
                            );
                            return option === undefined ? null : m(option.label);
                          }}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectPopup alignItemWithTrigger={false}>
                        {SHOW_OPTIONS.map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            {m(option.label)}
                          </SelectItem>
                        ))}
                      </SelectPopup>
                    </Select>
                  </Row>
                  <Row
                    title={gt`How it gets your attention`}
                    description={gt`Point at the preview to see it move.`}
                  >
                    <ToggleGroup
                      aria-label={gt`How it gets your attention`}
                      value={[settings.led.pattern]}
                      disabled={disabled}
                      onValueChange={(next) => {
                        const option = PATTERN_OPTIONS.find(
                          (candidate) => candidate.value === next[0],
                        );
                        if (option !== undefined)
                          change({ ...settings, led: { ...settings.led, pattern: option.value } });
                      }}
                    >
                      {PATTERN_OPTIONS.map((option) => (
                        <Toggle key={option.value} value={option.value}>
                          {m(option.label)}
                        </Toggle>
                      ))}
                    </ToggleGroup>
                  </Row>
                </>
              ) : null}
              <Row
                title={gt`Colour theme`}
                description={
                  caps.led && display !== null
                    ? gt`The light and the screen both use these colours.`
                    : undefined
                }
              >
                {theme === undefined || theme.id !== "default" ? (
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={disabled}
                    onClick={() => change({ ...settings, colors: GADGET_DEFAULT_SETTINGS.colors })}
                  >
                    <T>Reset colours</T>
                  </Button>
                ) : null}
                <Select
                  value={theme?.id ?? "custom"}
                  onValueChange={(next) => {
                    const chosen = THEMES.find((candidate) => candidate.id === next);
                    if (chosen !== undefined) change({ ...settings, colors: chosen.colors });
                  }}
                >
                  <SelectTrigger
                    size="sm"
                    className="w-auto"
                    aria-label={gt`Colour theme`}
                    disabled={disabled}
                  >
                    <SelectValue>
                      {(value: string) => {
                        const chosen = THEMES.find((candidate) => candidate.id === value);
                        return chosen === undefined ? customTheme : m(chosen.label);
                      }}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup alignItemWithTrigger={false}>
                    {THEMES.map((candidate) => (
                      <SelectItem key={candidate.id} value={candidate.id}>
                        {m(candidate.label)}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </Row>
              <div className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
                {COLOR_ROWS.map((row) => (
                  <div key={row.key} className="flex items-center justify-between gap-3">
                    <span className="min-w-0 truncate text-xs text-foreground">{m(row.label)}</span>
                    <ColorSwatchPicker
                      label={m(row.label)}
                      value={settings.colors[row.key]}
                      disabled={disabled}
                      onPreview={() => setPreviewKey(row.key)}
                      onChange={(color) => {
                        setPreviewKey(row.key);
                        change({ ...settings, colors: { ...settings.colors, [row.key]: color } });
                      }}
                    />
                  </div>
                ))}
              </div>
            </div>

            {controls.length > 0 ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <GroupHeading>
                    <T>Buttons</T>
                  </GroupHeading>
                  {customBinds ? (
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={disabled}
                      onClick={() => change({ ...settings, binds: [] })}
                    >
                      <T>Reset to board defaults</T>
                    </Button>
                  ) : null}
                </div>
                <p className="text-xs leading-snug text-muted-foreground">
                  <T>
                    Whatever you bind to Approve, approving still needs the request open on the
                    gadget's screen and a hold.
                  </T>
                </p>
                {controls.map((control) => (
                  <div key={control.id} className="space-y-2">
                    <p className="text-xs font-medium text-foreground" dir="auto">
                      {control.label}
                    </p>
                    {GADGET_GESTURES_BY_CONTROL_KIND[control.kind].map((gesture) => (
                      <div key={gesture} className="flex items-center justify-between gap-3 ps-3">
                        <span className="text-xs text-muted-foreground">
                          {m(GESTURE_LABELS[gesture])}
                        </span>
                        <BindingPicker
                          label={`${control.label}, ${m(GESTURE_LABELS[gesture])}`}
                          gesture={gesture}
                          actions={actionsFor(control, gesture)}
                          disabled={disabled}
                          atLimit={binds.length >= GADGET_MAX_BINDINGS}
                          onChange={(actions) => setActions(control, gesture, actions)}
                        />
                      </div>
                    ))}
                  </div>
                ))}
                {cannotOpen || cannotMove ? (
                  <p role="status" className="text-xs leading-snug text-warning-foreground">
                    {cannotOpen && cannotMove
                      ? gt`No button moves through the thread list or opens a thread. Without a touch screen, the gadget can only be watched.`
                      : cannotOpen
                        ? gt`No button opens a thread. Without a touch screen, requests cannot be answered from the gadget.`
                        : gt`No button moves through the thread list. Without a touch screen, only the first thread can be opened.`}
                  </p>
                ) : null}
                <Row
                  title={gt`Double and triple press speed`}
                  description={gt`The longest pause between presses that still counts as one gesture. Longer is easier to hit and makes a single press answer later.`}
                >
                  <SliderControl
                    label={gt`Double and triple press speed`}
                    value={settings.press.multiMs}
                    min={GADGET_MULTI_MS_MIN}
                    max={GADGET_MULTI_MS_MAX}
                    step={10}
                    unit="ms"
                    disabled={disabled}
                    onChange={(multiMs) =>
                      change({ ...settings, press: { ...settings.press, multiMs } })
                    }
                  />
                </Row>
                <Row
                  title={gt`Hold time`}
                  description={gt`How long a button stays down before it counts as a hold.`}
                >
                  <SliderControl
                    label={gt`Hold time`}
                    value={settings.press.holdMs}
                    min={GADGET_HOLD_MS_MIN}
                    max={GADGET_HOLD_MS_MAX}
                    step={50}
                    unit="ms"
                    disabled={disabled}
                    onChange={(holdMs) =>
                      change({ ...settings, press: { ...settings.press, holdMs } })
                    }
                  />
                </Row>
                <Row
                  title={gt`Bounce filter`}
                  description={gt`Raise this if one press sometimes counts as two. Lower it if quick presses get missed.`}
                >
                  <SliderControl
                    label={gt`Bounce filter`}
                    value={settings.press.debounceMs}
                    min={GADGET_DEBOUNCE_MS_MIN}
                    max={GADGET_DEBOUNCE_MS_MAX}
                    step={5}
                    unit="ms"
                    disabled={disabled}
                    onChange={(debounceMs) =>
                      change({ ...settings, press: { ...settings.press, debounceMs } })
                    }
                  />
                </Row>
              </div>
            ) : null}
          </div>
        )}
      </CollapsiblePanel>
    </Collapsible>
  );
}
