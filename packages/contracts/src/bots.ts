import * as Schema from "effect/Schema";

import { BotId, ProjectId, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";

export const BOT_NAME_MAX_LENGTH = 60;
/** Identity and memory ride along on every turn, so each is kept to a few screens of text. */
export const BOT_DOCUMENT_MAX_LENGTH = 12_000;

const BotName = TrimmedNonEmptyString.check(Schema.isMaxLength(BOT_NAME_MAX_LENGTH));
const BotDocument = Schema.String.check(Schema.isMaxLength(BOT_DOCUMENT_MAX_LENGTH));

/**
 * A named agent persona with its own instructions and memory. It works in one project and talks
 * through one long-lived thread, its main chat.
 */
export const Bot = Schema.Struct({
  id: BotId,
  name: BotName,
  description: Schema.String,
  projectId: ProjectId,
  /** Null until the main chat is first opened, and again if that thread is gone. */
  mainThreadId: Schema.NullOr(ThreadId),
  /** Who the bot is and how it works. Sent with every turn of its threads. */
  identity: BotDocument,
  /** What the bot has learned. The bot rewrites it; the owner can edit it too. */
  memory: BotDocument,
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
export type Bot = typeof Bot.Type;

export const BotListResult = Schema.Struct({ bots: Schema.Array(Bot) });
export type BotListResult = typeof BotListResult.Type;

/** Creates a bot when `id` is absent; otherwise replaces only the fields that are present. */
export const BotSaveInput = Schema.Struct({
  id: Schema.optionalKey(BotId),
  name: Schema.optionalKey(BotName),
  description: Schema.optionalKey(Schema.String),
  projectId: Schema.optionalKey(ProjectId),
  identity: Schema.optionalKey(BotDocument),
  memory: Schema.optionalKey(BotDocument),
});
export type BotSaveInput = typeof BotSaveInput.Type;

export const BotIdInput = Schema.Struct({ id: BotId });
export type BotIdInput = typeof BotIdInput.Type;

export const BotOpenChatInput = Schema.Struct({
  id: BotId,
  /** The model a new thread would get on this client, for when no default model is configured. */
  fallbackModelSelection: Schema.optionalKey(ModelSelection),
});
export type BotOpenChatInput = typeof BotOpenChatInput.Type;

export const BotOpenChatResult = Schema.Struct({
  threadId: ThreadId,
  /** True when this call started the thread. */
  created: Schema.Boolean,
});
export type BotOpenChatResult = typeof BotOpenChatResult.Type;

export class BotError extends Schema.TaggedError<BotError>()("BotError", {
  reason: Schema.Literals(["not_found", "invalid", "storage", "launch"]),
  message: Schema.String,
}) {}
