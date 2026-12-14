import { type RefObject, useEffect, useEffectEvent, useRef } from "react";

import { observeResize } from "~/lib/observeResize";
import {
  createDial,
  type DialFrame,
  dialFlourishing,
  dialGeometry,
  type DialInk,
  type DialPalette,
  paintDial,
  stepDial,
} from "./idleDialField";
import { hourAngle, idleArc, type IdleFleet, type IdleMood } from "./idleFleet";

/**
 * Milliseconds between frames. The fastest is 24 a second, far under a display's refresh, and a
 * dial with nothing urgent on it draws less often still.
 */
const FRAME_MS: Readonly<Record<IdleMood, number>> = { calm: 100, busy: 50, stuck: 42 };
const FLOURISH_FRAME_MS = 42;
/** A still dial only has to follow the hand, which moves a hair in this long. */
const STILL_FRAME_MS = 5000;
const MAX_STEP_SECONDS = 0.1;
/** Soft shapes do not need a dense backing store, and its size is what a frame costs. */
const MAX_PIXEL_RATIO = 1.5;
const PALETTE_EVERY = 48;
const STICK_DEADZONE = 0.08;
const AXIS_MAX = 1.05;

const INK_VARS: Readonly<Record<DialInk, string>> = {
  ink: "--foreground",
  faint: "--muted-foreground",
  info: "--info",
  warn: "--warning",
  good: "--success",
  bad: "--destructive",
};

function readStick(view: Window): { readonly x: number; readonly y: number } {
  const pad = view.navigator.getGamepads().find((candidate) => candidate !== null);
  const axis = (value: number | undefined) =>
    value === undefined || Math.abs(value) > AXIS_MAX || Math.abs(value) < STICK_DEADZONE
      ? 0
      : value;
  return { x: axis(pad?.axes[0]), y: axis(pad?.axes[1]) };
}

/**
 * The idle screen's moving part, on one canvas: an hour dial whose rings are the fleet's threads.
 * It draws on a timer of its own at no more than 24 frames a second, stops while the tab is
 * hidden, and holds a plain dial for a reader who prefers reduced motion.
 */
export function IdleDial({
  fleet,
  pointer,
  controller,
}: {
  readonly fleet: IdleFleet;
  /** Where the pointer rests, in the window's coordinates. */
  readonly pointer: RefObject<{ readonly x: number; readonly y: number } | null>;
  /** Whether a controller is in use, whose stick may lean the dial. */
  readonly controller: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const readInputs = useEffectEvent(() => ({ fleet, controller, pointer: pointer.current }));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives a canvas: sizes it to its box, steps the dial on a timer and paints it
  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d") ?? null;
    if (canvas === null || context === null) return;
    const view = canvas.ownerDocument.defaultView ?? window;
    const still = view.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const probe = canvas.ownerDocument
      .createElement("canvas")
      .getContext("2d", { willReadFrequently: true });

    const readPalette = (): DialPalette => {
      // The browser resolves a theme variable to a color; one painted pixel gives its channels.
      const channels = (name: string) => {
        canvas.style.color = `var(${name})`;
        if (probe === null) return [128, 128, 128] as const;
        probe.clearRect(0, 0, 1, 1);
        probe.fillStyle = view.getComputedStyle(canvas).color;
        probe.fillRect(0, 0, 1, 1);
        const [red = 128, green = 128, blue = 128] = probe.getImageData(0, 0, 1, 1).data;
        return [red, green, blue] as const;
      };
      return {
        ink: channels(INK_VARS.ink),
        faint: channels(INK_VARS.faint),
        info: channels(INK_VARS.info),
        warn: channels(INK_VARS.warn),
        good: channels(INK_VARS.good),
        bad: channels(INK_VARS.bad),
      };
    };

    const dial = createDial();
    let geometry = dialGeometry(0, 0);
    let origin = { left: 0, top: 0 };
    let palette = readPalette();
    let frames = 0;
    let last = view.performance.now();
    let timer: number | undefined;

    const frame = (): number => {
      const inputs = readInputs();
      const now = new Date();
      const next: DialFrame = {
        rings: inputs.fleet.rings.map((ring) => ({
          key: ring.row.key,
          tone: ring.tone,
          ...idleArc(ring, now),
        })),
        working: inputs.fleet.workingKeys,
        mood: inputs.fleet.mood,
        hand: hourAngle(now),
        second:
          ((now.getSeconds() + now.getMilliseconds() / 1000) / 60) * Math.PI * 2 - Math.PI / 2,
        pointer:
          inputs.pointer === null
            ? null
            : { x: inputs.pointer.x - origin.left, y: inputs.pointer.y - origin.top },
        lean: inputs.controller && !still ? readStick(view) : { x: 0, y: 0 },
      };
      if (geometry.radius === 0) return STILL_FRAME_MS;
      if (!still) {
        const at = view.performance.now();
        stepDial(dial, next, geometry, Math.min(MAX_STEP_SECONDS, (at - last) / 1000), Math.random);
        last = at;
      }
      if (frames % PALETTE_EVERY === 0) palette = readPalette();
      frames += 1;
      const ratio = Math.min(view.devicePixelRatio || 1, MAX_PIXEL_RATIO);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      paintDial(context, dial, next, geometry, palette, still);
      if (still) return STILL_FRAME_MS;
      return dialFlourishing(dial) ? FLOURISH_FRAME_MS : FRAME_MS[next.mood];
    };

    const loop = () => {
      timer = view.setTimeout(loop, frame());
    };

    const run = () => {
      view.clearTimeout(timer);
      timer = undefined;
      if (canvas.ownerDocument.hidden) return;
      last = view.performance.now();
      loop();
    };

    const measure = () => {
      const ratio = Math.min(view.devicePixelRatio || 1, MAX_PIXEL_RATIO);
      const { width, height, left, top } = canvas.getBoundingClientRect();
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      geometry = dialGeometry(width, height);
      origin = { left, top };
      run();
    };

    const stopObserving = observeResize(canvas, measure);
    canvas.ownerDocument.addEventListener("visibilitychange", run);
    measure();
    return () => {
      stopObserving();
      canvas.ownerDocument.removeEventListener("visibilitychange", run);
      view.clearTimeout(timer);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden
      className="pointer-events-none absolute inset-0 size-full"
    />
  );
}
