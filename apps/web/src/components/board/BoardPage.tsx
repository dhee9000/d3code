import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { isShownUnderParent } from "@t3tools/client-runtime/state/threads";
import { BoardView } from "@t3tools/contracts/settings";
import type {
  ThreadBoardActivity,
  ThreadBoardColumn,
  ThreadBoardDomain,
} from "@t3tools/contracts/threadBoard";
import { formatModelSlugName } from "@t3tools/shared/model";
import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { msg, T, useGT, useMessages } from "gt-react";
import { HandIcon, XIcon } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { boardFeedAtom } from "../../board/boardFeed";
import {
  type BoardCardData,
  type BoardFreshness,
  type BoardGroup,
  type BoardMove,
  layoutBoard,
  moveBoardFocus,
  placeByStatus,
} from "../../board/boardLayout";
import { isCommandPaletteOpen } from "../../commandPaletteBus";
import { isElectron } from "../../env";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useNowMinute } from "../../hooks/useNowMinute";
import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import { useThreadActions } from "../../hooks/useThreadActions";
import { type CommandHandler, registerCommands } from "../../shortcuts/dispatcher";
import { speak, speechOutputAvailable } from "../../speech/speechOutput";
import {
  useDelegatedUnderParent,
  useProjects,
  useServerConfigs,
  useVisibleThreadShells,
} from "../../state/entities";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { cn, newMessageId } from "~/lib/utils";
import { type BoardRow, boardRow } from "../companion/boardState";
import { GlyphField, SCENE_SURFACE } from "../companion/GlyphField";
import { ControllerHints, useController } from "../companion/ControllerGuide";
import { fleetMood } from "../companion/sceneMood";
import { SceneCycleButton, useCompanionScene } from "../companion/ScenePicker";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Kbd } from "../ui/kbd";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SidebarInset } from "../ui/sidebar";
import { toastManager } from "../ui/toast";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { BoardCard, type BoardCardActions } from "./BoardCard";

const COLUMN_NAMES = {
  backlog: msg({ context: "board column: threads not started yet" })`Backlog`,
  in_progress: msg({ context: "board column: threads an agent is working on" })`In progress`,
  needs_you: msg({ context: "board column: threads waiting on the user" })`Needs you`,
  review: msg({ context: "board column: finished work to look over" })`Review`,
  done: msg({ context: "board column: threads with nothing left to do" })`Done`,
} satisfies Record<ThreadBoardColumn, unknown>;

const COLUMN_EMPTY: Readonly<Record<ThreadBoardColumn, string>> = {
  backlog: msg("Nothing waiting to start."),
  in_progress: msg("No agent is working."),
  needs_you: msg("Nothing needs you."),
  review: msg("Nothing to look over."),
  done: msg("Nothing finished yet."),
};

/** Each column's mark, cut from the same type as the field behind the board. */
const COLUMN_MARK: Readonly<Record<ThreadBoardColumn, { glyph: string; className: string }>> = {
  backlog: { glyph: "·", className: "text-muted-foreground" },
  in_progress: { glyph: "▸", className: "text-info" },
  needs_you: { glyph: "!", className: "text-warning" },
  review: { glyph: "◇", className: "text-(--scene-accent)" },
  done: { glyph: "✓", className: "text-success" },
};

type Activity = Exclude<ThreadBoardActivity, "unclear">;
type Domain = Exclude<ThreadBoardDomain, "unclear">;

const VIEW_NAMES = {
  status: msg({ context: "board view: columns by thread status" })`Status`,
  activity: msg({ context: "board view: columns by kind of work" })`Work`,
  language: msg({ context: "board view: columns by programming language" })`Languages`,
  domain: msg({ context: "board view: columns by part of the product" })`Areas`,
  crew: msg({ context: "board view: columns by which agent model runs the thread" })`Crew`,
  freshness: msg({ context: "board view: columns by how recently a thread changed" })`Freshness`,
} satisfies Record<BoardView, unknown>;

const ACTIVITY_NAMES = {
  writing_code: msg({ context: "kind of work an agent is doing" })`Writing code`,
  designing: msg({ context: "kind of work an agent is doing" })`Designing`,
  architecting: msg({ context: "kind of work an agent is doing" })`Architecting`,
  triaging: msg({ context: "kind of work an agent is doing" })`Triaging`,
  testing: msg({ context: "kind of work an agent is doing" })`Testing`,
  deploying: msg({ context: "kind of work an agent is doing" })`Deploying`,
  building: msg({ context: "kind of work an agent is doing: builds and tooling" })`Building`,
  reviewing: msg({ context: "kind of work an agent is doing" })`Reviewing`,
  researching: msg({ context: "kind of work an agent is doing" })`Researching`,
  documenting: msg({ context: "kind of work an agent is doing" })`Documenting`,
} satisfies Record<Activity, unknown>;

const ACTIVITY_GLYPH: Readonly<Record<Activity, string>> = {
  writing_code: "{}",
  designing: "◑",
  architecting: "▦",
  triaging: "?",
  testing: "±",
  deploying: "↑",
  building: "#",
  reviewing: "≈",
  researching: "∴",
  documenting: "¶",
};

const DOMAIN_NAMES = {
  frontend: msg({ context: "part of a product" })`Frontend`,
  backend: msg({ context: "part of a product" })`Backend`,
  mobile: msg({ context: "part of a product" })`Mobile`,
  infrastructure: msg({ context: "part of a product" })`Infrastructure`,
  data: msg({ context: "part of a product" })`Data`,
  docs: msg({ context: "part of a product" })`Docs`,
  tooling: msg({ context: "part of a product" })`Tooling`,
} satisfies Record<Domain, unknown>;

const FRESHNESS_NAMES = {
  now: msg({ context: "board column: threads that changed in the last few minutes" })`Just now`,
  hour: msg({ context: "board column: threads that changed within the hour" })`This hour`,
  today: msg({ context: "board column: threads that changed within a day" })`Today`,
  week: msg({ context: "board column: threads that changed within a week" })`This week`,
  dust: msg({ context: "board column: threads untouched for over a week" })`Gathering dust`,
} satisfies Record<BoardFreshness, unknown>;

const UNSORTED_NAME = msg({ context: "board column: threads the view could not group" })`Unsorted`;
const NO_FILES_NAME = msg({
  context: "board column: threads that have not touched a file",
})`No files yet`;

const QUIET_MARK = { glyph: "·", className: "text-muted-foreground" };

const MOVE_KEYS: Readonly<Record<string, BoardMove>> = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
  k: "up",
  j: "down",
  h: "left",
  l: "right",
};

const isTyping = (target: EventTarget | null): boolean =>
  target instanceof Element &&
  target.closest(
    'input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"]',
  ) !== null;

/** Every open thread sorted into columns: by its state, and by Jev's reading of a finished turn. */
export function BoardPage() {
  const gt = useGT();
  const messages = useMessages();
  const navigate = useNavigate();
  const scene = useCompanionScene();
  const shells = useVisibleThreadShells();
  const delegatedUnderParent = useDelegatedUnderParent();
  const projects = useProjects();
  const configs = useServerConfigs();
  const feed = useAtomValue(boardFeedAtom);
  const { settleThread, unsettleThread } = useThreadActions();
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const statusSummary = useOrchestrationCommand(
    threadEnvironment.statusSummary,
    "board:thread-status-summary",
  );
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const filterRef = useRef<HTMLInputElement | null>(null);
  const [filter, setFilter] = useState("");
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const controller = useController();
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const [composingKey, setComposingKey] = useState<string | null>(null);
  const view = useClientSettings((settings) => settings.boardView);
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const [hintDismissed, setHintDismissed] = useLocalStorage(
    "t3code:board-keys-hint-dismissed",
    false,
    Schema.Boolean,
  );

  const needle = filter.trim().toLocaleLowerCase();
  const rows = shells
    .filter(
      (thread) =>
        thread.archivedAt === null &&
        thread.deletedAt === null &&
        !isShownUnderParent(
          scopeThreadRef(thread.environmentId, thread.id),
          thread.lineage,
          delegatedUnderParent,
        ),
    )
    .map((thread) => boardRow(thread, messages));
  const cards = rows.map((row): BoardCardData => {
    const placement = feed.placements.get(row.key);
    return {
      row,
      column: placement?.column ?? placeByStatus(row.thread, row.tone),
      activity:
        placement?.activity === undefined || placement.activity === "unclear"
          ? null
          : placement.activity,
      domain:
        placement?.domain === undefined || placement.domain === "unclear" ? null : placement.domain,
      languages: placement?.languages ?? [],
      crew: formatModelSlugName(row.thread.modelSelection.model),
      placedByJev: placement?.source === "jev",
      placedByServer: placement !== undefined,
    };
  });
  const columns = layoutBoard(view, cards, {
    now,
    matches: (card) => needle === "" || card.row.thread.title.toLocaleLowerCase().includes(needle),
  });
  const shownCards = columns.flatMap((column) => column.sections.flatMap((entry) => entry.cards));
  const count = (column: ThreadBoardColumn) =>
    cards.filter((card) => card.column === column).length;
  const working = count("in_progress");
  const waiting = count("needs_you");
  const statusOnly = [...feed.jevConfigured.values()].some((configured) => !configured);

  const groupName = (group: BoardGroup): string => {
    switch (group.kind) {
      case "status":
        return messages(COLUMN_NAMES[group.id]);
      case "activity":
        return messages(ACTIVITY_NAMES[group.id]);
      case "domain":
        return messages(DOMAIN_NAMES[group.id]);
      case "freshness":
        return messages(FRESHNESS_NAMES[group.id]);
      case "named":
        return group.id;
      case "unsorted":
        return messages(view === "language" ? NO_FILES_NAME : UNSORTED_NAME);
    }
  };
  const groupMark = (group: BoardGroup) =>
    group.kind === "status"
      ? COLUMN_MARK[group.id]
      : group.kind === "activity"
        ? { glyph: ACTIVITY_GLYPH[group.id], className: "text-(--scene-accent)" }
        : QUIET_MARK;
  // Jev reads the kind of work and the area; a language comes from the files a server saw touched.
  const sortedByServer = view === "activity" || view === "domain" || view === "language";

  const projectTitleOf = (row: BoardRow) =>
    projects.find(
      (project) =>
        project.environmentId === row.thread.environmentId && project.id === row.thread.projectId,
    )?.title ?? null;

  const reportFailure = (title: string, error: unknown) =>
    toastManager.add({
      type: "error",
      title,
      description: thrownErrorMessage(error, messages) ?? gt`An error occurred.`,
    });

  const canSpeak = speechOutputAvailable();
  const actions: BoardCardActions = {
    open: (row) =>
      void navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(scopeThreadRef(row.thread.environmentId, row.thread.id)),
      }),
    send: async (row, text) => {
      const result = await startTurn({
        environmentId: row.thread.environmentId,
        input: {
          threadId: row.thread.id,
          message: { messageId: newMessageId(), role: "user", text, attachments: [] },
          runtimeMode: row.thread.runtimeMode,
          interactionMode: row.thread.interactionMode,
        },
      });
      if (result._tag === "Success") return true;
      if (!isAtomCommandInterrupted(result)) {
        reportFailure(gt`Message not sent`, squashAtomCommandFailure(result));
      }
      return false;
    },
    settle: (row, settled) => {
      const ref = scopeThreadRef(row.thread.environmentId, row.thread.id);
      void (settled ? settleThread(ref) : unsettleThread(ref)).then((result) => {
        if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
        reportFailure(
          settled ? gt`Failed to settle thread` : gt`Failed to un-settle thread`,
          squashAtomCommandFailure(result),
        );
      });
    },
    readAloud: null,
  };
  const readAloud = async (row: BoardRow) => {
    speak(gt`Checking.`);
    const result = await statusSummary({
      environmentId: row.thread.environmentId,
      input: { threadId: row.thread.id },
    });
    if (result._tag === "Success") {
      speak(result.value.summary);
      return;
    }
    if (!isAtomCommandInterrupted(result)) {
      reportFailure(gt`Thread status`, squashAtomCommandFailure(result));
    }
  };
  const actionsFor = (row: BoardRow): BoardCardActions =>
    canSpeak &&
    configs.get(row.thread.environmentId)?.environment.capabilities.threadStatusSummaryStream ===
      true
      ? { ...actions, readAloud: (target) => void readAloud(target) }
      : actions;

  const focusCard = (key: string | null) => {
    if (key === null) return;
    surfaceRef.current
      ?.querySelector<HTMLElement>(`[data-board-card="${CSS.escape(key)}"]`)
      ?.focus();
  };

  const onKey = useEffectEvent((event: KeyboardEvent): boolean => {
    if (event.metaKey || event.ctrlKey || event.altKey) return false;
    const claim = () => {
      event.preventDefault();
      event.stopPropagation();
      return true;
    };
    const visible = columns.map((column) =>
      column.sections.flatMap((entry) => entry.cards.map((card) => card.row.key)),
    );
    const focused = visible.some((keys) => focusedKey !== null && keys.includes(focusedKey))
      ? focusedKey
      : null;
    const move = MOVE_KEYS[event.key];
    if (move !== undefined) {
      setPreviewKey(null);
      focusCard(moveBoardFocus(visible, focused, move));
      return claim();
    }
    if (event.key === "/") {
      filterRef.current?.focus();
      return claim();
    }
    if (event.key === "Escape") {
      if (previewKey === null && filter === "") return false;
      setPreviewKey(null);
      setFilter("");
      return claim();
    }
    if (focused === null) return false;
    if (event.key === " ") {
      setPreviewKey(previewKey === focused ? null : focused);
      return claim();
    }
    if (event.key === "m") {
      setPreviewKey(null);
      setComposingKey(focused);
      return claim();
    }
    return false;
  });
  // A controller's presses arrive as these commands; here they mean a direction, open, or back.
  const onPad = useEffectEvent((intent: BoardMove | "open" | "back" | "summary") => {
    const visible = columns.map((column) =>
      column.sections.flatMap((entry) => entry.cards.map((card) => card.row.key)),
    );
    const focused = visible.some((keys) => focusedKey !== null && keys.includes(focusedKey))
      ? focusedKey
      : null;
    if (intent === "back") {
      setPreviewKey(null);
      setComposingKey(null);
      setFilter("");
      return;
    }
    if (intent === "open" || intent === "summary") {
      const row = shownCards.find((card) => card.row.key === focused)?.row;
      if (row === undefined) return focusCard(moveBoardFocus(visible, focused, "down"));
      if (intent === "open") return actions.open(row);
      const opening = previewKey !== row.key;
      setPreviewKey(opening ? row.key : null);
      // Away from the screen the summary is heard, not read.
      if (opening) actionsFor(row).readAloud?.(row);
      return;
    }
    setPreviewKey(null);
    focusCard(moveBoardFocus(visible, focused, intent));
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- claims the board's own keys and the controller's commands from the window while the board is on screen
  useEffect(() => {
    const pad =
      (intent: Parameters<typeof onPad>[0]): CommandHandler =>
      (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat || (intent !== "open" && intent !== "summary")) onPad(intent);
      };
    return registerCommands(
      {
        "thread.previous": pad("up"),
        "thread.next": pad("down"),
        "navigation.back": pad("left"),
        "navigation.forward": pad("right"),
        "request.accept": pad("open"),
        "request.decline": pad("back"),
        "thread.readStatus": pad("summary"),
      },
      {
        // Ahead of the sidebar, which would move between threads instead of cards.
        capture: true,
        when: (event) =>
          !isCommandPaletteOpen() &&
          !isTyping(event.target) &&
          !(event.target instanceof Element && event.target.closest('[role="dialog"]') !== null),
        onKeyDown: (event) => onKey(event),
      },
    );
  }, []);

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div
        ref={surfaceRef}
        className={cn(
          "relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background",
          SCENE_SURFACE[scene],
        )}
      >
        <GlyphField
          scene={scene}
          activity={Math.max(0.15, working / Math.max(1, rows.length))}
          mood={fleetMood(waiting, working)}
          celebrations={count("review")}
          className="opacity-50"
        />
        <WorkspacePageHeader
          electron={isElectron}
          className="relative border-b border-border bg-background/85"
        >
          <span className="text-sm font-medium text-foreground">
            <T>Board</T>
          </span>
          {waiting === 0 ? null : (
            <span className="ml-3 flex shrink-0 items-center gap-1.5 text-sm font-medium text-warning">
              <HandIcon aria-hidden className="size-4" />
              {gt`${String(waiting)} waiting on you`}
            </span>
          )}
          <div className="ml-auto flex items-center gap-1.5">
            <Select
              value={view}
              onValueChange={(value) => {
                if (value) void updateClientSettings({ boardView: value });
              }}
            >
              <SelectTrigger size="sm" aria-label={gt`Board view`} className="w-32">
                <SelectValue>{messages(VIEW_NAMES[view])}</SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                {BoardView.literals.map((option) => (
                  <SelectItem key={option} value={option}>
                    {messages(VIEW_NAMES[option])}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
            <div className="w-48 max-lg:w-32">
              <Input
                ref={filterRef}
                size="sm"
                type="search"
                value={filter}
                aria-label={gt`Filter threads by title`}
                placeholder={gt`Filter threads`}
                onChange={(event) => setFilter(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== "Escape") return;
                  event.preventDefault();
                  setFilter("");
                  event.currentTarget.blur();
                }}
              />
            </div>
            <SceneCycleButton />
          </div>
        </WorkspacePageHeader>

        {statusOnly ? (
          <p className="relative flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border bg-background/85 px-(--workspace-gutter-start) py-1.5 text-xs text-muted-foreground">
            {gt`Threads are sorted by status only. With a Jev key, the board also reads each turn for the kind of work, the area it touches, and whose move it is.`}
            <Button
              size="xs"
              variant="outline"
              onClick={() => void navigate({ to: "/settings/companion", hash: "companion-board" })}
            >
              <T>Add a Jev key</T>
            </Button>
          </p>
        ) : null}

        <ul
          aria-label={gt`Board`}
          className="relative flex min-h-0 flex-1 snap-x snap-mandatory gap-3 overflow-x-auto p-3 min-[900px]:grid min-[900px]:snap-none min-[900px]:auto-cols-[minmax(11rem,22rem)] min-[900px]:grid-flow-col"
        >
          {columns.map((column) => {
            const mark = groupMark(column.group);
            const name = groupName(column.group);
            const shown = column.sections.reduce((sum, entry) => sum + entry.cards.length, 0);
            const headed = column.sections.some((entry) => entry.group !== null);
            const unsortedHere =
              sortedByServer &&
              column.group.kind === "unsorted" &&
              column.sections.some((entry) => entry.cards.some((card) => !card.placedByServer));
            return (
              <li
                key={`${column.group.kind}:${column.group.id}`}
                className="flex min-h-0 w-[82vw] shrink-0 snap-start flex-col gap-2 min-[900px]:w-auto min-[900px]:min-w-0"
              >
                <h2 className="flex shrink-0 items-baseline gap-2 px-1 text-sm font-medium">
                  <span
                    aria-hidden
                    className={cn("w-4 shrink-0 text-center font-mono", mark.className)}
                  >
                    {mark.glyph}
                  </span>
                  <span dir="auto" className="truncate">
                    {name}
                  </span>
                  <span className="font-normal text-muted-foreground tabular-nums">
                    {shown === column.total
                      ? column.total
                      : gt`${String(shown)} of ${String(column.total)}`}
                  </span>
                </h2>
                {unsortedHere ? (
                  <p className="px-1 text-xs text-muted-foreground">
                    {gt`Some of these run on a server that does not sort threads.`}
                  </p>
                ) : null}
                {shown === 0 ? (
                  <p className="px-1 text-sm text-muted-foreground">
                    {column.total === 0 && column.group.kind === "status"
                      ? messages(COLUMN_EMPTY[column.group.id])
                      : gt`No titles match.`}
                  </p>
                ) : (
                  <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-y-contain pb-2">
                    {column.sections.map((entry) => {
                      const sectionName = entry.group === null ? null : groupName(entry.group);
                      const sectionMark = entry.group === null ? null : groupMark(entry.group);
                      return (
                        <section
                          key={entry.group === null ? "rest" : entry.group.id}
                          aria-label={sectionName ?? (headed ? messages(UNSORTED_NAME) : name)}
                          className="flex flex-col gap-2"
                        >
                          {sectionName === null || sectionMark === null ? (
                            // Only a column that has named sections needs a rule before the rest.
                            headed ? (
                              <div aria-hidden className="mx-1 border-t border-border" />
                            ) : null
                          ) : (
                            <h3 className="flex items-baseline gap-2 px-1 text-xs text-muted-foreground">
                              <span
                                aria-hidden
                                className={cn(
                                  "w-4 shrink-0 text-center font-mono",
                                  sectionMark.className,
                                )}
                              >
                                {sectionMark.glyph}
                              </span>
                              {sectionName}
                              <span className="tabular-nums">{entry.cards.length}</span>
                            </h3>
                          )}
                          <ul className="flex flex-col gap-2">
                            {entry.cards.map((card) => (
                              <BoardCard
                                key={card.row.key}
                                row={card.row}
                                projectTitle={projectTitleOf(card.row)}
                                placedByJev={card.placedByJev}
                                urgent={view !== "status" && card.column === "needs_you"}
                                activityName={
                                  card.activity === null || view === "status" || view === "activity"
                                    ? null
                                    : messages(ACTIVITY_NAMES[card.activity])
                                }
                                languages={
                                  view === "language" ? card.languages.slice(1) : card.languages
                                }
                                previewOpen={previewKey === card.row.key}
                                composing={composingKey === card.row.key}
                                onFocus={setFocusedKey}
                                onPreview={(key, open) =>
                                  setPreviewKey((current) =>
                                    open ? key : current === key ? null : current,
                                  )
                                }
                                onCompose={(key, composing) => {
                                  setComposingKey(composing ? key : null);
                                  if (!composing) focusCard(key);
                                }}
                                actions={actionsFor(card.row)}
                              />
                            ))}
                          </ul>
                        </section>
                      );
                    })}
                  </div>
                )}
              </li>
            );
          })}
        </ul>

        {controller === null ? null : (
          <div className="relative flex shrink-0 items-center border-t border-border bg-background/85 px-3 py-2 text-sm text-muted-foreground">
            <ControllerHints
              controller={controller}
              hints={[
                {
                  command: "thread.next",
                  label: gt({ context: "keyboard hint: move focus between cards" })`Move`,
                },
                { command: "request.accept", label: gt({ context: "verb, opens a thread" })`Open` },
                { command: "thread.readStatus", label: gt`Summary` },
                { command: "request.decline", label: gt`Back` },
                { command: "companion.overview" },
              ]}
            />
          </div>
        )}
        {hintDismissed || controller !== null ? null : (
          <p className="relative flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-t border-border bg-background/85 px-3 py-1.5 text-xs text-muted-foreground max-[900px]:hidden">
            <span className="flex items-center gap-1.5">
              <Kbd>↑</Kbd>
              <Kbd>↓</Kbd>
              <Kbd>←</Kbd>
              <Kbd>→</Kbd>
              {gt({ context: "keyboard hint: move focus between cards" })`Move`}
            </span>
            <span className="flex items-center gap-1.5">
              <Kbd>Enter</Kbd>
              {gt({ context: "verb, opens a thread" })`Open`}
            </span>
            <span className="flex items-center gap-1.5">
              <Kbd>Space</Kbd>
              {gt`Summary`}
            </span>
            <span className="flex items-center gap-1.5">
              <Kbd>M</Kbd>
              {gt({ context: "verb, write to a thread" })`Message`}
            </span>
            <span className="flex items-center gap-1.5">
              <Kbd>/</Kbd>
              {gt({ context: "verb, narrow a list" })`Filter`}
            </span>
            <span>{gt`Right-click a card for more.`}</span>
            <span className="ml-auto">
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={gt`Hide keyboard hints`}
                title={gt`Hide keyboard hints`}
                onClick={() => setHintDismissed(true)}
              >
                <XIcon />
              </Button>
            </span>
          </p>
        )}
      </div>
    </SidebarInset>
  );
}
