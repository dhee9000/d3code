import type { CompanionDisplayMood } from "@t3tools/contracts/companionDisplay";
import type { CompanionScene } from "@t3tools/contracts/settings";
import { useEffect, useEffectEvent, useRef } from "react";

import {
  EMPTY_SCENE,
  SCENE_ACCENT_VAR,
  type SceneInk,
  type SceneState,
  stepScene,
} from "../../companion/scenes";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";

/** Slow on purpose: a field that redrew every display frame would hold the GPU awake all day. */
const TICK_MS = 125;
const CELL_WIDTH = 15;
const CELL_HEIGHT = 26;
const FONT_PX = 16;
const MAX_PIXEL_RATIO = 2;
/** Ticks between re-reading the theme's colors, so a theme change reaches the field. */
const PALETTE_EVERY = 16;
/** Ticks run before the single frame shown to someone who asked for no motion. */
const STILL_FRAME_TICKS = 48;

/** The accent the marks in front of a scene's field pick up, as `--scene-accent`. */
export const SCENE_SURFACE: Readonly<Record<CompanionScene, string>> = {
  blueprint: "[--scene-accent:var(--info)]",
  rainfall: "[--scene-accent:var(--success)]",
  tidepool: "[--scene-accent:var(--info)]",
  campfire: "[--scene-accent:var(--warning)]",
  still: "[--scene-accent:var(--foreground)]",
};

type Palette = Readonly<Record<SceneInk, string>>;

function readPalette(canvas: HTMLCanvasElement, scene: CompanionScene): Palette {
  const view = canvas.ownerDocument.defaultView ?? window;
  // The browser resolves the variable to a color the canvas can paint with.
  const resolve = (name: string) => {
    canvas.style.color = `var(${name})`;
    return view.getComputedStyle(canvas).color;
  };
  return {
    ink: resolve("--foreground"),
    accent: resolve(SCENE_ACCENT_VAR[scene]),
    warn: resolve("--warning"),
    good: resolve("--success"),
    faint: resolve("--muted-foreground"),
  };
}

/**
 * The scene behind a companion surface: glyphs on a character grid, drawn a few times a second
 * in the app theme's colors. It rests while the tab is hidden and holds one frame for a reader
 * who prefers reduced motion.
 */
export function GlyphField({
  scene,
  activity,
  mood,
  celebrations = 0,
  className,
}: {
  readonly scene: CompanionScene;
  readonly activity: number;
  readonly mood: CompanionDisplayMood;
  /** How many threads have finished and not been looked at; each rise fires one burst. */
  readonly celebrations?: number;
  readonly className?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const readInputs = useEffectEvent(() => ({ activity, mood, celebrations }));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives a canvas: sizes it to its box, steps the scene on a timer and paints it
  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d") ?? null;
    if (canvas === null || context === null || scene === "still") return;
    const view = canvas.ownerDocument.defaultView ?? window;
    const still = view.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const fontFamily = view.getComputedStyle(canvas).fontFamily;

    let state: SceneState = EMPTY_SCENE;
    let dims = { cols: 0, rows: 0 };
    let palette = readPalette(canvas, scene);
    let celebrated = readInputs().celebrations;
    let timer: number | undefined;

    const paint = () => {
      const ratio = Math.min(view.devicePixelRatio || 1, MAX_PIXEL_RATIO);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.font = `${FONT_PX}px ${fontFamily}`;
      context.textBaseline = "top";
      for (const glyph of state.glyphs) {
        context.fillStyle = palette[glyph.ink];
        for (let trail = 0; trail <= (glyph.tail ?? 0); trail++) {
          context.globalAlpha = glyph.alpha * (1 - trail / ((glyph.tail ?? 0) + 1));
          context.fillText(glyph.char, glyph.col * CELL_WIDTH, (glyph.row - trail) * CELL_HEIGHT);
        }
      }
      context.globalAlpha = 1;
    };

    const advance = () => {
      const inputs = readInputs();
      const burst = inputs.celebrations > celebrated;
      celebrated = inputs.celebrations;
      state = stepScene(
        scene,
        state,
        dims,
        { activity: inputs.activity, mood: inputs.mood, burst },
        Math.random,
      );
    };

    const tick = () => {
      if (state.tick % PALETTE_EVERY === 0) palette = readPalette(canvas, scene);
      advance();
      paint();
    };

    const measure = () => {
      const ratio = Math.min(view.devicePixelRatio || 1, MAX_PIXEL_RATIO);
      const { width, height } = canvas.getBoundingClientRect();
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      dims = { cols: Math.ceil(width / CELL_WIDTH), rows: Math.ceil(height / CELL_HEIGHT) };
      if (still) {
        state = EMPTY_SCENE;
        for (let warm = 0; warm < STILL_FRAME_TICKS; warm++) advance();
      }
      paint();
    };

    const run = () => {
      view.clearInterval(timer);
      timer = undefined;
      if (still || canvas.ownerDocument.hidden) return;
      timer = view.setInterval(tick, TICK_MS);
    };

    const stopObserving = observeResize(canvas, measure);
    canvas.ownerDocument.addEventListener("visibilitychange", run);
    measure();
    run();
    return () => {
      stopObserving();
      canvas.ownerDocument.removeEventListener("visibilitychange", run);
      view.clearInterval(timer);
    };
  }, [scene]);

  if (scene === "still") return null;
  return (
    <canvas
      ref={canvasRef}
      aria-hidden
      className={cn("pointer-events-none absolute inset-0 size-full font-mono", className)}
    />
  );
}
