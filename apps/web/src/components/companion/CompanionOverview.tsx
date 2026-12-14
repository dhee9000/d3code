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
import { type BoardRow, TONE_BORDER, TONE_RAIL, TONE_TEXT } from "./boardState";
import { COMPANION_BAR_INSET, CompanionBar, type CompanionBarProps } from "./CompanionBar";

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
  const statusLine = useThreadStatusLine(row.thread).line;
  return (
    <li className="min-h-0 min-w-0">
      <button
        type="button"
        aria-current={current ? "true" : undefined}
        className={cn(
          "relative flex size-full flex-col gap-2 overflow-hidden rounded-lg border py-4 pr-5 pl-7 text-left outline-none motion-safe:transition-colors xl:gap-2.5 xl:py-5 xl:pr-7 xl:pl-9",
          TONE_BORDER[row.tone],
          focused ? "bg-accent" : "bg-muted/30 hover:bg-accent/60",
        )}
        onFocus={() => setCompanionFocus(row.key)}
        onClick={() => onOpen(row.key)}
      >
        <span aria-hidden className={cn("absolute inset-y-0 left-0 w-2", TONE_RAIL[row.tone])} />
        <span className="flex w-full shrink-0 items-center gap-4 text-xl">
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
        <span className="line-clamp-2 shrink-0 text-3xl leading-tight font-semibold tracking-tight xl:text-4xl [@media(max-height:780px)]:line-clamp-1">
          {row.thread.title}
        </span>
        {statusLine === null ? null : (
          <span className="line-clamp-3 text-xl leading-snug text-muted-foreground xl:text-2xl [@media(max-height:780px)]:line-clamp-2">
            {statusLine}
          </span>
        )}
        {focused ? (
          <span
            aria-hidden
            className="pointer-events-none absolute inset-0 rounded-[inherit] ring-4 ring-foreground ring-inset"
          />
        ) : null}
      </button>
    </li>
  );
}

const COLUMNS = 2;
const ROWS = 3;

/** Every open thread as one block of a fixed grid, a screenful at a time, with a focus the controller moves. */
export function CompanionOverview({
  rows,
  activeKey,
  projectTitleOf,
  onOpen,
  bar,
}: {
  rows: ReadonlyArray<BoardRow>;
  activeKey: string | null;
  projectTitleOf: (row: BoardRow) => string | null;
  onOpen: (row: BoardRow) => void;
  bar: CompanionBarProps;
}) {
  const gt = useGT();
  const landscape = useMediaQuery("(min-width: 800px) and (min-aspect-ratio: 1/1)");
  const columns = landscape ? COLUMNS : 1;
  const pageSize = columns * ROWS;

  const keys = rows.map((row) => row.key);
  const focusedKey = resolveCompanionFocus(keys, useCompanionFocus(), activeKey);
  const pageCount = Math.ceil(rows.length / pageSize);
  const page = Math.floor(
    Math.max(0, focusedKey === null ? 0 : keys.indexOf(focusedKey)) / pageSize,
  );
  const shown = rows.slice(page * pageSize, (page + 1) * pageSize);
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

  return (
    <>
      <CompanionBar
        {...bar}
        pager={
          pageCount > 1 ? (
            <div className="flex items-center font-normal text-muted-foreground">
              <Button
                size="icon"
                variant="ghost"
                aria-label={gt`Previous page`}
                disabled={page === 0}
                onClick={() => showPage(page - 1)}
              >
                <ChevronLeftIcon />
              </Button>
              <span className="px-1 whitespace-nowrap tabular-nums">{gt`Page ${String(page + 1)} of ${String(pageCount)}`}</span>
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
          ) : null
        }
      />
      {rows.length === 0 ? (
        <p
          className={cn(
            "relative flex size-full items-center justify-center text-3xl text-muted-foreground",
            COMPANION_BAR_INSET,
          )}
        >{gt`No open threads.`}</p>
      ) : (
        <ul
          className={cn(
            "relative grid size-full gap-2 px-2 pb-2 motion-safe:animate-step-in",
            COMPANION_BAR_INSET,
          )}
          style={{
            gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
            gridTemplateRows: `repeat(${ROWS}, minmax(0, 1fr))`,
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
      )}
    </>
  );
}
