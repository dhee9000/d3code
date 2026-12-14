import * as Schema from "effect/Schema";

import { ProjectId, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";

/**
 * The wire protocol between this server and a companion gadget: a microcontroller with some of a
 * small display, buttons, a light, a vibration motor, a microphone and a speaker. Firmware under
 * `firmware/` implements the same messages in C, so every limit here is a buffer size there.
 */
export const GADGET_PROTOCOL_VERSION = 1;

const GADGET_ROUTE_PREFIX = "/api/gadget";
export const GADGET_SOCKET_PATH = `${GADGET_ROUTE_PREFIX}/ws`;
export const GADGET_PAIR_PATH = `${GADGET_ROUTE_PREFIX}/pair`;
export const GADGET_PAIRING_CODE_PATH = `${GADGET_ROUTE_PREFIX}/pairing-code`;
export const GADGET_LIST_PATH = `${GADGET_ROUTE_PREFIX}/gadgets`;
export const GADGET_UPDATE_PATH = `${GADGET_ROUTE_PREFIX}/gadgets/update`;
export const GADGET_REVOKE_PATH = `${GADGET_ROUTE_PREFIX}/gadgets/revoke`;

/** A text frame never exceeds this, so firmware parses into one fixed buffer. */
export const GADGET_MAX_FRAME_BYTES = 4096;
export const GADGET_MAX_ROWS = 16;
/** A thread with a longer id is left off gadgets; firmware keeps ids in fixed buffers. */
export const GADGET_THREAD_ID_MAX_LENGTH = 64;
export const GADGET_REQUEST_KEY_LENGTH = 12;
export const GADGET_NAME_MAX_LENGTH = 40;
export const GADGET_TITLE_MAX_LENGTH = 48;
export const GADGET_PROJECT_MAX_LENGTH = 24;
export const GADGET_ASK_MAX_LENGTH = 400;
export const GADGET_LINE_MAX_LENGTH = 160;
export const GADGET_TEXT_MAX_LENGTH = 600;
export const GADGET_PAIRING_CODE_LENGTH = 8;
export const GADGET_PAIRING_CODE_TTL_MS = 5 * 60 * 1000;
/** A quiet socket gets a `ping` this often; a gadget drops the link after two go missing. */
export const GADGET_PING_INTERVAL_MS = 20_000;

export const GadgetId = TrimmedNonEmptyString.pipe(Schema.brand("GadgetId"));
export type GadgetId = typeof GadgetId.Type;

const GadgetName = TrimmedNonEmptyString.check(Schema.isMaxLength(GADGET_NAME_MAX_LENGTH));
const ShortText = Schema.String.check(Schema.isMaxLength(64));

/** What a thread is doing, in the few states a light or a colour bar can tell apart. */
export const GadgetPhase = Schema.Literals(["working", "approval", "input", "done", "failed"]);
export type GadgetPhase = typeof GadgetPhase.Type;

export const GadgetDisplay = Schema.Struct({
  w: Schema.Int,
  h: Schema.Int,
  color: Schema.Boolean,
  round: Schema.optionalKey(Schema.Boolean),
});

/** What the gadget has. The server sends nothing a gadget cannot show, play or act on. */
export const GadgetCapabilities = Schema.Struct({
  /** Null for a gadget with no screen. */
  display: Schema.NullOr(GadgetDisplay),
  /** How many threads it wants at once. */
  rows: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: GADGET_MAX_ROWS })),
  led: Schema.Boolean,
  haptic: Schema.Boolean,
  mic: Schema.Boolean,
  speaker: Schema.Boolean,
});
export type GadgetCapabilities = typeof GadgetCapabilities.Type;

export const GadgetHello = Schema.Struct({
  t: Schema.Literal("hello"),
  v: Schema.Int,
  fw: ShortText,
  board: ShortText,
  caps: GadgetCapabilities,
});
export type GadgetHello = typeof GadgetHello.Type;

/** Stands in for a pending request's id, which runs to hundreds of characters. */
export const GadgetRequestKey = Schema.String.check(Schema.isMaxLength(GADGET_REQUEST_KEY_LENGTH));

/** `id` comes back on the matching `ack`. */
const commandFields = { id: Schema.Int, thread: ThreadId } as const;

export const GadgetCommand = Schema.Union([
  /** `request` must be the key the gadget showed, so a stale press cannot approve a newer one. */
  Schema.Struct({ t: Schema.Literal("approve"), ...commandFields, request: GadgetRequestKey }),
  Schema.Struct({ t: Schema.Literal("decline"), ...commandFields, request: GadgetRequestKey }),
  Schema.Struct({ t: Schema.Literal("stop"), ...commandFields }),
  Schema.Struct({
    t: Schema.Literal("send"),
    ...commandFields,
    text: TrimmedNonEmptyString.check(Schema.isMaxLength(GADGET_TEXT_MAX_LENGTH)),
  }),
  /** Asks for a spoken-register status summary; the answer arrives as `summary`. */
  Schema.Struct({ t: Schema.Literal("summarize"), ...commandFields }),
]);
export type GadgetCommand = typeof GadgetCommand.Type;

export const GadgetStatus = Schema.Struct({
  t: Schema.Literal("status"),
  /** Battery percent, absent on a gadget without one. */
  battery: Schema.optionalKey(Schema.Int),
  charging: Schema.optionalKey(Schema.Boolean),
  rssi: Schema.optionalKey(Schema.Int),
});

export const GadgetDeviceMessage = Schema.Union([GadgetHello, GadgetCommand, GadgetStatus]);
export type GadgetDeviceMessage = typeof GadgetDeviceMessage.Type;

export const GadgetThreadRow = Schema.Struct({
  id: ThreadId,
  title: Schema.String,
  project: Schema.String,
  phase: GadgetPhase,
  /** The pending approval or question, present in the `approval` and `input` phases. */
  request: Schema.optionalKey(GadgetRequestKey),
  /** That request in plain words, cut to fit. */
  ask: Schema.optionalKey(Schema.String),
  /** What the thread is doing or last did, in a sentence or two. */
  line: Schema.optionalKey(Schema.String),
  /** Unix seconds of the thread's last change. */
  at: Schema.Int,
});
export type GadgetThreadRow = typeof GadgetThreadRow.Type;

export const GadgetPermissions = Schema.Struct({
  /** Approve and decline requests. */
  respond: Schema.Boolean,
  stop: Schema.Boolean,
  /** Send dictated messages into threads. */
  send: Schema.Boolean,
});
export type GadgetPermissions = typeof GadgetPermissions.Type;

export const GadgetByeReason = Schema.Literals(["version", "revoked", "invalid"]);

export const GadgetServerMessage = Schema.Union([
  /** Starts a session: the gadget forgets its threads, and the current ones follow. */
  Schema.Struct({
    t: Schema.Literal("welcome"),
    v: Schema.Int,
    name: Schema.String,
    /** Unix seconds, for a gadget with no clock of its own. */
    time: Schema.Int,
    /** Minutes east of UTC where the server is, so the gadget can show its owner's local time. */
    offset: Schema.optionalKey(Schema.Int),
    can: GadgetPermissions,
  }),
  /** The last frame before the server closes the socket. `version` means update the firmware. */
  Schema.Struct({
    t: Schema.Literal("bye"),
    reason: GadgetByeReason,
    v: Schema.Int,
  }),
  /** A thread to show or update. One frame per thread keeps every frame inside the buffer. */
  Schema.Struct({ t: Schema.Literal("thread"), row: GadgetThreadRow }),
  Schema.Struct({ t: Schema.Literal("gone"), id: ThreadId }),
  Schema.Struct({
    t: Schema.Literal("ack"),
    id: Schema.Int,
    ok: Schema.Boolean,
    error: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({ t: Schema.Literal("summary"), thread: ThreadId, text: Schema.String }),
  /** Sent on a quiet socket so the gadget can tell a silent server from a dead link. */
  Schema.Struct({ t: Schema.Literal("ping") }),
]);
export type GadgetServerMessage = typeof GadgetServerMessage.Type;

/** A paired gadget as its owner sees it in Settings. The token never leaves the gadget. */
export const Gadget = Schema.Struct({
  id: GadgetId,
  name: GadgetName,
  permissions: GadgetPermissions,
  /** Empty follows every project. */
  projectIds: Schema.Array(ProjectId),
  createdAt: Schema.String,
  lastSeenAt: Schema.NullOr(Schema.String),
  board: Schema.NullOr(ShortText),
  firmware: Schema.NullOr(ShortText),
  connected: Schema.Boolean,
  battery: Schema.NullOr(Schema.Int),
});
export type Gadget = typeof Gadget.Type;

export const GadgetListResult = Schema.Struct({ gadgets: Schema.Array(Gadget) });
export type GadgetListResult = typeof GadgetListResult.Type;

export const GadgetPairingCode = Schema.Struct({
  code: Schema.String,
  expiresAt: Schema.String,
});
export type GadgetPairingCode = typeof GadgetPairingCode.Type;

export const GadgetPairRequest = Schema.Struct({
  code: Schema.String.check(Schema.isMaxLength(32)),
  name: Schema.optionalKey(GadgetName),
  board: Schema.optionalKey(ShortText),
});
export type GadgetPairRequest = typeof GadgetPairRequest.Type;

export const GadgetPairResult = Schema.Struct({
  id: GadgetId,
  name: Schema.String,
  /** Shown once. The gadget sends it as a bearer token on the socket upgrade. */
  token: Schema.String,
});
export type GadgetPairResult = typeof GadgetPairResult.Type;

export const GadgetUpdateInput = Schema.Struct({
  id: GadgetId,
  name: Schema.optionalKey(GadgetName),
  permissions: Schema.optionalKey(GadgetPermissions),
  projectIds: Schema.optionalKey(Schema.Array(ProjectId)),
});
export type GadgetUpdateInput = typeof GadgetUpdateInput.Type;

export const GadgetIdInput = Schema.Struct({ id: GadgetId });
export type GadgetIdInput = typeof GadgetIdInput.Type;

export class GadgetError extends Schema.TaggedError<GadgetError>()("GadgetError", {
  reason: Schema.Literals(["not_found", "invalid", "storage", "forbidden", "failed"]),
  message: Schema.String,
}) {}
