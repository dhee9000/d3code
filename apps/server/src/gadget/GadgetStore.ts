// oxlint-disable-next-line effecttsgo/node-builtin-import -- Effect's Digest is effectful; hashing a token stays a plain function.
import * as NodeCrypto from "node:crypto";

import { ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  GADGET_DEFAULT_SETTINGS,
  GADGET_PAIRING_CODE_LENGTH,
  GADGET_PAIRING_CODE_TTL_MS,
  GadgetCapabilities,
  GadgetError,
  GadgetId,
  type GadgetPairRequest,
  type GadgetPairResult,
  type GadgetPairingCode,
  GadgetPermissions,
  GadgetSettings,
} from "@t3tools/contracts/gadget";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { fromJsonStringPretty } from "@t3tools/shared/schemaJson";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../config.ts";

/** A paired gadget on disk. Only the hash of its token is kept. */
export const StoredGadget = Schema.Struct({
  id: GadgetId,
  name: Schema.String,
  tokenHash: Schema.String,
  permissions: GadgetPermissions,
  projectIds: Schema.Array(ProjectId),
  createdAt: Schema.String,
  lastSeenAt: Schema.NullOr(Schema.String),
  board: Schema.NullOr(Schema.String),
  firmware: Schema.NullOr(Schema.String),
  // Kept loose: settings written by another version must never make a paired gadget unreadable.
  settings: Schema.optionalKey(Schema.Unknown),
  caps: Schema.optionalKey(Schema.Unknown),
});
export type StoredGadget = typeof StoredGadget.Type;

const decodeSettings = Schema.decodeUnknownOption(GadgetSettings);
const decodeCapabilities = Schema.decodeUnknownOption(GadgetCapabilities);

/** The gadget's settings, or the defaults when it has none this version can read. */
export const settingsOf = (gadget: Pick<StoredGadget, "settings">): GadgetSettings =>
  Option.getOrElse(decodeSettings(gadget.settings), () => GADGET_DEFAULT_SETTINGS);

/** What the gadget said it has when it last connected, or null before it ever has. */
export const capabilitiesOf = (gadget: Pick<StoredGadget, "caps">): GadgetCapabilities | null =>
  Option.getOrNull(decodeCapabilities(gadget.caps));

const fingerprint = (value: unknown) => JSON.stringify(value) ?? "";

export const sha256Hex = (text: string) =>
  NodeCrypto.createHash("sha256").update(text).digest("hex");

// No 0/O, 1/I/L: the code is read off one screen and typed on another.
const PAIRING_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
// Pairing needs no login, so wrong codes from anyone on the network share one small allowance.
const PAIRING_FAILURE_LIMIT = 10;
const PAIRING_FAILURE_WINDOW_MS = 60_000;
// A gadget that reconnects in a loop must not rewrite its file each time.
const SEEN_WRITE_INTERVAL_MS = 60_000;

/** Counts events over a sliding window of time. */
export function makeRateWindow(limit: number, windowMs: number) {
  const times: Array<number> = [];
  return {
    full: (nowMs: number) => {
      while (times[0] !== undefined && times[0] <= nowMs - windowMs) times.shift();
      return times.length >= limit;
    },
    record: (nowMs: number) => {
      times.push(nowMs);
    },
  };
}

/** Paired gadgets, one JSON file each, so the fork needs no database migration of its own. */
export class GadgetStore extends Context.Service<
  GadgetStore,
  {
    readonly list: Effect.Effect<ReadonlyArray<StoredGadget>, GadgetError>;
    readonly get: (id: GadgetId) => Effect.Effect<StoredGadget, GadgetError>;
    readonly findByToken: (
      token: string,
    ) => Effect.Effect<Option.Option<StoredGadget>, GadgetError>;
    readonly write: (gadget: StoredGadget) => Effect.Effect<StoredGadget, GadgetError>;
    /** Records that the gadget connected and what it says it is. */
    readonly markSeen: (
      id: GadgetId,
      seen: Pick<StoredGadget, "board" | "firmware"> & { readonly caps?: GadgetCapabilities },
    ) => Effect.Effect<void, GadgetError>;
    readonly remove: (id: GadgetId) => Effect.Effect<void, GadgetError>;
    /** A short-lived code the owner reads off Settings and gives to one gadget. */
    readonly createPairingCode: Effect.Effect<GadgetPairingCode>;
    /** Trades a pairing code for a new gadget and its token. The code works once. */
    readonly pair: (request: GadgetPairRequest) => Effect.Effect<GadgetPairResult, GadgetError>;
  }
>()("t3/gadget/GadgetStore") {}

const GadgetJson = fromJsonStringPretty(StoredGadget);
const decodeGadget = Schema.decodeUnknownOption(GadgetJson);
const encodeGadget = Schema.encodeEffect(GadgetJson);

const storage = (message: string) => (cause: unknown) =>
  Effect.logWarning(message, { cause }).pipe(
    Effect.andThen(Effect.fail(new GadgetError({ reason: "storage", message }))),
  );

export const layer = Layer.effect(
  GadgetStore,
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const platform = yield* HostProcess.Platform;
    const random = yield* SecureRandom.SecureRandom;
    const directory = path.join(config.stateDir, "gadgets");
    // Codes live for minutes, so a restart just means asking for another.
    const pairingCodes = new Map<string, number>();
    const nowMs = Effect.map(DateTime.now, DateTime.toEpochMillis);
    const writes = yield* Semaphore.make(1);
    const pairingFailures = makeRateWindow(PAIRING_FAILURE_LIMIT, PAIRING_FAILURE_WINDOW_MS);
    // Every socket upgrade looks a token up; the files change only from Settings.
    let cache: ReadonlyArray<StoredGadget> | null = null;

    const filePath = (id: GadgetId) => path.join(directory, `${id}.json`);

    const load = Effect.fn("GadgetStore.load")(
      function* () {
        if (cache !== null) return cache;
        if (!(yield* fs.exists(directory))) return (cache = []);
        const gadgets: Array<StoredGadget> = [];
        for (const name of yield* fs.readDirectory(directory)) {
          if (!name.endsWith(".json")) continue;
          const text = yield* fs.readFileString(path.join(directory, name)).pipe(Effect.option);
          const gadget = Option.flatMap(text, decodeGadget);
          if (Option.isSome(gadget)) gadgets.push(gadget.value);
          else yield* Effect.logWarning("Skipped an unreadable gadget file.", { name });
        }
        gadgets.sort((left, right) => left.createdAt.localeCompare(right.createdAt));
        return (cache = gadgets);
      },
      Effect.catch(storage("Could not read the paired gadgets.")),
    );

    const get: GadgetStore["Service"]["get"] = Effect.fn("GadgetStore.get")(function* (id) {
      const gadget = (yield* load()).find((candidate) => candidate.id === id);
      if (gadget === undefined) {
        return yield* new GadgetError({
          reason: "not_found",
          message: "No such gadget is paired.",
        });
      }
      return gadget;
    });

    const save = Effect.fn("GadgetStore.save")(function* (gadget: StoredGadget) {
      yield* encodeGadget(gadget).pipe(
        Effect.flatMap((contents) =>
          writeFileStringAtomically({ filePath: filePath(gadget.id), contents }),
        ),
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path),
        Effect.provideService(HostProcess.Platform, platform),
        Effect.catch(storage("Could not save the gadget.")),
      );
      cache = null;
      return gadget;
    });
    const write: GadgetStore["Service"]["write"] = (gadget) =>
      save(gadget).pipe(writes.withPermits(1));

    // Read and written under one permit, so it cannot undo a change made in Settings meanwhile.
    const markSeen: GadgetStore["Service"]["markSeen"] = Effect.fn("GadgetStore.markSeen")(
      function* (id, seen) {
        const gadget = yield* get(id);
        const now = yield* DateTime.now;
        const lastSeen =
          gadget.lastSeenAt === null
            ? Option.none()
            : Option.map(DateTime.make(gadget.lastSeenAt), DateTime.toEpochMillis);
        if (
          gadget.board === seen.board &&
          gadget.firmware === seen.firmware &&
          (seen.caps === undefined || fingerprint(gadget.caps) === fingerprint(seen.caps)) &&
          Option.isSome(lastSeen) &&
          DateTime.toEpochMillis(now) - lastSeen.value < SEEN_WRITE_INTERVAL_MS
        ) {
          return;
        }
        yield* save({ ...gadget, ...seen, lastSeenAt: DateTime.formatIso(now) });
      },
      writes.withPermits(1),
    );

    const createPairingCode = Effect.gen(function* () {
      const now = yield* nowMs;
      for (const [code, expiresAt] of pairingCodes) {
        if (expiresAt <= now) pairingCodes.delete(code);
      }
      // A v4 UUID fixes bits in its third and fourth groups; the first and last are all random.
      const hex = (yield* random.uuidV4()).replaceAll("-", "");
      const randomHex = hex.slice(0, 12) + hex.slice(20);
      let code = "";
      for (let index = 0; index < GADGET_PAIRING_CODE_LENGTH; index++) {
        const byte = Number.parseInt(randomHex.slice(index * 2, index * 2 + 2), 16);
        code += PAIRING_ALPHABET[byte % PAIRING_ALPHABET.length];
      }
      const expiresAt = now + GADGET_PAIRING_CODE_TTL_MS;
      pairingCodes.set(code, expiresAt);
      return { code, expiresAt: DateTime.formatIso(DateTime.makeUnsafe(expiresAt)) };
    }).pipe(Effect.withSpan("GadgetStore.createPairingCode"));

    const pair: GadgetStore["Service"]["pair"] = Effect.fn("GadgetStore.pair")(function* (request) {
      const now = yield* nowMs;
      // Checked before the code is looked at: while guesses are refused, so is the right code.
      if (pairingFailures.full(now)) {
        return yield* new GadgetError({
          reason: "forbidden",
          message: "Too many wrong pairing codes. Wait a minute, then try again.",
        });
      }
      const code = request.code.trim().toUpperCase();
      const expiresAt = pairingCodes.get(code);
      // One use, whether or not it was still good.
      pairingCodes.delete(code);
      if (expiresAt === undefined || expiresAt <= now) {
        pairingFailures.record(now);
        return yield* new GadgetError({
          reason: "invalid",
          message: "This pairing code is wrong or has expired.",
        });
      }
      const token = `gdt_${(yield* random.uuidV4()).replaceAll("-", "")}${(yield* random.uuidV4()).replaceAll("-", "")}`;
      const gadget = yield* write({
        id: GadgetId.make(yield* random.uuidV4()),
        name: request.name ?? `Gadget ${(yield* load()).length + 1}`,
        tokenHash: sha256Hex(token),
        // Sending text into a thread is the one thing a found gadget should not do unasked.
        permissions: { respond: true, stop: true, send: false },
        projectIds: [],
        createdAt: DateTime.formatIso(yield* DateTime.now),
        lastSeenAt: null,
        board: request.board ?? null,
        firmware: null,
      });
      return { id: gadget.id, name: gadget.name, token };
    });

    return GadgetStore.of({
      list: load(),
      get,
      findByToken: Effect.fn("GadgetStore.findByToken")(function* (token) {
        const tokenHash = sha256Hex(token);
        return Option.fromUndefinedOr(
          (yield* load()).find((candidate) => candidate.tokenHash === tokenHash),
        );
      }),
      write,
      markSeen,
      createPairingCode,
      pair,
      remove: Effect.fn("GadgetStore.remove")(function* (id) {
        yield* get(id);
        yield* fs
          .remove(filePath(id), { force: true })
          .pipe(Effect.catch(storage("Could not remove the gadget.")));
        cache = null;
      }, writes.withPermits(1)),
    });
  }),
);
