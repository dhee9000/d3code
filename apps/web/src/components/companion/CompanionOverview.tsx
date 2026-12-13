import { useGT } from "gt-react";
import { ChevronLeftIcon, ChevronRightIcon, FolderIcon } from "lucide-react";
import { useEffect } from "react";

import {
  type CompanionFocusDirection,
  moveCompanionFocus,
  setCompanionView,
  openFocusedCompanionThread,
  resolveCompanionFocus,
  setCompanionFocus,
  setCompanionGrid,
  useCompanionFocus,
} from "../../companion/companionMode";
import { useThreadStatusLine } from "../../companion/threadStatusLine";
import { isCommandPaletteOpen } from "../../commandPaletteBus";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { useStableCallback } from "../../hooks/useStableCallback";
import { type CommandHandler, registerCommands } from "../../shortcuts/dispatcher";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { type BoardRow, TONE_RAIL, TONE_TEXT } from "./boardState";

const ARROW_KEYS: Readonly<Record<string, CompanionFocusDirection>> = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
};

const claim =
  (action: () => void): CommandHandler =>
  (event) => {
    event.preventDefault();
    event.stopPropagation();
    action();
  };

function AgentBlock({
  row,
  projectTitle,
  focused,
  current,
  onOpen,
}: {
  row: BoardRow;
  projectTitle: string | null;
  focused: boolean;
  current: boolean;
  onOpen: (key: string) => void;
}) {
  const statusLine = useThreadStatusLine(row.thread);
  return (
    <li className="min-h-0 min-w-0">
      <button
        type="button"
        aria-current={current ? "true" : undefined}
        className={cn(
          "relative flex size-full flex-col gap-2 overflow-hidden rounded-3xl py-5 pr-6 pl-9 text-left outline-none motion-safe:transition-colors xl:gap-3 xl:py-6 xl:pr-8 xl:pl-11",
          focused ? "bg-accent" : "bg-muted/40 hover:bg-accent/60",
        )}
        onFocus={() => setCompanionFocus(row.key)}
        onClick={() => onOpen(row.key)}
      >
        <span aria-hidden className={cn("absolute inset-y-0 left-0 w-2.5", TONE_RAIL[row.tone])} />
        <span className="flex w-full items-center gap-4 text-xl">
          <span
            className={cn("flex shrink-0 items-center gap-2.5 font-medium", TONE_TEXT[row.tone])}
          >
            <row.Icon aria-hidden className="size-6" />
            {row.label}
          </span>
          {projectTitle === null ? null : (
            <span className="ml-auto flex min-w-0 items-center gap-2 text-lg text-muted-foreground">
              <FolderIcon aria-hidden className="size-4.5 shrink-0" />
              <span className="truncate">{projectTitle}</span>
            </span>
          )}
        </span>
        <span className="line-clamp-2 shrink-0 text-3xl leading-tight font-semibold tracking-tight xl:text-4xl">
          {row.thread.title}
        </span>
        {statusLine === null ? null : (
          <span className="line-clamp-3 text-xl leading-snug text-muted-foreground xl:text-2xl">
            {statusLine}
          </span>
        )}
        {focused ? (
          <span
            aria-hidden
            className="pointer-events-none absolute inset-0 rounded-3xl ring-4 ring-foreground ring-inset"
          />
        ) : null}
      </button>
    </li>
  );
}

/** Every open thread as one block, a screenful at a time, with a focus the controller moves. */
export function CompanionOverview({
  rows,
  activeKey,
  projectTitleOf,
  onOpen,
}: {
  rows: ReadonlyArray<BoardRow>;
  activeKey: string | null;
  projectTitleOf: (row: BoardRow) => string | null;
  onOpen: (row: BoardRow) => void;
}) {
  const gt = useGT();
  const wide = useMediaQuery("lg");
  const tall = useMediaQuery("(min-height: 880px)");
  const columns = wide ? 2 : 1;
  const pageRows = (tall ? 3 : 2) + (wide ? 0 : 1);
  const pageSize = columns * pageRows;

  const keys = rows.map((row) => row.key);
  const focusedKey = resolveCompanionFocus(keys, useCompanionFocus(), activeKey);
  const pageCount = Math.ceil(rows.length / pageSize);
  const page = Math.floor(
    Math.max(0, focusedKey === null ? 0 : keys.indexOf(focusedKey)) / pageSize,
  );
  const shown = rows.slice(page * pageSize, (page + 1) * pageSize);
  // A lone page lets its blocks grow; further pages keep one size so paging does not reflow.
  const gridRows =
    pageCount > 1 ? pageRows : Math.max(Math.ceil(shown.length / columns), wide ? 2 : 3);

  const open = useStableCallback((key: string) => {
    const row = rows.find((candidate) => candidate.key === key);
    if (row !== undefined) onOpen(row);
  });
  const showPage = (next: number) => {
    const key = keys[next * pageSize];
    if (key !== undefined) setCompanionFocus(key);
  };

  const signature = keys.join("\n");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the companion store which blocks are on screen, so commands can move focus between them
  useEffect(() => {
    setCompanionGrid({
      keys: signature === "" ? [] : signature.split("\n"),
      columns,
      home: activeKey,
      open,
    });
    return () => setCompanionGrid(null);
  }, [signature, columns, activeKey, open]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- claims window keydowns while the grid is on screen: a controller's presses arrive as the thread commands' keys
  useEffect(
    () =>
      registerCommands(
        {
          "thread.previous": claim(() => moveCompanionFocus("up")),
          "thread.next": claim(() => moveCompanionFocus("down")),
          "navigation.back": claim(() => moveCompanionFocus("left")),
          "navigation.forward": claim(() => moveCompanionFocus("right")),
          "request.accept": (event) => {
            event.preventDefault();
            event.stopPropagation();
            if (!event.repeat) openFocusedCompanionThread();
          },
          "request.decline": (event) => {
            event.preventDefault();
            event.stopPropagation();
            setCompanionView("thread");
          },
        },
        {
          // Ahead of the sidebar and the chat underneath, which would act on the open thread.
          capture: true,
          when: (event) =>
            !isCommandPaletteOpen() &&
            !(event.target instanceof Element && event.target.closest('[role="dialog"]') !== null),
          onKeyDown: (event) => {
            if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return false;
            const direction = ARROW_KEYS[event.key];
            if (direction !== undefined) return claim(() => moveCompanionFocus(direction))(event);
            const onControl =
              event.target instanceof Element && event.target.closest("button, a") !== null;
            if (event.key !== "Enter" || onControl || event.repeat) return false;
            return claim(openFocusedCompanionThread)(event);
          },
        },
      ),
    [],
  );

  if (rows.length === 0) {
    return (
      <p className="flex-1 text-2xl text-muted-foreground motion-safe:animate-step-in">{gt`No open threads.`}</p>
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 motion-safe:animate-step-in">
      <ul
        className="grid min-h-0 flex-1 gap-3 xl:gap-4"
        style={{
          gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
          gridTemplateRows: `repeat(${gridRows}, minmax(0, 1fr))`,
        }}
      >
        {shown.map((row) => (
          <AgentBlock
            key={row.key}
            row={row}
            projectTitle={projectTitleOf(row)}
            focused={row.key === focusedKey}
            current={row.key === activeKey}
            onOpen={open}
          />
        ))}
      </ul>
      {pageCount > 1 ? (
        <div className="flex shrink-0 items-center justify-center gap-1 text-lg text-muted-foreground">
          <Button
            size="icon"
            variant="ghost"
            aria-label={gt`Previous page`}
            disabled={page === 0}
            onClick={() => showPage(page - 1)}
          >
            <ChevronLeftIcon />
          </Button>
          <span className="tabular-nums">{gt`Page ${String(page + 1)} of ${String(pageCount)}`}</span>
          <Button
            size="icon"
            variant="ghost"
            aria-label={gt`Next page`}
            disabled={page === pageCount - 1}
            onClick={() => showPage(page + 1)}
          >
            <ChevronRightIcon />
          </Button>
        </div>
      ) : null}
    </div>
  );
}
