import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { THREAD_STATUS_TEXT } from "@t3tools/client-runtime/state/thread-activity-announcement";
import {
  hasUnseenCompletion,
  resolveThreadListStatus,
  type ThreadListStatus,
} from "@t3tools/client-runtime/state/thread-status";
import { msg } from "gt-react";
import {
  ActivityIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  HandIcon,
  type LucideIcon,
  TriangleAlertIcon,
} from "lucide-react";

import type { MessageResolver } from "../../i18n/messages";

export type BoardTone = "attention" | "working" | "done" | "failed" | "quiet";

export const TONE_RANK: Readonly<Record<BoardTone, number>> = {
  attention: 0,
  failed: 1,
  working: 2,
  done: 3,
  quiet: 4,
};

export const TONE_TEXT: Readonly<Record<BoardTone, string>> = {
  attention: "text-warning",
  failed: "text-destructive",
  working: "text-info",
  done: "text-success",
  quiet: "text-muted-foreground",
};

export const TONE_PLATE: Readonly<Record<BoardTone, string>> = {
  attention: "bg-warning/12 text-warning",
  failed: "bg-destructive/12 text-destructive",
  working: "bg-info/12 text-info",
  done: "bg-success/12 text-success",
  quiet: "bg-muted text-muted-foreground",
};

export const TONE_RAIL: Readonly<Record<BoardTone, string>> = {
  attention: "bg-warning",
  failed: "bg-destructive",
  working: "bg-info",
  done: "bg-success",
  quiet: "bg-border",
};

export const TONE_BORDER: Readonly<Record<BoardTone, string>> = {
  attention: "border-warning/70",
  failed: "border-destructive/70",
  working: "border-info/45",
  done: "border-success/45",
  quiet: "border-border",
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

export interface BoardState {
  readonly tone: BoardTone;
  readonly label: string;
  readonly Icon: LucideIcon;
}

export interface BoardRow extends BoardState {
  readonly thread: EnvironmentThreadShell;
  readonly key: string;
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

export function boardRow(thread: EnvironmentThreadShell, messages: MessageResolver): BoardRow {
  return {
    thread,
    key: scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
    ...boardState(thread, messages),
  };
}
