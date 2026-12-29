import type { CompanionDisplayMood } from "@t3tools/contracts/companionDisplay";
import type { CompanionScene } from "@t3tools/contracts/settings";

/** Which of the app's theme colors a glyph is drawn in. */
export type SceneInk = "ink" | "accent" | "warn" | "good" | "faint";

export interface SceneGlyph {
  /** Position in cells; fractions are drawn between cells. */
  readonly col: number;
  readonly row: number;
  readonly char: string;
  readonly ink: SceneInk;
  /** 0 to 1, before the field's own dimming. */
  readonly alpha: number;
  /** Cells drawn behind the glyph along its path, each fainter. */
  readonly tail?: number;
}

interface SceneParticle {
  readonly kind: "drop" | "ember" | "bubble" | "mark" | "spark";
  readonly col: number;
  readonly row: number;
  readonly dCol: number;
  readonly dRow: number;
  readonly age: number;
  readonly life: number;
  readonly ink: SceneInk;
  readonly char: string;
}

export interface SceneState {
  readonly tick: number;
  readonly particles: ReadonlyArray<SceneParticle>;
  /** What the drawer paints this tick. */
  readonly glyphs: ReadonlyArray<SceneGlyph>;
}

export interface SceneDims {
  readonly cols: number;
  readonly rows: number;
}

export interface SceneInputs {
  /** 0 to 1: how much of the fleet is working. */
  readonly activity: number;
  readonly mood: CompanionDisplayMood;
  /** True for the one tick something finished. */
  readonly burst: boolean;
}

/** Keeps a tick to a few hundred `fillText` calls on the largest window. */
const SCENE_MAX_GLYPHS = 320;
const MAX_PARTICLES = 220;

export const EMPTY_SCENE: SceneState = { tick: 0, particles: [], glyphs: [] };

/** The app theme color each scene leans on, for its field and for the marks in front of it. */
export const SCENE_ACCENT_VAR: Readonly<Record<CompanionScene, string>> = {
  blueprint: "--info",
  rainfall: "--success",
  tidepool: "--info",
  campfire: "--warning",
  still: "--foreground",
};

/** A few glyphs that stand for a scene where it is offered as a choice. */
export const SCENE_SWATCH: Readonly<Record<CompanionScene, string>> = {
  blueprint: "+ ┼ ⌖ +",
  rainfall: "╎ │ ┆ ╎",
  tidepool: "~ ≈ ∽ ~",
  campfire: ". · * °",
  still: "",
};

const pick = (chars: string, rng: () => number): string =>
  chars[Math.min(chars.length - 1, Math.floor(rng() * chars.length))] ?? "";

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

/** How many more particles to add this tick: the whole part, plus one with the fraction's odds. */
function spawnCount(rate: number, rng: () => number): number {
  const whole = Math.floor(rate);
  return whole + (rng() < rate - whole ? 1 : 0);
}

function age(particles: ReadonlyArray<SceneParticle>, dims: SceneDims): Array<SceneParticle> {
  const next: Array<SceneParticle> = [];
  for (const particle of particles) {
    const moved = {
      ...particle,
      col: particle.col + particle.dCol,
      row: particle.row + particle.dRow,
      age: particle.age + 1,
    };
    if (moved.age >= moved.life) continue;
    if (moved.row < -1 || moved.row > dims.rows + 1) continue;
    if (moved.col < -1 || moved.col > dims.cols + 1) continue;
    next.push(moved);
  }
  return next;
}

function sparks(dims: SceneDims, rng: () => number): Array<SceneParticle> {
  const burst: Array<SceneParticle> = [];
  for (let index = 0; index < 36; index++) {
    const angle = rng() * Math.PI * 2;
    const speed = 0.6 + rng() * 1.6;
    burst.push({
      kind: "spark",
      col: dims.cols / 2,
      row: dims.rows / 2,
      // Cells are about twice as tall as wide, so the ring is stretched to look round.
      dCol: Math.cos(angle) * speed * 2,
      dRow: Math.sin(angle) * speed,
      age: 0,
      life: 8 + Math.floor(rng() * 8),
      ink: "good",
      char: pick("✦+*·", rng),
    });
  }
  return burst;
}

const EMBER_CHARS = "*°·.";
const EMBER_INKS: ReadonlyArray<SceneInk> = ["warn", "warn", "accent", "faint"];

function particleGlyph(particle: SceneParticle): SceneGlyph {
  const spent = particle.age / particle.life;
  if (particle.kind === "ember") {
    const stage = Math.min(3, Math.floor(spent * 4));
    return {
      col: particle.col,
      row: particle.row,
      char: EMBER_CHARS[stage] ?? ".",
      ink: EMBER_INKS[stage] ?? "faint",
      alpha: 0.9 - spent * 0.6,
    };
  }
  if (particle.kind === "drop") {
    return {
      col: particle.col,
      row: particle.row,
      char: particle.char,
      ink: particle.ink,
      alpha: 0.7,
      tail: 3,
    };
  }
  return {
    col: particle.col,
    row: particle.row,
    char: particle.char,
    ink: particle.ink,
    alpha: (particle.kind === "spark" ? 1 : 0.75) * (1 - spent),
  };
}

/** A stride that keeps a `cols` by `rows` lattice under `budget` points. */
function latticeStride(dims: SceneDims, colStep: number, rowStep: number, budget: number) {
  let scale = 1;
  while (
    Math.ceil(dims.cols / (colStep * scale)) * Math.ceil(dims.rows / (rowStep * scale)) >
    budget
  ) {
    scale++;
  }
  return { colStep: colStep * scale, rowStep: rowStep * scale };
}

/**
 * One tick of a scene. Pure: the same state, size, inputs and random numbers give the same field,
 * so the canvas only draws what this returns.
 */
export function stepScene(
  scene: CompanionScene,
  state: SceneState,
  dims: SceneDims,
  inputs: SceneInputs,
  rng: () => number,
): SceneState {
  if (scene === "still" || dims.cols <= 0 || dims.rows <= 0) return EMPTY_SCENE;
  const tick = state.tick + 1;
  const activity = clamp01(inputs.activity);
  const stuck = inputs.mood === "stuck";
  const particles = age(state.particles, dims);
  const lattice: Array<SceneGlyph> = [];
  const room = () => particles.length < MAX_PARTICLES;

  if (inputs.burst || (inputs.mood === "celebrating" && state.tick === 0)) {
    particles.push(...sparks(dims, rng));
  }

  if (scene === "blueprint") {
    const { colStep, rowStep } = latticeStride(dims, 8, 4, 200);
    // The survey line crosses the sheet faster the more agents are at work.
    const line = (tick * (0.35 + activity * 0.9)) % (dims.cols + 16);
    for (let row = Math.floor(rowStep / 2); row < dims.rows; row += rowStep) {
      for (let col = Math.floor(colStep / 2); col < dims.cols; col += colStep) {
        const near = clamp01(1 - Math.abs(col - line) / 10);
        lattice.push({
          col,
          row,
          char: near > 0.6 ? "┼" : "+",
          ink: near > 0.3 ? "accent" : "faint",
          alpha: 0.28 + near * 0.6,
        });
      }
    }
    for (let count = spawnCount(0.08 + activity * 0.5, rng); count > 0 && room(); count--) {
      particles.push({
        kind: "mark",
        col: Math.floor(line),
        row: Math.floor(rng() * dims.rows),
        dCol: 0,
        dRow: 0,
        age: 0,
        life: 24 + Math.floor(rng() * 24),
        ink: stuck && rng() < 0.6 ? "warn" : "accent",
        char: pick("⌖◦△□×", rng),
      });
    }
  }

  if (scene === "rainfall") {
    for (
      let count = spawnCount(0.6 + activity * 4 * (dims.cols / 120), rng);
      count > 0 && room();
      count--
    ) {
      particles.push({
        kind: "drop",
        col: Math.floor(rng() * dims.cols),
        row: -1,
        dCol: 0,
        dRow: 0.5 + rng() * 0.9 + activity * 0.5,
        age: 0,
        life: 400,
        ink: stuck && rng() < 0.3 ? "warn" : rng() < 0.2 ? "good" : "faint",
        char: pick("│╎┆┊", rng),
      });
    }
  }

  if (scene === "tidepool") {
    const { colStep, rowStep } = latticeStride(dims, 3, 4, 240);
    const drift = tick * (0.08 + activity * 0.2);
    let band = 0;
    for (let row = Math.floor(rowStep / 2); row < dims.rows; row += rowStep, band++) {
      for (let col = 0; col < dims.cols; col += colStep) {
        const wave = Math.sin(col * 0.16 + drift + band * 1.3);
        lattice.push({
          col,
          row: row + wave * 0.9,
          char: wave > 0.45 ? "≈" : wave < -0.45 ? "∽" : "~",
          ink: stuck && band % 3 === 0 ? "warn" : wave > 0.45 ? "accent" : "faint",
          alpha: 0.3 + (wave + 1) * 0.22,
        });
      }
    }
    for (let count = spawnCount(0.05 + activity * 0.5, rng); count > 0 && room(); count--) {
      particles.push({
        kind: "bubble",
        col: Math.floor(rng() * dims.cols),
        row: dims.rows,
        dCol: (rng() - 0.5) * 0.2,
        dRow: -(0.25 + rng() * 0.4),
        age: 0,
        life: 30 + Math.floor(rng() * 40),
        ink: "accent",
        char: pick("°o·", rng),
      });
    }
  }

  if (scene === "campfire") {
    for (
      let count = spawnCount(0.5 + activity * 3 * (dims.cols / 120), rng);
      count > 0 && room();
      count--
    ) {
      particles.push({
        kind: "ember",
        // Two rolls averaged gather the embers toward the middle of the hearth.
        col: ((rng() + rng()) / 2) * dims.cols,
        row: dims.rows,
        dCol: (rng() - 0.5) * 0.35,
        dRow: -(0.3 + rng() * 0.7),
        age: 0,
        life: 18 + Math.floor(rng() * 40),
        ink: "warn",
        char: "*",
      });
    }
  }

  const glyphs = [...lattice, ...particles.map(particleGlyph)].slice(0, SCENE_MAX_GLYPHS);
  return { tick, particles, glyphs };
}
