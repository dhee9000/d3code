import type { GamepadBinding } from "@t3tools/contracts/settings";
import { useMessages } from "gt-react";
import {
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowUpIcon,
  CircleIcon,
  type LucideIcon,
  SquareIcon,
  TriangleIcon,
  XIcon,
} from "lucide-react";

import {
  type GamepadInput,
  type GamepadProfile,
  gamepadBindingLabel,
  gamepadInputKey,
  gamepadInputLabel,
} from "../../gamepad/gamepadProfiles";
import { cn } from "~/lib/utils";

type Direction = "up" | "down" | "left" | "right";

const PLAYSTATION_FACES: Readonly<Record<string, { Icon: LucideIcon; tone: string }>> = {
  b0: { Icon: XIcon, tone: "text-sky-400" },
  b1: { Icon: CircleIcon, tone: "text-red-400" },
  b2: { Icon: SquareIcon, tone: "text-pink-400" },
  b3: { Icon: TriangleIcon, tone: "text-emerald-400" },
};

const XBOX_FACES: Readonly<Record<string, string>> = {
  b0: "text-emerald-400",
  b1: "text-red-400",
  b2: "text-sky-400",
  b3: "text-amber-400",
};

const DPAD_BUTTONS: Readonly<Record<string, Direction>> = {
  b12: "up",
  b13: "down",
  b14: "left",
  b15: "right",
};

const STICK_DIRECTIONS: Readonly<Record<string, Direction>> = {
  "a1-": "up",
  "a1+": "down",
  "a0-": "left",
  "a0+": "right",
  "a3-": "up",
  "a3+": "down",
  "a2-": "left",
  "a2+": "right",
};

const ARROWS: Readonly<Record<Direction, LucideIcon>> = {
  up: ArrowUpIcon,
  down: ArrowDownIcon,
  left: ArrowLeftIcon,
  right: ArrowRightIcon,
};

const BODY = "bg-foreground/10 font-semibold text-foreground";

function DpadGlyph({ direction }: { direction: Direction }) {
  const arm = (name: Direction) => (name === direction ? 1 : 0.22);
  return (
    <svg viewBox="0 0 24 24" className="size-8 shrink-0" fill="currentColor" aria-hidden>
      <rect x="9" y="9" width="6" height="6" opacity={0.22} />
      <rect x="9" y="2" width="6" height="7" rx="1.5" opacity={arm("up")} />
      <rect x="9" y="15" width="6" height="7" rx="1.5" opacity={arm("down")} />
      <rect x="2" y="9" width="7" height="6" rx="1.5" opacity={arm("left")} />
      <rect x="15" y="9" width="7" height="6" rx="1.5" opacity={arm("right")} />
    </svg>
  );
}

function InputGlyph({ input, profile }: { input: GamepadInput; profile: GamepadProfile | null }) {
  const messages = useMessages();
  const key = gamepadInputKey(input);
  const label = gamepadInputLabel(input, profile, messages);
  const stick = STICK_DIRECTIONS[key];
  const dpad = DPAD_BUTTONS[key] ?? (profile?.family === "retro" ? stick : undefined);
  if (dpad !== undefined) return <DpadGlyph direction={dpad} />;
  if (stick !== undefined) {
    const Arrow = ARROWS[stick];
    return (
      <span
        className={cn("flex h-8 shrink-0 items-center gap-0.5 rounded-full px-2 text-sm", BODY)}
      >
        {input.button < 2 ? "L" : "R"}
        <Arrow className="size-4" />
      </span>
    );
  }
  if (input.axis === undefined && input.button < 4) {
    const shape = profile?.family === "playstation" ? PLAYSTATION_FACES[key] : undefined;
    return (
      <span
        className={cn(
          "flex size-8 shrink-0 items-center justify-center rounded-full text-base",
          BODY,
          shape?.tone,
          profile?.family === "xbox" && XBOX_FACES[key],
        )}
      >
        {shape === undefined ? label : <shape.Icon className="size-4.5" strokeWidth={2.5} />}
      </span>
    );
  }
  if (input.axis === undefined && input.button < 8) {
    return (
      <span
        className={cn(
          "flex h-7 min-w-11 shrink-0 items-center justify-center rounded-t-xl rounded-b-md px-2.5 text-sm",
          BODY,
        )}
      >
        {label}
      </span>
    );
  }
  return (
    <span
      className={cn(
        "flex h-6 shrink-0 items-center justify-center rounded-full px-2.5 text-xs whitespace-nowrap",
        BODY,
      )}
    >
      {label}
    </span>
  );
}

/** A controller input drawn the way it looks on the controller, chords as two inputs joined. */
export function GamepadGlyph({
  binding,
  profile,
}: {
  binding: Pick<GamepadBinding, "button" | "axis" | "chord">;
  profile: GamepadProfile | null;
}) {
  const messages = useMessages();
  return (
    <span
      role="img"
      aria-label={gamepadBindingLabel(binding, profile, messages)}
      className="inline-flex shrink-0 items-center gap-1.5"
    >
      {binding.chord === undefined ? null : (
        <>
          <InputGlyph input={binding.chord} profile={profile} />
          <span aria-hidden className="text-sm text-muted-foreground">
            +
          </span>
        </>
      )}
      <InputGlyph input={binding} profile={profile} />
    </span>
  );
}
