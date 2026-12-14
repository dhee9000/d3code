/** The periods offered in settings, in minutes; zero never starts the idle screen on its own. */
export const IDLE_MINUTE_OPTIONS = [0, 1, 2, 5, 10, 30] as const;

/** A hand settling after it pressed the idle button is not a hand reaching for the mouse. */
const POINTER_SETTLE_MS = 700;
const POINTER_SLOP_PX = 14;

export interface IdleHold {
  readonly dictating: boolean;
  /** Threads asking for an approval or an answer, which the board is showing. */
  readonly waiting: number;
}

/** Whether the idle screen must not start by itself right now. */
export function idleStartHeld(hold: IdleHold): boolean {
  return hold.dictating || hold.waiting > 0;
}

/**
 * How long until the idle screen may start: zero means now, null means it will not. A held start
 * does not count down, so the whole period runs again once whatever held it is over.
 */
export function idleCountdownMs(
  minutes: number,
  held: boolean,
  lastInputAt: number,
  now: number,
): number | null {
  if (held || !(minutes > 0)) return null;
  return Math.max(0, lastInputAt + minutes * 60_000 - now);
}

/** Threads that need the owner now and did not when the idle screen last looked. */
export function hasNewAlert(known: ReadonlyArray<string>, current: ReadonlyArray<string>): boolean {
  return current.some((key) => !known.includes(key));
}

export interface PointerRest {
  readonly x: number;
  readonly y: number;
}

/**
 * What a pointer move does to the idle screen: where the pointer now rests, and whether it moved
 * far enough from there to mean the owner is back. Times are event timestamps.
 */
export function pointerMoveOnIdle(
  rest: PointerRest | null,
  point: PointerRest,
  idleSince: number,
  at: number,
): { readonly rest: PointerRest; readonly wakes: boolean } {
  if (rest === null || at - idleSince < POINTER_SETTLE_MS) return { rest: point, wakes: false };
  return {
    rest,
    wakes: Math.hypot(point.x - rest.x, point.y - rest.y) > POINTER_SLOP_PX,
  };
}
