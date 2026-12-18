import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { isShownUnderParent } from "@t3tools/client-runtime/state/threads";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { useAtomValue } from "@effect/atom-react";
import { part, plural, useGT, useMessages } from "gt-react";
import {
  BotIcon,
  CircleDashedIcon,
  ClockIcon,
  FolderIcon,
  GitBranchIcon,
  MicIcon,
  PencilLineIcon,
  Volume2Icon,
} from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "@tanstack/react-router";

import { setCompanionView, useCompanionView } from "../../companion/companionMode";
import { type ThreadStatusLine, useThreadStatusLine } from "../../companion/threadStatusLine";
import { useComposerDraftStore } from "../../composerDraftStore";
import { useRelativeTimeState } from "../../hooks/useRelativeTimeState";
import { useShownThreadRouteTarget } from "../../hooks/useShownThreadRouteTarget";
import { getLastSpoken, subscribeLastSpoken } from "../../speech/speechOutput";
import { useVoiceTranscriptionDestination } from "../../speech/useEnvironmentSpeechInput";
import {
  useRetainedVoiceInputSession,
  useVoiceInputSessionSnapshot,
} from "../../speech/voiceInputSession";
import { useDelegatedUnderParent, useProjects, useVisibleThreadShells } from "../../state/entities";
import { environmentThreadDetails } from "../../state/threads";
import { buildThreadRouteParams } from "../../threadRoutes";
import { cn } from "~/lib/utils";
import {
  type BoardRow,
  boardRow,
  TONE_BORDER,
  TONE_PLATE,
  TONE_RANK,
  TONE_TEXT,
} from "./boardState";
import { COMPANION_BAR_INSET, CompanionBar } from "./CompanionBar";
import { CompanionDisplayView } from "./CompanionDisplayView";
import { CompanionIdleScreen } from "./CompanionIdleScreen";
import { CompanionOverview } from "./CompanionOverview";
import { GlyphField, SCENE_SURFACE } from "./GlyphField";
import { idleStartHeld } from "./idleArbitration";
import { idleFleet } from "./idleFleet";
import { fleetMood, toneMood } from "./sceneMood";
import { useCompanionScene } from "./ScenePicker";
import { type ControllerGuideHint, ControllerHint, useController } from "./ControllerGuide";
import { useCompanionIdleScreen } from "./useCompanionIdleScreen";

const MAX_OTHER_THREADS = 3;

/** When the thread last changed state, in the words that state calls for. */
function ThreadClock({ row }: { row: BoardRow }) {
  const gt = useGT();
  const { thread, tone } = row;
  const run = thread.latestRun;
  const asked = tone === "attention" ? (thread.pendingUserInputAt ?? null) : null;
  const started = tone === "working" ? (run?.startedAt ?? run?.requestedAt ?? null) : null;
  const finished = tone === "working" ? null : (run?.completedAt ?? null);
  const time = useRelativeTimeState(asked ?? started ?? finished ?? thread.updatedAt);
  if (time.status !== "relative") return null;
  return (
    <span className="flex shrink-0 items-center gap-2">
      <ClockIcon aria-hidden className="size-5" />
      {asked !== null
        ? gt`Asked ${time.label}`
        : started !== null
          ? gt`Started ${time.label}`
          : finished !== null
            ? gt`Finished ${time.label}`
            : gt`Last activity ${time.label}`}
    </span>
  );
}

/**
 * What the open thread is doing, in the most telling words on hand: what it is asking, then the
 * server's running summary, then what the thread's own row says about it.
 */
function ThreadBrief({ row, status }: { row: BoardRow; status: ThreadStatusLine }) {
  const gt = useGT();
  const { thread } = row;
  // The chat underneath already holds this thread's detail; this only reads it.
  const requests = useAtomValue(
    environmentThreadDetails.pendingRequestsAtom(scopeThreadRef(thread.environmentId, thread.id)),
  );
  const approval = requests?.approvals[0];
  const ask =
    requests?.userInputs[0]?.questions[0]?.question ?? approval?.detail ?? approval?.reason ?? null;
  const failure = row.tone === "failed" ? (thread.runtime?.lastError ?? null) : null;
  const goal = thread.goal?.objective ?? null;
  const brief = status.line ?? failure ?? (goal === null ? null : gt`Goal: ${goal}`);
  const subagents = thread.runningSubagentCount ?? 0;
  return (
    <div className="flex max-w-6xl min-w-0 flex-col gap-4">
      {ask === null ? null : (
        <p
          dir="auto"
          className="line-clamp-3 rounded-lg border border-warning/50 bg-warning/8 px-5 py-3 text-2xl leading-snug sm:text-3xl"
        >
          {ask}
        </p>
      )}
      {status.display !== null ? (
        <CompanionDisplayView display={status.display} />
      ) : brief === null ? null : (
        <p dir="auto" className="line-clamp-5 text-2xl leading-snug sm:text-3xl">
          {brief}
        </p>
      )}
      <p className="flex flex-wrap items-center gap-x-7 gap-y-2 text-xl text-muted-foreground sm:text-2xl">
        <ThreadClock row={row} />
        {subagents === 0 ? null : (
          <span className="flex shrink-0 items-center gap-2">
            <BotIcon aria-hidden className="size-5" />
            {gt`${plural(
              { count: subagents },
              {
                one: part`${{ count: subagents }} subagent running`,
                other: part`${{ count: subagents }} subagents running`,
              },
            )}`}
          </span>
        )}
        {thread.branch === null ? null : (
          <span className="flex min-w-0 items-center gap-2">
            <GitBranchIcon aria-hidden className="size-5 shrink-0" />
            <span className="truncate">{thread.branch}</span>
          </span>
        )}
      </p>
    </div>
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
  const { session: voiceSession } = useRetainedVoiceInputSession(
    useVoiceTranscriptionDestination(),
  );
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
    .map((thread) => boardRow(thread, messages));
  const active = rows.find((row) => row.key === activeKey) ?? null;
  const status = useThreadStatusLine(active?.thread ?? null);
  const scene = useCompanionScene();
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
  const finished = rows.filter((row) => row.tone === "done").length;
  const projectTitle = active === null ? null : projectTitleOf(active.thread);
  const listening = voicePhase === "preparing" || voicePhase === "recording";
  const transcribing = voicePhase === "transcribing" || voicePhase === "post-processing";
  const idle = useCompanionIdleScreen({
    held: idleStartHeld({ dictating: listening || transcribing, waiting }),
    alerts: rows
      .filter((row) => row.tone === "attention" || row.tone === "failed")
      .map((row) => row.key),
    controller: controller !== null,
  });

  const ActiveIcon = active?.Icon ?? CircleDashedIcon;
  const hints: ReadonlyArray<ControllerGuideHint> =
    view === "overview"
      ? [
          { command: "thread.next", label: gt`Move` },
          { command: "request.accept", label: gt`Open` },
          { command: "companion.overview", label: gt`Open thread` },
        ]
      : [
          { command: "composer.dictation" },
          { command: "request.accept" },
          { command: "thread.nextAttention" },
          { command: "companion.overview" },
        ];

  const bar = { view, waiting, working, controller, hints };

  // In the page body, because the app shell's own layers would otherwise sit above it.
  return createPortal(
    <div
      role="region"
      aria-label={gt`Companion view`}
      className={cn(
        "fixed inset-0 z-50 overflow-hidden bg-background text-foreground",
        SCENE_SURFACE[scene],
      )}
    >
      <GlyphField
        scene={idle ? "still" : scene}
        activity={Math.max(0.15, working / Math.max(1, open.length))}
        mood={
          view === "overview"
            ? fleetMood(waiting, working)
            : (status.display?.mood ?? toneMood(active?.tone ?? "quiet"))
        }
        celebrations={finished}
        className="opacity-60"
      />
      {view === "overview" ? (
        <CompanionOverview
          rows={open}
          activeKey={activeKey}
          projectTitleOf={(row) => projectTitleOf(row.thread)}
          onOpen={(row) => {
            openThread(row.thread);
            setCompanionView("thread");
          }}
          bar={bar}
        />
      ) : (
        <>
          <CompanionBar {...bar} />
          <div className={cn("relative size-full px-2 pb-2", COMPANION_BAR_INSET)}>
            <div
              className={cn(
                "flex size-full flex-col gap-6 overflow-hidden rounded-lg border bg-muted/30 p-6 motion-safe:transition-colors motion-safe:duration-500 sm:gap-8 sm:p-10",
                TONE_BORDER[active?.tone ?? "quiet"],
              )}
            >
              <section className="flex min-h-0 flex-col gap-5" aria-live="polite">
                <div className="flex flex-col gap-2">
                  {projectTitle === null ? null : (
                    <p className="flex items-center gap-2 truncate text-xl text-muted-foreground">
                      <FolderIcon aria-hidden className="size-5 shrink-0" />
                      {projectTitle}
                    </p>
                  )}
                  <h1 className="line-clamp-2 text-4xl leading-tight font-semibold tracking-tight text-balance sm:text-5xl">
                    {active?.thread.title ??
                      (shownTarget?.kind === "draft" ? gt`New thread` : gt`No thread open`)}
                  </h1>
                </div>
                {active === null ? null : (
                  <p
                    key={`${active.tone}:${active.label}`}
                    className={cn(
                      "flex items-center gap-4 text-3xl font-medium motion-safe:animate-step-in sm:text-4xl",
                      TONE_TEXT[active.tone],
                    )}
                  >
                    <span
                      aria-hidden
                      className={cn(
                        "flex size-12 shrink-0 items-center justify-center rounded-lg sm:size-14",
                        TONE_PLATE[active.tone],
                      )}
                    >
                      <ActiveIcon className="size-6 sm:size-7" />
                    </span>
                    {active.label}
                  </p>
                )}
                {active === null ? null : <ThreadBrief row={active} status={status} />}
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
                  <div className="flex max-w-6xl items-start gap-3 rounded-lg bg-muted px-5 py-4 motion-safe:animate-step-in">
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
                    className="flex max-w-6xl items-start gap-3 text-2xl text-muted-foreground motion-safe:animate-step-in sm:text-3xl"
                  >
                    <Volume2Icon aria-hidden className="mt-1 size-7 shrink-0" />
                    <span className="line-clamp-4">{captionText}</span>
                  </p>
                )}
              </section>

              <ul className="-mx-3 mt-auto flex max-h-[30%] shrink-0 flex-col justify-end gap-1 overflow-hidden">
                {others.slice(0, MAX_OTHER_THREADS).map((row) => (
                  <li key={row.key}>
                    <button
                      type="button"
                      className="flex w-full items-center gap-4 rounded-lg px-3 py-2 text-left text-2xl outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset motion-safe:transition-colors"
                      onClick={() => openThread(row.thread)}
                    >
                      <span
                        aria-hidden
                        className={cn(
                          "flex size-9 shrink-0 items-center justify-center rounded-md",
                          TONE_PLATE[row.tone],
                        )}
                      >
                        <row.Icon className="size-5" />
                      </span>
                      <span className="min-w-0 flex-1 truncate">{row.thread.title}</span>
                      <span className={cn("shrink-0 text-xl", TONE_TEXT[row.tone])}>
                        {row.label}
                      </span>
                    </button>
                  </li>
                ))}
                {others.length > MAX_OTHER_THREADS ? (
                  <li className="px-3 text-lg text-muted-foreground">
                    {gt`and ${String(others.length - MAX_OTHER_THREADS)} more`}
                  </li>
                ) : null}
              </ul>
            </div>
          </div>
        </>
      )}
      {idle ? (
        <CompanionIdleScreen
          fleet={idleFleet(open, waiting, working)}
          controller={controller !== null}
        />
      ) : null}
    </div>,
    document.body,
  );
}
