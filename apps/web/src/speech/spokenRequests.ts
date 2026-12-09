import type {
  ThreadPendingApproval,
  ThreadPendingUserInput,
} from "@t3tools/client-runtime/state/thread-requests";
import { msg } from "gt-react";

import { m, type MessageResolver } from "~/i18n/messages";

const APPROVAL_ACTIONS = {
  command: msg("run a command"),
  "file-read": msg("read a file"),
  "file-change": msg("change a file"),
  "mcp-elicitation": msg("answer a tool's request"),
  permission: msg("use a permission"),
} as const;

// Spoken text is linear: a long command or diff is noise after the first line or so.
const MAX_SPOKEN_DETAIL = 240;

function clip(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= MAX_SPOKEN_DETAIL ? flat : `${flat.slice(0, MAX_SPOKEN_DETAIL - 1)}…`;
}

const MAX_SPOKEN_FILES = 3;

/** File names only: a full path read aloud buries the part that identifies the file. */
function spokenFiles(files: ReadonlyArray<string>, resolve: MessageResolver): string {
  const names = [...new Set(files.map((file) => file.split(/[\\/]/).at(-1) ?? file))];
  const shown = names.slice(0, MAX_SPOKEN_FILES).join(", ");
  const rest = names.length - MAX_SPOKEN_FILES;
  return rest > 0
    ? resolve(msg`Files: ${{ files: shown }} and ${{ count: String(rest) }} more.`)
    : resolve(msg`Files: ${{ files: shown }}.`);
}

/**
 * The approval as one would read it to someone who cannot see the screen. `files` are the
 * files the request would change, when the timeline knows them.
 */
export function spokenApproval(
  approval: ThreadPendingApproval,
  resolve: MessageResolver = m,
  files: ReadonlyArray<string> = [],
): string {
  const action = resolve(APPROVAL_ACTIONS[approval.requestKind]);
  const parts = [resolve(msg`The agent wants to ${{ action }}.`)];
  if (approval.pushHooks) parts.push(resolve(msg("It would run this repository's push hooks.")));
  else if (files.length > 0) parts.push(spokenFiles(files, resolve));
  else if (approval.detail) parts.push(clip(approval.detail));
  if (approval.reason) parts.push(resolve(msg`Reason: ${{ reason: clip(approval.reason) }}`));
  return parts.join(" ");
}

/** The open question with its choices, so it can be answered by voice. */
export function spokenUserInput(
  input: ThreadPendingUserInput,
  resolve: MessageResolver = m,
): string {
  return input.questions
    .map((question) => {
      const options = question.options.map((option) => option.label).join(", ");
      return options.length === 0
        ? clip(question.question)
        : resolve(msg`${{ question: clip(question.question) }} Options: ${{ options }}.`);
    })
    .join(" ");
}
