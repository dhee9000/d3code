import { IDLE_RING_COUNT, type IdleArc, type IdleMood, type IdleRingTone } from "./idleFleet";

const TAU = Math.PI * 2;
const MAX_WAKES = 180;
const TRACK_WIDTH = 0.04;
const RIPPLE_SECONDS = 1.4;
/** How hard each mood drives the field: emission, turbulence and the rings' restlessness. */
const ENERGY: Readonly<Record<IdleMood, number>> = { calm: 0.35, busy: 0.7, stuck: 1 };

export type DialInk = "ink" | "faint" | "info" | "warn" | "good" | "bad";
export type DialPalette = Readonly<Record<DialInk, readonly [number, number, number]>>;

const TONE_INK: Readonly<Record<IdleRingTone, DialInk>> = {
  working: "info",
  attention: "warn",
  done: "good",
  failed: "bad",
};

export interface DialRing extends IdleArc {
  readonly key: string;
  readonly tone: IdleRingTone;
}

interface Point {
  x: number;
  y: number;
}

export interface DialFrame {
  readonly rings: ReadonlyArray<DialRing>;
  /** Keys of every working thread, including those without a ring. */
  readonly working: ReadonlyArray<string>;
  readonly mood: IdleMood;
  /** Where the hour dial's hand points now, and where the dot that circles once a minute is. */
  readonly hand: number;
  readonly second: number;
  /** In the canvas's own coordinates. */
  readonly pointer: Readonly<Point> | null;
  /** A controller stick's push, each axis from -1 to 1. */
  readonly lean: Readonly<Point>;
}

export interface DialGeometry {
  readonly width: number;
  readonly height: number;
  readonly cx: number;
  readonly cy: number;
  readonly radius: number;
}

export function dialGeometry(width: number, height: number): DialGeometry {
  return { width, height, cx: width / 2, cy: height / 2, radius: Math.min(width, height) * 0.42 };
}

/** A spark riding one ring: it keeps to the ring's track and is carried by the ring's own motion. */
interface Wake {
  readonly ring: number;
  readonly ink: DialInk;
  readonly turn: number;
  readonly life: number;
  readonly size: number;
  angle: number;
  spread: number;
  drift: number;
  age: number;
}

/** A speck loose in the field, pushed by the flow, the pointer and a waiting ring's pull. */
interface Dust extends Point {
  readonly seed: number;
  readonly life: number;
  readonly size: number;
  vx: number;
  vy: number;
  age: number;
}

export interface DialState {
  clock: number;
  knock: number;
  readonly wakes: Wake[];
  readonly dust: Dust[];
  readonly ripples: { readonly ring: number; age: number }[];
  /** Each ring's displacement from its track and how fast that is changing, as on a spring. */
  readonly offsets: number[];
  readonly speeds: number[];
  readonly emit: number[];
  readonly tilt: Point;
  readonly tiltSpeed: Point;
  seen: ReadonlyMap<string, { readonly tone: IdleRingTone; readonly ring: number }>;
}

export function createDial(): DialState {
  const zeros = () => Array.from({ length: IDLE_RING_COUNT }, () => 0);
  return {
    clock: 0,
    knock: 0,
    wakes: [],
    dust: [],
    ripples: [],
    offsets: zeros(),
    speeds: zeros(),
    emit: zeros(),
    tilt: { x: 0, y: 0 },
    tiltSpeed: { x: 0, y: 0 },
    seen: new Map(),
  };
}

/** Whether something brief is playing that deserves the dial's fastest frames. */
export function dialFlourishing(state: DialState): boolean {
  return state.ripples.length > 0;
}

function hash(n: number): number {
  const s = Math.sin(n * 127.1) * 43758.5453;
  return s - Math.floor(s);
}

/** Smooth noise from 0 to 1 that never repeats on any scale the screen will be watched for. */
function noise1(x: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  return hash(i) * (1 - u) + hash(i + 1) * u;
}

function noise2(x: number, y: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const at = (dx: number, dy: number) => hash(xi + dx + (yi + dy) * 57.3);
  return (at(0, 0) * (1 - u) + at(1, 0) * u) * (1 - v) + (at(0, 1) * (1 - u) + at(1, 1) * u) * v;
}

const trackRadius = (geometry: DialGeometry, ring: number) =>
  geometry.radius * (0.9 - 0.085 * ring);

/** Removes what `done` says is over, in place. */
function sweep<T>(items: T[], done: (item: T) => boolean): void {
  let kept = 0;
  for (const item of items) {
    if (!done(item)) items[kept++] = item;
  }
  items.length = kept;
}

function flourish(
  state: DialState,
  ring: number,
  geometry: DialGeometry,
  random: () => number,
): void {
  state.ripples.push({ ring, age: 0 });
  state.speeds[ring] = (state.speeds[ring] ?? 0) + geometry.radius * 1.3;
  for (let spark = 0; spark < 40; spark++) {
    state.wakes.push({
      ring,
      ink: "good",
      turn: (random() - 0.5) * 1.4,
      life: 1.2 + random() * 1.6,
      size: 1 + random() * 2,
      angle: random() * TAU,
      spread: 0,
      drift: (random() - 0.3) * geometry.radius * 0.3,
      age: 0,
    });
  }
}

/**
 * Moves the dial on by `dt` seconds. The rings hang on springs tied to their neighbors, so a
 * push on one travels through the rest; sparks leave the head of each working ring in gusts; dust
 * follows a slow flow, leans toward the pointer and is drawn into orbit by a ring that waits.
 */
export function stepDial(
  state: DialState,
  frame: DialFrame,
  geometry: DialGeometry,
  dt: number,
  random: () => number,
): void {
  const { radius, cx, cy } = geometry;
  const energy = ENERGY[frame.mood];
  state.clock += dt;
  state.knock += dt * (0.45 + 0.5 * noise1(state.clock * 0.17));
  const { clock } = state;

  const toward = { x: frame.lean.x * 1.6, y: frame.lean.y * 1.6 };
  if (frame.pointer !== null) {
    const px = (frame.pointer.x - cx) / radius;
    const py = (frame.pointer.y - cy) / radius;
    const reach = Math.min(1, 1.6 / Math.max(0.001, Math.hypot(px, py)));
    toward.x += px * reach * 0.5;
    toward.y += py * reach * 0.5;
  }
  state.tiltSpeed.x += ((toward.x - state.tilt.x) * 22 - state.tiltSpeed.x * 6) * dt;
  state.tiltSpeed.y += ((toward.y - state.tilt.y) * 22 - state.tiltSpeed.y * 6) * dt;
  state.tilt.x += state.tiltSpeed.x * dt;
  state.tilt.y += state.tiltSpeed.y * dt;

  const seen = new Map<string, { readonly tone: IdleRingTone; readonly ring: number }>();
  frame.rings.forEach((ring, index) => {
    const before = state.seen.get(ring.key)?.tone;
    if (before === "working" && ring.tone === "done") flourish(state, index, geometry, random);
    if (before !== undefined && before !== "attention" && ring.tone === "attention") {
      state.speeds[index] = (state.speeds[index] ?? 0) - radius * 0.6;
    }
    seen.set(ring.key, { tone: ring.tone, ring: index });
  });
  // The open thread finishes already seen, so it leaves its ring instead of turning green.
  for (const [key, before] of state.seen) {
    if (before.tone === "working" && !seen.has(key) && !frame.working.includes(key)) {
      flourish(state, before.ring, geometry, random);
    }
  }
  state.seen = seen;

  const resting = state.offsets.slice();
  for (let ring = 0; ring < IDLE_RING_COUNT; ring++) {
    const here = resting[ring] ?? 0;
    const neighbors = (resting[ring - 1] ?? 0) + (resting[ring + 1] ?? 0);
    const wander = (noise1(clock * 0.31 + ring * 13.7) - 0.5) * radius * 3.6 * energy;
    const speed =
      (state.speeds[ring] ?? 0) +
      (-46 * here + 30 * (neighbors - 2 * here) - 5.5 * (state.speeds[ring] ?? 0) + wander) * dt;
    state.speeds[ring] = speed;
    state.offsets[ring] = here + speed * dt;
  }

  frame.rings.forEach((ring, index) => {
    if (ring.tone !== "working") return;
    const gust = 0.25 + 1.5 * noise1(clock * 0.23 + index * 5.1);
    let owed = (state.emit[index] ?? 0) + (5 + 16 * energy) * gust * dt;
    while (owed >= 1 && state.wakes.length < MAX_WAKES) {
      owed -= 1;
      const turn = -(0.25 + random() * 0.5);
      state.wakes.push({
        ring: index,
        ink: "info",
        turn,
        life: Math.min((ring.to - ring.from) / -turn, 1.6 + random() * 3),
        size: 0.8 + random() * 1.6,
        angle: ring.to,
        spread: (random() - 0.5) * radius * 0.03,
        drift: (random() - 0.5) * radius * 0.02,
        age: 0,
      });
    }
    state.emit[index] = Math.min(owed, 1);
  });

  for (const wake of state.wakes) {
    wake.age += dt;
    wake.angle += wake.turn * dt;
    const shove = noise2(wake.angle * 2.3 + wake.ring * 9, clock * 0.6) - 0.5;
    wake.drift = (wake.drift + shove * radius * 0.25 * energy * dt) * (1 - 1.2 * dt);
    wake.spread += wake.drift * dt;
  }
  sweep(state.wakes, (wake) => wake.age >= wake.life);

  const area = (geometry.width * geometry.height) / 1_000_000;
  const wanted = Math.round((18 + 34 * energy) * Math.min(1.6, Math.max(0.5, area)));
  if (state.dust.length < wanted) {
    state.dust.push({
      x: random() * geometry.width,
      y: random() * geometry.height,
      seed: random() * 1000,
      life: 7 + random() * 9,
      size: 0.8 + random() * 1.4,
      vx: 0,
      vy: 0,
      age: 0,
    });
  }
  const waitingRing = frame.rings.findIndex((ring) => ring.tone === "attention");
  const grain = 1 / (radius * 0.9);
  for (const speck of state.dust) {
    speck.age += dt;
    const heading = noise2(speck.x * grain + speck.seed, speck.y * grain + clock * 0.04) * TAU * 2;
    const push = radius * (0.05 + 0.1 * energy);
    let ax = Math.cos(heading) * push;
    let ay = Math.sin(heading) * push;
    if (frame.pointer !== null) {
      const dx = frame.pointer.x - speck.x;
      const dy = frame.pointer.y - speck.y;
      const distance = Math.max(1, Math.hypot(dx, dy));
      const pull = (radius * 0.18) / (1 + distance / (radius * 0.25));
      ax += (dx / distance) * pull;
      ay += (dy / distance) * pull;
    }
    if (waitingRing !== -1) {
      const rx = speck.x - cx;
      const ry = speck.y - cy;
      const from = Math.max(1, Math.hypot(rx, ry));
      const inward = (trackRadius(geometry, waitingRing) - from) * 0.9;
      ax += (rx / from) * inward - (ry / from) * radius * 0.12;
      ay += (ry / from) * inward + (rx / from) * radius * 0.12;
    }
    speck.vx += (ax - speck.vx * 0.8) * dt;
    speck.vy += (ay - speck.vy * 0.8) * dt;
    speck.x += speck.vx * dt;
    speck.y += speck.vy * dt;
  }
  sweep(
    state.dust,
    (speck) =>
      speck.age >= speck.life ||
      speck.x < 0 ||
      speck.y < 0 ||
      speck.x > geometry.width ||
      speck.y > geometry.height,
  );

  for (const ripple of state.ripples) ripple.age += dt;
  sweep(state.ripples, (ripple) => ripple.age >= RIPPLE_SECONDS);
}

/**
 * Paints the dial. `still` leaves out everything that only makes sense in motion, for a reader
 * who asked for none.
 */
export function paintDial(
  context: CanvasRenderingContext2D,
  state: DialState,
  frame: DialFrame,
  geometry: DialGeometry,
  palette: DialPalette,
  still: boolean,
): void {
  const { radius } = geometry;
  const ink = (name: DialInk, alpha: number) => {
    const [red, green, blue] = palette[name];
    return `rgba(${red},${green},${blue},${alpha})`;
  };
  // Nearer layers slide further when the dial leans, which is what gives it depth.
  const center = (depth: number) => ({
    x: geometry.cx + state.tilt.x * radius * 0.03 * depth,
    y: geometry.cy + state.tilt.y * radius * 0.03 * depth,
  });
  const ringCenter = (ring: number) => center(0.75 - 0.18 * ring);
  const ringRadius = (ring: number) => trackRadius(geometry, ring) + (state.offsets[ring] ?? 0);
  const width = radius * TRACK_WIDTH;
  const dot = (x: number, y: number, size: number) => {
    context.beginPath();
    context.arc(x, y, size, 0, TAU);
    context.fill();
  };

  context.clearRect(0, 0, geometry.width, geometry.height);
  context.globalAlpha = 1;
  context.setLineDash([]);

  const rim = center(1);
  context.lineCap = "round";
  for (const major of [false, true]) {
    context.beginPath();
    for (let minute = 0; minute < 60; minute++) {
      if ((minute % 5 === 0) !== major) continue;
      const angle = (minute / 60) * TAU;
      const inner = radius * (major ? 0.965 : 0.982);
      context.moveTo(rim.x + Math.cos(angle) * inner, rim.y + Math.sin(angle) * inner);
      context.lineTo(rim.x + Math.cos(angle) * radius, rim.y + Math.sin(angle) * radius);
    }
    context.strokeStyle = ink("ink", major ? 0.5 : 0.2);
    context.lineWidth = Math.max(1, radius * (major ? 0.006 : 0.003));
    context.stroke();
  }
  if (!still) {
    for (let trail = 0; trail < 6; trail++) {
      const angle = frame.second - trail * 0.035;
      context.fillStyle = ink("ink", 0.9 * (1 - trail / 6) ** 2);
      dot(
        rim.x + Math.cos(angle) * radius * 0.974,
        rim.y + Math.sin(angle) * radius * 0.974,
        radius * 0.011 * (1 - trail / 9),
      );
    }
  }

  context.lineCap = "butt";
  context.lineWidth = width;
  context.strokeStyle = ink("ink", 0.06);
  for (let ring = 0; ring < IDLE_RING_COUNT; ring++) {
    const at = ringCenter(ring);
    context.beginPath();
    context.arc(at.x, at.y, ringRadius(ring), 0, TAU);
    context.stroke();
  }

  frame.rings.forEach((ring, index) => {
    const at = ringCenter(index);
    const reach = ringRadius(index);
    const color = TONE_INK[ring.tone];
    const headX = at.x + Math.cos(ring.to) * reach;
    const headY = at.y + Math.sin(ring.to) * reach;
    context.lineWidth = width;
    if (ring.tone === "working") {
      // Fades toward where the run began, so the arc reads as a trail behind its head.
      const trail = context.createConicGradient(ring.from, at.x, at.y);
      trail.addColorStop(0, ink(color, 0.05));
      trail.addColorStop(Math.min(1, (ring.to - ring.from) / TAU), ink(color, 1));
      context.strokeStyle = trail;
    } else {
      const age = ring.tone === "attention" ? 1 : Math.max(0.4, 1 - (ring.since / TAU) * 1.2);
      context.strokeStyle = ink(color, 0.9 * age);
    }
    if (ring.tone === "failed") context.setLineDash([width * 0.5, width * 0.7]);
    context.beginPath();
    context.arc(at.x, at.y, reach, ring.from, ring.to);
    context.stroke();
    context.setLineDash([]);

    if (ring.tone === "working") {
      const glow = still ? 0.7 : 0.4 + 0.9 * noise1(state.clock * 1.3 + index * 3.1);
      context.fillStyle = ink(color, 0.16 * glow);
      dot(headX, headY, width * 1.7);
      context.fillStyle = ink(color, 1);
      dot(headX, headY, width * 0.62);
    }
    if (ring.tone === "attention") {
      // The time it has been kept waiting, as beads from where it asked to the hand; a knock
      // runs along them toward now.
      const beads = Math.max(1, Math.floor(ring.since / 0.075));
      const knock = still ? 2 : state.knock % 1.35;
      for (let bead = 0; bead <= beads; bead++) {
        const along = bead / beads;
        const beat = Math.exp(-(((along - knock) / 0.14) ** 2));
        const angle = ring.to + along * ring.since;
        context.fillStyle = ink(color, 0.28 + 0.72 * beat);
        dot(
          at.x + Math.cos(angle) * reach,
          at.y + Math.sin(angle) * reach,
          width * (bead === 0 ? 0.62 : 0.17 + 0.2 * beat),
        );
      }
      if (!still) {
        const pulse = Math.exp(-((knock / 0.3) ** 2));
        context.fillStyle = ink(color, 0.1 + 0.25 * pulse);
        dot(headX, headY, width * (1.5 + 1.2 * pulse));
      }
    }
  });

  const hub = center(0.4);
  context.lineCap = "round";
  context.strokeStyle = ink("ink", 0.45);
  context.lineWidth = Math.max(1, radius * 0.004);
  context.beginPath();
  context.moveTo(
    hub.x + Math.cos(frame.hand) * radius * 0.6,
    hub.y + Math.sin(frame.hand) * radius * 0.6,
  );
  context.lineTo(
    hub.x + Math.cos(frame.hand) * radius * 0.955,
    hub.y + Math.sin(frame.hand) * radius * 0.955,
  );
  context.stroke();
  if (still) return;

  context.lineWidth = Math.max(1, radius * 0.006);
  for (const ripple of state.ripples) {
    const at = ringCenter(ripple.ring);
    context.strokeStyle = ink("good", 0.6 * (1 - ripple.age / RIPPLE_SECONDS) ** 2);
    context.beginPath();
    context.arc(at.x, at.y, ringRadius(ripple.ring) + ripple.age * radius * 0.16, 0, TAU);
    context.stroke();
  }

  const grainSize = Math.max(1, radius / 400);
  for (const color of ["info", "good"] as const) {
    context.fillStyle = ink(color, 1);
    for (const wake of state.wakes) {
      if (wake.ink !== color) continue;
      const at = ringCenter(wake.ring);
      const reach = ringRadius(wake.ring) + wake.spread;
      context.globalAlpha = 0.9 * Math.sin((Math.PI * wake.age) / wake.life);
      dot(
        at.x + Math.cos(wake.angle) * reach,
        at.y + Math.sin(wake.angle) * reach,
        wake.size * grainSize,
      );
    }
  }
  context.fillStyle = ink(frame.mood === "stuck" ? "warn" : "faint", 1);
  const haze = 0.3 + 0.3 * ENERGY[frame.mood];
  for (const speck of state.dust) {
    context.globalAlpha = haze * Math.sin((Math.PI * speck.age) / speck.life);
    dot(speck.x, speck.y, speck.size * grainSize);
  }
  context.globalAlpha = 1;
}
