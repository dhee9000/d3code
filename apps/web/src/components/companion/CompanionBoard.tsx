import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { isShownUnderParent } from "@t3tools/client-runtime/state/threads";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { T, useGT, useMessages } from "gt-react";
import {
  ActivityIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  FolderIcon,
  HandIcon,
  LayoutGridIcon,
  MaximizeIcon,
  MicIcon,
  PencilLineIcon,
  Volume2Icon,
  XIcon,
} from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "@tanstack/react-router";

import {
  setCompanionMode,
  setCompanionView,
  useCompanionView,
} from "../../companion/companionMode";
import { useThreadStatusLine } from "../../companion/threadStatusLine";
import { useComposerDraftStore } from "../../composerDraftStore";
import { useShownThreadRouteTarget } from "../../hooks/useShownThreadRouteTarget";
import { getLastSpoken, subscribeLastSpoken } from "../../speech/speechOutput";
import { useVoiceTranscriptionDestination } from "../../speech/useEnvironmentSpeechInput";
import {
  useRetainedVoiceInputSession,
  useVoiceInputSessionSnapshot,
} from "../../speech/voiceInputSession";
import { useDelegatedUnderParent, useProjects, useVisibleThreadShells } from "../../state/entities";
import { buildThreadRouteParams } from "../../threadRoutes";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { boardRow, TONE_PLATE, TONE_RAIL, TONE_RANK, TONE_TEXT } from "./boardState";
import { CompanionOverview } from "./CompanionOverview";
import {
  ControllerGuide,
  type ControllerGuideHint,
  ControllerHint,
  useController,
} from "./ControllerGuide";

const MAX_OTHER_THREADS = 4;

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
    .map((thread) => boardRow(thread, messages));
  const active = rows.find((row) => row.key === activeKey) ?? null;
  const statusLine = useThreadStatusLine(active?.thread ?? null);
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

  const tone = view === "overview" ? "quiet" : (active?.tone ?? "quiet");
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

  // In the page body, because the app shell's own layers would otherwise sit above it.
  return createPortal(
    <div
      role="region"
      aria-label={gt`Companion view`}
      className={cn(
        "fixed inset-0 z-50 flex flex-col gap-6 overflow-hidden bg-background pt-6 pr-6 pl-9 text-foreground sm:gap-8 sm:pt-10 sm:pr-10 sm:pl-14",
        controller === null ? "pb-6 sm:pb-10" : "pb-18",
      )}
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
        <CompanionOverview
          rows={open}
          activeKey={activeKey}
          projectTitleOf={(row) => projectTitleOf(row.thread)}
          onOpen={(row) => {
            openThread(row.thread);
            setCompanionView("thread");
          }}
        />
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
                  <ActiveIcon className="size-7 sm:size-9" />
                </span>
                {active.label}
              </p>
            )}
            {statusLine === null ? null : (
              <p className="line-clamp-3 max-w-5xl text-2xl leading-snug text-muted-foreground sm:text-3xl">
                {statusLine}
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

      <ControllerGuide controller={controller} hints={hints} />
    </div>,
    document.body,
  );
}
