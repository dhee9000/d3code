import { useGT, useLocale } from "gt-react";
import { type PointerEvent, useEffect, useRef, useState } from "react";

import { getCompanionIdleSince, setCompanionIdle } from "../../companion/companionMode";
import { useThreadStatusLine } from "../../companion/threadStatusLine";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useClientSettings } from "../../hooks/useSettings";
import { resolveHour12 } from "../../timestampFormat";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { TONE_TEXT } from "./boardState";
import { type PointerRest, pointerMoveOnIdle } from "./idleArbitration";
import { IdleDial } from "./IdleDial";
import { IDLE_RING_COUNT, type IdleFleet, type IdleRing } from "./idleFleet";

/** Radii of the legend's small copy of the dial, outermost track first. */
const KEY_RADII = [12.5, 9.5, 6.5, 3.5];

function IdleThread({ ring, track }: { readonly ring: IdleRing; readonly track: number }) {
  const { row, tone } = ring;
  const statusLine = useThreadStatusLine(tone === "working" ? row.thread : null).line;
  return (
    <li className="flex min-w-0 items-start gap-4">
      <svg aria-hidden viewBox="0 0 28 28" className={cn("mt-1 size-8 shrink-0", TONE_TEXT[tone])}>
        {KEY_RADII.slice(0, IDLE_RING_COUNT).map((radius, index) => (
          <circle
            key={radius}
            cx="14"
            cy="14"
            r={radius}
            fill="none"
            strokeWidth={index === track ? 2.5 : 1.5}
            className={index === track ? "stroke-current" : "stroke-border"}
          />
        ))}
      </svg>
      <div className="min-w-0">
        <p dir="auto" className="truncate text-2xl font-medium tracking-tight xl:text-3xl">
          {row.thread.title}
        </p>
        <p className={cn("text-lg xl:text-xl", TONE_TEXT[tone])}>{row.label}</p>
        {statusLine === null ? null : (
          <p dir="auto" className="line-clamp-2 text-lg text-muted-foreground xl:text-xl">
            {statusLine}
          </p>
        )}
      </div>
    </li>
  );
}

/**
 * What the companion view shows when nobody is at it: the time inside an hour dial whose rings
 * are the threads, with their names beside it. It covers the board without unmounting it, and
 * any touch of the pointer hands the board back.
 */
export function CompanionIdleScreen({
  fleet,
  controller,
}: {
  readonly fleet: IdleFleet;
  readonly controller: boolean;
}) {
  const gt = useGT();
  const locale = useLocale();
  const hour12 = useClientSettings((settings) => resolveHour12(settings.timestampFormat));
  const now = new Date(`${useNowMinute()}:00Z`);
  const pointer = useRef<PointerRest | null>(null);
  const rest = useRef<PointerRest | null>(null);
  const dialBox = useRef<HTMLDivElement | null>(null);
  // A hundredth of the dial's shorter side, which the time is sized by so it sits inside the rings.
  const [unit, setUnit] = useState(0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the dial's box, which no CSS unit the type scale allows can stand in for
  useEffect(() => {
    const box = dialBox.current;
    if (box === null) return;
    return observeResize(box, ([entry]) => {
      if (entry) setUnit(Math.min(entry.contentRect.width, entry.contentRect.height) / 100);
    });
  }, []);

  const timeParts = new Intl.DateTimeFormat(locale, {
    hour: "numeric",
    minute: "2-digit",
    hour12,
  }).formatToParts(now);
  const period = timeParts.find((part) => part.type === "dayPeriod")?.value ?? null;
  const clock = timeParts
    .filter((part) => part.type !== "dayPeriod")
    .map((part) => part.value)
    .join("")
    .trim();
  const date = new Intl.DateTimeFormat(locale, {
    weekday: "long",
    month: "long",
    day: "numeric",
  }).format(now);

  const onPointerMove = (event: PointerEvent) => {
    const since = getCompanionIdleSince();
    if (since === null) return;
    const point = { x: event.clientX, y: event.clientY };
    const moved = pointerMoveOnIdle(rest.current, point, since, event.timeStamp);
    pointer.current = point;
    rest.current = moved.rest;
    if (moved.wakes) setCompanionIdle(false);
  };
  const wake = () => setCompanionIdle(false);

  return (
    <div
      role="region"
      aria-label={gt`Idle screen`}
      className="absolute inset-0 z-30 grid cursor-none grid-rows-[minmax(0,1fr)_auto] bg-background motion-safe:animate-step-in [@media(min-aspect-ratio:5/4)]:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] [@media(min-aspect-ratio:5/4)]:grid-rows-1"
      onPointerMove={onPointerMove}
      onPointerDown={wake}
      onWheel={wake}
    >
      <div ref={dialBox} className="relative min-h-0 min-w-0">
        <IdleDial fleet={fleet} pointer={pointer} controller={controller} />
        {unit === 0 ? null : (
          <div
            className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center"
            style={{ gap: unit * 1.8 }}
          >
            <time
              dateTime={now.toISOString()}
              className="flex items-start leading-none font-light tracking-tight tabular-nums"
              style={{ fontSize: unit * 13 }}
            >
              {clock}
              {period === null ? null : (
                <span
                  className="font-medium tracking-normal text-muted-foreground"
                  style={{ fontSize: unit * 3, marginTop: unit, marginLeft: unit * 0.8 }}
                >
                  {period}
                </span>
              )}
            </time>
            <p className="leading-none text-muted-foreground" style={{ fontSize: unit * 2.8 }}>
              {date}
            </p>
          </div>
        )}
      </div>
      <div className="flex min-w-0 flex-col justify-center gap-8 px-8 pb-10 [@media(min-aspect-ratio:5/4)]:pr-16 [@media(min-aspect-ratio:5/4)]:pb-0 [@media(min-aspect-ratio:5/4)]:pl-0">
        <p className="flex flex-col gap-1 text-4xl font-medium tracking-tight xl:text-5xl">
          {fleet.waiting === 0 ? null : (
            <span className="text-warning">{gt`${String(fleet.waiting)} waiting on you`}</span>
          )}
          {fleet.working === 0 ? null : (
            <span className="text-info">{gt`${String(fleet.working)} working`}</span>
          )}
          {fleet.waiting === 0 && fleet.working === 0 ? (
            <span className="font-normal text-muted-foreground">{gt`Nothing needs you`}</span>
          ) : null}
        </p>
        {fleet.rings.length === 0 ? null : (
          <ul className="flex flex-col gap-5">
            {fleet.rings.map((ring, track) => (
              <IdleThread key={ring.row.key} ring={ring} track={track} />
            ))}
          </ul>
        )}
        {fleet.more === 0 ? null : (
          <p className="text-xl text-muted-foreground">{gt`and ${String(fleet.more)} more`}</p>
        )}
      </div>
    </div>
  );
}
