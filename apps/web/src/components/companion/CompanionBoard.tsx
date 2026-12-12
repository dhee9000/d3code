import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { THREAD_STATUS_TEXT } from "@t3tools/client-runtime/state/thread-activity-announcement";
import {
  hasUnseenCompletion,
  resolveThreadListStatus,
  type ThreadListStatus,
} from "@t3tools/client-runtime/state/thread-status";
import { isShownUnderParent } from "@t3tools/client-runtime/state/threads";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { GamepadBinding, KeybindingCommand } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { msg, T, useGT, useMessages } from "gt-react";
import {
  ActivityIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  FolderIcon,
  HandIcon,
  LayoutGridIcon,
  MaximizeIcon,
  type LucideIcon,
  MicIcon,
  PencilLineIcon,
  TriangleAlertIcon,
  Volume2Icon,
  XIcon,
} from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

import {
  setCompanionMode,
  setCompanionView,
  useCompanionView,
} from "../../companion/companionMode";
import { useComposerDraftStore } from "../../composerDraftStore";
import { getConnectedGamepadIds, subscribeGamepadConnections } from "../../gamepad/gamepadInput";
import {
  type GamepadProfile,
  gamepadBindingKey,
  gamepadBindingsFor,
  gamepadProfileFor,
} from "../../gamepad/gamepadProfiles";
import { useClientSettings } from "../../hooks/useSettings";
import { useShownThreadRouteTarget } from "../../hooks/useShownThreadRouteTarget";
import type { MessageResolver } from "../../i18n/messages";
import { getLastSpoken, subscribeLastSpoken } from "../../speech/speechOutput";
import { useVoiceTranscriptionDestination } from "../../speech/useEnvironmentSpeechInput";
import {
  useRetainedVoiceInputSession,
  useVoiceInputSessionSnapshot,
} from "../../speech/voiceInputSession";
import { useDelegatedUnderParent, useProjects, useVisibleThreadShells } from "../../state/entities";
import { buildThreadRouteParams } from "../../threadRoutes";
import { cn } from "~/lib/utils";
import { GamepadGlyph } from "./GamepadGlyph";
import { Button } from "../ui/button";
import { commandLabel } from "../settings/KeybindingsSettings.logic";

type BoardTone = "attention" | "working" | "done" | "failed" | "quiet";

const MAX_OTHER_THREADS = 6;
const MAX_OVERVIEW_THREADS = 12;

const TONE_RANK: Readonly<Record<BoardTone, number>> = {
  attention: 0,
  failed: 1,
  working: 2,
  done: 3,
  quiet: 4,
};

const TONE_TEXT: Readonly<Record<BoardTone, string>> = {
  attention: "text-warning",
  failed: "text-destructive",
  working: "text-info",
  done: "text-success",
  quiet: "text-muted-foreground",
};

const TONE_PLATE: Readonly<Record<BoardTone, string>> = {
  attention: "bg-warning/12 text-warning",
  failed: "bg-destructive/12 text-destructive",
  working: "bg-info/12 text-info",
  done: "bg-success/12 text-success",
  quiet: "bg-muted text-muted-foreground",
};

const TONE_RAIL: Readonly<Record<BoardTone, string>> = {
  attention: "bg-warning",
  failed: "bg-destructive",
  working: "bg-info",
  done: "bg-success",
  quiet: "bg-border",
};

const TONE_ICON: Readonly<Record<BoardTone, LucideIcon>> = {
  attention: HandIcon,
  failed: TriangleAlertIcon,
  working: ActivityIcon,
  done: CircleCheckIcon,
  quiet: CircleDashedIcon,
};

const STATUS_LABELS: Partial<Record<ThreadListStatus, string>> = {
  approval: THREAD_STATUS_TEXT.approval,
  input: THREAD_STATUS_TEXT.input,
  request: msg("Guest is waiting"),
  preparing: THREAD_STATUS_TEXT.working,
  working: THREAD_STATUS_TEXT.working,
  failed: THREAD_STATUS_TEXT.failed,
  limited: msg("Out of usage"),
  connecting: msg("Connecting"),
  reconnecting: msg("Reconnecting"),
  offline: msg("Offline"),
};

// A legend read at a glance wants one word, not the settings page's full command name.
const SHORT_COMMAND_LABELS: Partial<Record<KeybindingCommand, string>> = {
  "request.accept": msg("Accept"),
  "request.decline": msg("Decline"),
  "composer.dictation": msg("Talk"),
  "composer.send": msg("Send"),
  "composer.sendAndNextThread": msg("Send and next"),
  "chat.new": msg("New thread"),
  "thread.readStatus": msg("Status"),
  "thread.previousAttention": msg("Previous waiting"),
  "thread.nextAttention": msg("Next waiting"),
  "thread.previous": msg("Previous thread"),
  "thread.next": msg("Next thread"),
  "thread.stop": msg("Stop"),
  "navigation.back": msg("Back"),
  "navigation.forward": msg("Forward"),
  "announce.toggle": msg("Announcements"),
  "companion.toggle": msg("Exit"),
  "companion.overview": msg("All threads"),
  "commandPalette.toggle": msg("Commands"),
};

function shortCommandLabel(command: KeybindingCommand, messages: MessageResolver): string {
  const label = SHORT_COMMAND_LABELS[command];
  return label === undefined ? commandLabel(command, messages) : messages(label);
}

interface BoardState {
  readonly tone: BoardTone;
  readonly label: string;
  readonly Icon: LucideIcon;
}

function boardState(thread: EnvironmentThreadShell, messages: MessageResolver): BoardState {
  const state = (tone: BoardTone, label: string, Icon = TONE_ICON[tone]): BoardState => ({
    tone,
    label,
    Icon,
  });
  const status = resolveThreadListStatus(thread);
  const label = STATUS_LABELS[status];
  if (status === "approval" || status === "input" || status === "request") {
    return state("attention", messages(label ?? THREAD_STATUS_TEXT.input));
  }
  if (status === "failed" || status === "limited") {
    return state("failed", messages(label ?? THREAD_STATUS_TEXT.failed));
  }
  if (status === "preparing" || status === "working") {
    return state("working", messages(THREAD_STATUS_TEXT.working));
  }
  // Waiting on a child thread is still this turn.
  if (status === "waiting" && thread.runtime?.status === "running") {
    return state("working", messages(THREAD_STATUS_TEXT.working));
  }
  if (label !== undefined) return state("quiet", messages(label));
  if (thread.latestRun?.status === "failed") {
    return state("failed", messages(THREAD_STATUS_TEXT.failed));
  }
  if (thread.latestRun?.status === "completed") {
    return state(
      hasUnseenCompletion(thread) ? "done" : "quiet",
      messages(THREAD_STATUS_TEXT.done),
      CircleCheckIcon,
    );
  }
  return state("quiet", messages(msg("Idle")));
}

interface Controller {
  readonly profile: GamepadProfile | null;
  readonly bindings: ReadonlyArray<GamepadBinding>;
}

function useController(): Controller | null {
  const connected = useSyncExternalStore(
    subscribeGamepadConnections,
    getConnectedGamepadIds,
    getConnectedGamepadIds,
  );
  const settings = useClientSettings((current) => ({
    gamepadEnabled: current.gamepadEnabled,
    gamepadBindings: current.gamepadBindings,
    gamepadProfileBindings: current.gamepadProfileBindings,
    gamepadProfile: current.gamepadProfile,
  }));
  const gamepadId = connected[0];
  if (gamepadId === undefined || !settings.gamepadEnabled) return null;
  const profile = gamepadProfileFor(gamepadId, settings.gamepadProfile);
  return { profile, bindings: gamepadBindingsFor(settings, profile) };
}

/** The button to press for a command, with what it does: the next step, spelled out. */
function ControllerHint({
  controller,
  command,
  label,
}: {
  controller: Controller | null;
  command: KeybindingCommand;
  label: string;
}) {
  const binding = controller?.bindings.find((candidate) => candidate.press === command);
  if (controller === null || binding === undefined) return null;
  return (
    <span className="flex shrink-0 items-center gap-2 text-lg text-foreground">
      <GamepadGlyph binding={binding} profile={controller.profile} />
      {label}
    </span>
  );
}

function ControllerLegend({ controller }: { controller: Controller | null }) {
  const gt = useGT();
  const messages = useMessages();
  if (controller === null) return null;
  // A command bound twice, as on a D-pad and a stick, is listed once.
  const bindings = controller.bindings.filter(
    (binding, index, all) =>
      all.findIndex(
        (candidate) => candidate.press === binding.press && candidate.hold === binding.hold,
      ) === index,
  );
  return (
    <ul className="grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-x-6 gap-y-3 border-t border-border pt-5 text-base">
      {bindings.map((binding) =>
        binding.press === undefined ? null : (
          <li key={gamepadBindingKey(binding)} className="flex items-center gap-3">
            <GamepadGlyph binding={binding} profile={controller.profile} />
            <span className="min-w-0 leading-tight">
              <span className="block">{shortCommandLabel(binding.press, messages)}</span>
              {binding.hold === undefined ? null : (
                <span className="block text-sm text-muted-foreground">
                  {gt`Hold: ${shortCommandLabel(binding.hold, messages)}`}
                </span>
              )}
            </span>
          </li>
        ),
      )}
    </ul>
  );
}

/** The open thread and the others that want you, sized to be read from across a room. */
export function CompanionBoard() {
  const gt = useGT();
  const messages = useMessages();
  const navigate = useNavigate();
  const view = useCompanionView();
  const controller = useController();
  const { shownTarget } = useShownThreadRouteTarget();
  const shells = useVisibleThreadShells();
  const delegatedUnderParent = useDelegatedUnderParent();
  const projects = useProjects();
  const spoken = useSyncExternalStore(subscribeLastSpoken, getLastSpoken, getLastSpoken);
  const voiceSession = useRetainedVoiceInputSession(useVoiceTranscriptionDestination());
  const voicePhase = useVoiceInputSessionSnapshot(voiceSession).state.phase;

  const activeRef = shownTarget?.kind === "server" ? shownTarget.threadRef : null;
  const activeKey = activeRef === null ? null : scopedThreadKey(activeRef);
  const draftTarget =
    shownTarget === null
      ? null
      : shownTarget.kind === "server"
        ? shownTarget.threadRef
        : shownTarget.draftId;
  const draftPrompt = useComposerDraftStore((store) =>
    draftTarget === null ? "" : (store.getComposerDraft(draftTarget)?.prompt ?? ""),
  ).trim();

  // What was said about one thread should not sit under the next one.
  const [caption, setCaption] = useState({ key: activeKey, hiddenId: spoken.id });
  if (caption.key !== activeKey) setCaption({ key: activeKey, hiddenId: spoken.id });
  const captionText = spoken.id === caption.hiddenId ? "" : spoken.text;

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
    .map((thread) => ({
      thread,
      key: scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
      ...boardState(thread, messages),
    }));
  const active = rows.find((row) => row.key === activeKey) ?? null;
  const open = rows
    .filter((row) => row.thread.settledOverride !== "settled")
    .toSorted(
      (left, right) =>
        TONE_RANK[left.tone] - TONE_RANK[right.tone] ||
        right.thread.updatedAt.localeCompare(left.thread.updatedAt),
    );
  const others = open.filter((row) => row.key !== activeKey && row.tone !== "quiet");
  const projectTitleOf = (thread: EnvironmentThreadShell) =>
    projects.find(
      (project) =>
        project.environmentId === thread.environmentId && project.id === thread.projectId,
    )?.title ?? null;
  const openThread = (thread: EnvironmentThreadShell) =>
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id)),
    });
  const waiting = rows.filter((row) => row.tone === "attention").length;
  const working = rows.filter((row) => row.tone === "working").length;
  const projectTitle = active === null ? null : projectTitleOf(active.thread);
  const listening = voicePhase === "preparing" || voicePhase === "recording";
  const transcribing = voicePhase === "transcribing" || voicePhase === "post-processing";

  const tone = active?.tone ?? "quiet";
  const ActiveIcon = active?.Icon ?? CircleDashedIcon;

  // In the page body, because the app shell's own layers would otherwise sit above it.
  return createPortal(
    <div
      role="region"
      aria-label={gt`Companion view`}
      className="fixed inset-0 z-50 flex flex-col gap-8 overflow-hidden bg-background py-6 pr-6 pl-9 text-foreground sm:py-10 sm:pr-10 sm:pl-14"
    >
      <span
        aria-hidden
        className={cn(
          "absolute inset-y-0 left-0 w-2 motion-safe:transition-colors motion-safe:duration-500",
          TONE_RAIL[tone],
        )}
      />

      <header className="flex items-center justify-between gap-4 [-webkit-app-region:drag]">
        <div className="flex flex-wrap items-center gap-2 text-lg font-medium">
          {waiting === 0 ? null : (
            <span className="flex items-center gap-2 rounded-full bg-warning/12 px-3.5 py-1 text-warning">
              <HandIcon aria-hidden className="size-4.5" />
              {gt`${String(waiting)} waiting on you`}
            </span>
          )}
          {working === 0 ? null : (
            <span className="flex items-center gap-2 rounded-full bg-info/12 px-3.5 py-1 text-info">
              <ActivityIcon aria-hidden className="size-4.5" />
              {gt`${String(working)} working`}
            </span>
          )}
          {waiting === 0 && working === 0 ? (
            <span className="flex items-center gap-2 font-normal text-muted-foreground">
              <CircleCheckIcon aria-hidden className="size-4.5" />
              {gt`Nothing needs you`}
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-1 [-webkit-app-region:no-drag]">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setCompanionView(view === "overview" ? "thread" : "overview")}
          >
            {view === "overview" ? <MaximizeIcon /> : <LayoutGridIcon />}
            {view === "overview" ? gt`Open thread` : gt`All threads`}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setCompanionMode(false)}>
            <XIcon />
            <T>Exit companion view</T>
          </Button>
        </div>
      </header>

      {view === "overview" ? (
        <ul
          key="overview"
          className="grid min-h-0 flex-1 auto-rows-min grid-cols-1 content-start gap-2 overflow-hidden motion-safe:animate-step-in lg:grid-cols-2"
        >
          {open.length === 0 ? (
            <li className="text-2xl text-muted-foreground">{gt`No open threads.`}</li>
          ) : null}
          {open.slice(0, MAX_OVERVIEW_THREADS).map((row) => (
            <li key={row.key}>
              <button
                type="button"
                aria-current={row.key === activeKey ? "true" : undefined}
                className={cn(
                  "flex w-full items-center gap-4 rounded-2xl px-4 py-3 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset motion-safe:transition-colors",
                  row.key === activeKey
                    ? "bg-accent ring-2 ring-foreground/30 ring-inset"
                    : "bg-muted/40",
                )}
                onClick={() => {
                  openThread(row.thread);
                  setCompanionView("thread");
                }}
              >
                <span
                  aria-hidden
                  className={cn(
                    "flex size-12 shrink-0 items-center justify-center rounded-xl",
                    TONE_PLATE[row.tone],
                  )}
                >
                  <row.Icon
                    className={cn(
                      "size-6",
                      row.tone === "working" && "motion-safe:animate-status-pulse",
                    )}
                  />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-2xl font-medium">{row.thread.title}</span>
                  <span className="block truncate text-base text-muted-foreground">
                    {projectTitleOf(row.thread)}
                  </span>
                </span>
                <span className={cn("shrink-0 text-xl font-medium", TONE_TEXT[row.tone])}>
                  {row.label}
                </span>
              </button>
            </li>
          ))}
          {open.length > MAX_OVERVIEW_THREADS ? (
            <li className="px-4 text-lg text-muted-foreground lg:col-span-2">
              {gt`and ${String(open.length - MAX_OVERVIEW_THREADS)} more`}
            </li>
          ) : null}
        </ul>
      ) : (
        <>
          <section className="flex min-h-0 flex-col gap-5" aria-live="polite">
            <div className="flex flex-col gap-2">
              {projectTitle === null ? null : (
                <p className="flex items-center gap-2 truncate text-xl text-muted-foreground">
                  <FolderIcon aria-hidden className="size-5 shrink-0" />
                  {projectTitle}
                </p>
              )}
              <h1 className="line-clamp-2 text-4xl leading-tight font-semibold tracking-tight text-balance sm:text-6xl">
                {active?.thread.title ??
                  (shownTarget?.kind === "draft" ? gt`New thread` : gt`No thread open`)}
              </h1>
            </div>
            {active === null ? null : (
              <p
                key={`${active.tone}:${active.label}`}
                className={cn(
                  "flex items-center gap-5 text-3xl font-medium motion-safe:animate-step-in sm:text-5xl",
                  TONE_TEXT[active.tone],
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    "flex size-14 shrink-0 items-center justify-center rounded-2xl sm:size-18",
                    TONE_PLATE[active.tone],
                  )}
                >
                  <ActiveIcon
                    className={cn(
                      "size-7 sm:size-9",
                      active.tone === "working" && "motion-safe:animate-status-pulse",
                    )}
                  />
                </span>
                {active.label}
              </p>
            )}
            {listening || transcribing ? (
              <p className="flex flex-wrap items-center gap-x-6 gap-y-2 text-2xl text-info motion-safe:animate-step-in sm:text-3xl">
                <span className="flex items-center gap-3">
                  <MicIcon aria-hidden className="size-7 shrink-0" />
                  {listening ? gt`Listening…` : gt`Writing it down…`}
                </span>
                {listening ? (
                  <ControllerHint
                    controller={controller}
                    command="composer.dictation"
                    label={gt`Finish`}
                  />
                ) : null}
              </p>
            ) : null}
            {draftPrompt === "" ? null : (
              <div className="flex max-w-5xl items-start gap-3 rounded-2xl bg-muted/60 px-5 py-4 motion-safe:animate-step-in">
                <PencilLineIcon
                  aria-hidden
                  className="mt-1.5 size-6 shrink-0 text-muted-foreground"
                />
                <div className="min-w-0">
                  <p className="line-clamp-4 text-2xl sm:text-3xl">{draftPrompt}</p>
                  <p className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-2 text-base text-muted-foreground">
                    {gt`Not sent yet`}
                    <ControllerHint
                      controller={controller}
                      command="composer.send"
                      label={gt`Send`}
                    />
                  </p>
                </div>
              </div>
            )}
            {captionText === "" ? null : (
              <p
                key={spoken.id}
                className="flex max-w-5xl items-start gap-3 text-2xl text-muted-foreground motion-safe:animate-step-in sm:text-3xl"
              >
                <Volume2Icon aria-hidden className="mt-1 size-7 shrink-0" />
                <span className="line-clamp-4">{captionText}</span>
              </p>
            )}
          </section>

          <ul className="flex min-h-0 flex-1 flex-col gap-1 overflow-hidden">
            {others.slice(0, MAX_OTHER_THREADS).map((row) => (
              <li key={row.key}>
                <button
                  type="button"
                  className="-mx-3 flex w-[calc(100%+1.5rem)] items-center gap-4 rounded-xl px-3 py-2 text-left text-2xl outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset motion-safe:transition-colors"
                  onClick={() => openThread(row.thread)}
                >
                  <span
                    aria-hidden
                    className={cn(
                      "flex size-9 shrink-0 items-center justify-center rounded-lg",
                      TONE_PLATE[row.tone],
                    )}
                  >
                    <row.Icon className="size-5" />
                  </span>
                  <span className="min-w-0 flex-1 truncate">{row.thread.title}</span>
                  <span className={cn("shrink-0 text-xl", TONE_TEXT[row.tone])}>{row.label}</span>
                </button>
              </li>
            ))}
            {others.length > MAX_OTHER_THREADS ? (
              <li className="text-lg text-muted-foreground">
                {gt`and ${String(others.length - MAX_OTHER_THREADS)} more`}
              </li>
            ) : null}
          </ul>
        </>
      )}

      <ControllerLegend controller={controller} />
    </div>,
    document.body,
  );
}
