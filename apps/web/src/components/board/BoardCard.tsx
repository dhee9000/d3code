import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { useGT } from "gt-react";
import {
  ArrowUpRightIcon,
  CircleCheckIcon,
  EllipsisIcon,
  FolderIcon,
  MessageSquareIcon,
  RotateCcwIcon,
  SendIcon,
  Volume2Icon,
} from "lucide-react";
import { useState } from "react";

import { contextMenuSourceOf } from "../../contextMenuSource";
import { readLocalApi } from "../../localApi";
import { useThreadStatusLine } from "../../companion/threadStatusLine";
import { useRelativeTimeState } from "../../hooks/useRelativeTimeState";
import { useEnvironmentScope } from "../../state/session";
import { cn } from "~/lib/utils";
import { type BoardRow, TONE_TEXT } from "../companion/boardState";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { PreviewCard, PreviewCardPopup, PreviewCardTrigger } from "../ui/preview-card";

const MAX_LANGUAGE_TAGS = 2;

export interface BoardCardActions {
  readonly open: (row: BoardRow) => void;
  /** Resolves to whether the message reached the thread. */
  readonly send: (row: BoardRow, text: string) => Promise<boolean>;
  readonly settle: (row: BoardRow, settled: boolean) => void;
  /** Absent where the thread's server writes no summaries or this browser cannot speak. */
  readonly readAloud: ((row: BoardRow) => void) | null;
}

/** Mounted only while the preview is open: holding a summary open costs the server a model call. */
function BoardCardPreview({ row }: { readonly row: BoardRow }) {
  const gt = useGT();
  const status = useThreadStatusLine(row.thread);
  const failure = row.tone === "failed" ? (row.thread.runtime?.lastError ?? null) : null;
  const text = status.line ?? failure;
  return (
    <div className="flex w-80 max-w-full flex-col gap-2 p-4 text-sm">
      <p className={cn("flex items-center gap-1.5 font-medium", TONE_TEXT[row.tone])}>
        <row.Icon aria-hidden className="size-4" />
        {row.label}
      </p>
      {status.pendingRequest === null ? null : (
        <p
          dir="auto"
          className="line-clamp-6 rounded-md border border-warning/50 bg-warning/8 px-2.5 py-1.5 whitespace-pre-line"
        >
          {status.pendingRequest}
        </p>
      )}
      <p dir="auto" className={cn("leading-relaxed", text === null && "text-muted-foreground")}>
        {text ?? gt`No summary yet.`}
      </p>
    </div>
  );
}

function BoardCardComposer({
  row,
  send,
  onDone,
}: {
  readonly row: BoardRow;
  readonly send: BoardCardActions["send"];
  readonly onDone: (sent: boolean) => void;
}) {
  const gt = useGT();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    const message = text.trim();
    if (message === "" || busy) return;
    setBusy(true);
    const sent = await send(row, message);
    setBusy(false);
    if (sent) onDone(true);
  };
  return (
    <form
      className="flex items-center gap-1.5 px-3 pb-3"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="min-w-0 flex-1">
        <Input
          autoFocus
          size="sm"
          value={text}
          disabled={busy}
          aria-label={gt`Message to ${{ thread: row.thread.title }}`}
          placeholder={gt`Message this thread`}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            event.stopPropagation();
            onDone(false);
          }}
        />
      </div>
      <Button
        type="submit"
        size="icon-sm"
        variant="outline"
        disabled={busy || text.trim() === ""}
        aria-label={gt`Send message`}
      >
        <SendIcon />
      </Button>
    </form>
  );
}

/** One thread on the board. Its column is decided elsewhere; the card only says where it sits. */
export function BoardCard({
  row,
  projectTitle,
  placedByJev,
  urgent,
  activityName,
  languages,
  previewOpen,
  composing,
  onFocus,
  onPreview,
  onCompose,
  actions,
}: {
  readonly row: BoardRow;
  readonly projectTitle: string | null;
  readonly placedByJev: boolean;
  /** Marks the card's edge where the column it sits in does not already say it needs you. */
  readonly urgent: boolean;
  /** The kind of work and the languages, each only where the view is not already grouping by it. */
  readonly activityName: string | null;
  readonly languages: ReadonlyArray<string>;
  readonly previewOpen: boolean;
  readonly composing: boolean;
  readonly onFocus: (key: string) => void;
  readonly onPreview: (key: string, open: boolean) => void;
  readonly onCompose: (key: string, composing: boolean) => void;
  readonly actions: BoardCardActions;
}) {
  const gt = useGT();
  const canOperate = useEnvironmentScope(row.thread.environmentId, AuthOrchestrationOperateScope);
  const [menuOpen, setMenuOpen] = useState(false);
  const [sent, setSent] = useState(false);
  const time = useRelativeTimeState(row.thread.updatedAt);
  const settled = row.thread.settledOverride === "settled";
  const { readAloud } = actions;

  return (
    <li
      // Each column is its own list, so a card that changes column mounts anew and drops in once.
      className={cn(
        "group relative overflow-hidden rounded-lg border bg-background/92 motion-safe:animate-step-in",
        urgent ? "border-warning/70" : "border-border",
      )}
      onContextMenu={(event) => {
        const api = readLocalApi();
        if (api === undefined) return;
        event.preventDefault();
        onPreview(row.key, false);
        // The app's own pointer menu: a menu anchored to the card's button closes on this press's release.
        void api.contextMenu
          .show(
            [
              { id: "open", label: gt`Open thread` },
              ...(canOperate
                ? [
                    {
                      id: "message",
                      label: gt({ context: "verb, write to a thread" })`Message`,
                    } as const,
                  ]
                : []),
              ...(readAloud === null
                ? []
                : [{ id: "read-aloud", label: gt`Read summary aloud` } as const]),
              ...(canOperate
                ? [
                    {
                      id: "settle",
                      label: settled ? gt`Reopen` : gt`Mark settled`,
                    } as const,
                  ]
                : []),
            ],
            { x: event.clientX, y: event.clientY },
            contextMenuSourceOf(event),
          )
          .then((clicked) => {
            if (clicked === "open") actions.open(row);
            if (clicked === "message") onCompose(row.key, true);
            if (clicked === "read-aloud") readAloud?.(row);
            if (clicked === "settle") actions.settle(row, !settled);
          })
          .catch(() => undefined);
      }}
    >
      {urgent ? <span aria-hidden className="absolute inset-y-0 left-0 w-1 bg-warning" /> : null}
      <PreviewCard
        open={previewOpen && !menuOpen && !composing}
        onOpenChange={(open) => onPreview(row.key, open)}
      >
        <PreviewCardTrigger
          delay={550}
          closeDelay={80}
          render={
            <button
              type="button"
              data-board-card={row.key}
              className="flex w-full flex-col gap-1.5 rounded-[inherit] p-3 text-left outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-(--scene-accent) focus-visible:ring-inset motion-safe:transition-colors"
              onFocus={() => onFocus(row.key)}
              onClick={() => actions.open(row)}
            />
          }
        >
          <span
            className={cn("flex items-center gap-1.5 text-xs font-medium", TONE_TEXT[row.tone])}
          >
            <row.Icon aria-hidden className="size-3.5" />
            {row.label}
          </span>
          <span dir="auto" className="line-clamp-2 text-sm leading-snug font-medium">
            {row.thread.title}
          </span>
          {activityName === null && languages.length === 0 ? null : (
            <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
              {activityName === null ? null : <span className="truncate">{activityName}</span>}
              {languages.slice(0, MAX_LANGUAGE_TAGS).map((language) => (
                <span
                  key={language}
                  className="shrink-0 rounded-sm border border-border px-1 font-mono text-2xs leading-4"
                >
                  {language}
                </span>
              ))}
              {languages.length > MAX_LANGUAGE_TAGS ? (
                <span className="shrink-0 tabular-nums">
                  +{languages.length - MAX_LANGUAGE_TAGS}
                </span>
              ) : null}
            </span>
          )}
          <span className="flex items-center gap-2 text-xs text-muted-foreground">
            {projectTitle === null ? null : (
              <span className="flex min-w-0 items-center gap-1">
                <FolderIcon aria-hidden className="size-3 shrink-0" />
                <span className="truncate">{projectTitle}</span>
              </span>
            )}
            {placedByJev ? (
              <span className="shrink-0 font-mono text-(--scene-accent)">
                <span aria-hidden>✦</span>
                <span className="sr-only">{gt`Placed by Jev`}</span>
              </span>
            ) : null}
            {time.status === "relative" ? (
              <span className="ml-auto shrink-0 tabular-nums">{time.label}</span>
            ) : null}
          </span>
        </PreviewCardTrigger>
        <PreviewCardPopup side="right" align="start">
          <BoardCardPreview row={row} />
        </PreviewCardPopup>
      </PreviewCard>

      <div
        className={cn(
          "absolute top-1.5 right-1.5 flex items-center gap-0.5 rounded-md bg-background opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100",
          menuOpen && "opacity-100",
        )}
      >
        {canOperate ? (
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Message this thread`}
            title={gt`Message this thread`}
            onClick={() => onCompose(row.key, !composing)}
          >
            <MessageSquareIcon />
          </Button>
        ) : null}
        <Menu open={menuOpen} onOpenChange={setMenuOpen}>
          <MenuTrigger
            render={<Button size="icon-xs" variant="ghost" aria-label={gt`Thread actions`} />}
          >
            <EllipsisIcon />
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuItem onClick={() => actions.open(row)}>
              <ArrowUpRightIcon />
              {gt`Open thread`}
            </MenuItem>
            {canOperate ? (
              <MenuItem onClick={() => onCompose(row.key, true)}>
                <MessageSquareIcon />
                {gt({ context: "verb, write to a thread" })`Message`}
              </MenuItem>
            ) : null}
            {readAloud === null ? null : (
              <MenuItem onClick={() => readAloud(row)}>
                <Volume2Icon />
                {gt`Read summary aloud`}
              </MenuItem>
            )}
            {canOperate ? (
              <>
                <MenuSeparator />
                <MenuItem onClick={() => actions.settle(row, !settled)}>
                  {settled ? <RotateCcwIcon /> : <CircleCheckIcon />}
                  {settled ? gt`Reopen` : gt`Mark settled`}
                </MenuItem>
              </>
            ) : null}
          </MenuPopup>
        </Menu>
      </div>

      {composing && canOperate ? (
        <BoardCardComposer
          row={row}
          send={actions.send}
          onDone={(delivered) => {
            if (delivered) setSent(true);
            onCompose(row.key, false);
          }}
        />
      ) : sent ? (
        <p role="status" className="px-3 pb-2.5 text-xs text-muted-foreground">
          {gt`Message sent`}
        </p>
      ) : null}
    </li>
  );
}
