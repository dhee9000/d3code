import * as NodeWS from "@effect/platform-node/NodeWS";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  GADGET_PAIRING_CODE_PATH,
  GADGET_REVOKE_PATH,
  GADGET_UPDATE_PATH,
  type GadgetDeviceMessage,
  GadgetPairingCode,
  type GadgetPermissions,
  type GadgetServerMessage,
} from "@t3tools/contracts/gadget";
import { expect } from "e2e";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { T3_HOME } from "../e2e.config.ts";
import { pairGadget, runGadget } from "../fake-gadget.ts";
import { makeState, runPromise, test, WEB } from "./t3.ts";

const SettingsJson = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown));
const decodeSettings = Schema.decodeEffect(SettingsJson);
const encodeSettings = Schema.encodeEffect(SettingsJson);

const threadRuntimeSettings = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const settingsPath = (yield* Path.Path).join(T3_HOME, "userdata/settings.json");
  const original = yield* fs.readFileString(settingsPath);
  const settings = yield* decodeSettings(original);
  return {
    supervise: fs.writeFileString(
      settingsPath,
      yield* encodeSettings({ ...settings, defaultRuntimeMode: "approval-required" }),
    ),
    restore: fs.writeFileString(settingsPath, original),
  };
});

const GADGET_MESSAGE = "Sent from the desk gadget";
const FLOOD_FIRST_ID = 100;
const FLOOD_SIZE = 25;

/**
 * One gadget's whole life against the running server: paired with a code, then scripted from the
 * frames it is sent, the way firmware reacts to them. Returns what it saw.
 */
const playGadget = Effect.fn("scenario.playGadget")(
  function* (baseUrl: string, threadId: string) {
    const client = yield* HttpClient.HttpClient;
    const issued = yield* makeState(T3_HOME).cli([
      "auth",
      "session",
      "issue",
      "--token-only",
      "--label",
      "gadget-owner",
    ]);
    const asOwner = (path: string, body: unknown) =>
      client
        .execute(
          HttpClientRequest.post(`${baseUrl}${path}`).pipe(
            HttpClientRequest.bearerToken(issued.stdout.trim()),
            HttpClientRequest.bodyJsonUnsafe(body),
          ),
        )
        .pipe(Effect.flatMap(HttpClientResponse.filterStatusOk));

    const { code } = yield* asOwner(GADGET_PAIRING_CODE_PATH, {}).pipe(
      Effect.flatMap(HttpClientResponse.schemaBodyJson(GadgetPairingCode)),
    );
    const paired = yield* pairGadget({ url: baseUrl, code, name: "Desk gadget" });
    const allow = (permissions: GadgetPermissions) =>
      asOwner(GADGET_UPDATE_PATH, { id: paired.id, permissions }).pipe(Effect.orDie);

    const acks = new Map<number, Extract<GadgetServerMessage, { t: "ack" }>>();
    const phases: Array<string> = [];
    let welcome: GadgetPermissions | undefined;
    let ask: string | undefined;
    let request: string | undefined;
    let step: "waiting" | "refused" | "approved" | "sent" = "waiting";

    const onMessage = Effect.fnUntraced(function* (message: GadgetServerMessage) {
      const none: ReadonlyArray<GadgetDeviceMessage> = [];
      if (message.t === "welcome") {
        welcome = message.can;
        return none;
      }
      if (message.t === "thread" && message.row.id === threadId) {
        const { row } = message;
        // The gadget's own message starts another turn, which is not the answered one.
        if (step !== "sent" && phases.at(-1) !== row.phase) phases.push(row.phase);
        if (step === "waiting" && row.phase === "approval" && row.request !== undefined) {
          ask = row.ask;
          request = row.request;
          // Turned off in Settings while the gadget is connected: the press must be refused.
          yield* allow({ respond: false, stop: true, send: false });
          step = "refused";
          return [{ t: "approve", id: 1, thread: row.id, request: row.request }] as const;
        }
        if (step === "approved" && row.phase === "done") {
          step = "sent";
          return [{ t: "send", id: 3, thread: row.id, text: GADGET_MESSAGE }] as const;
        }
        return none;
      }
      if (message.t !== "ack") return none;
      acks.set(message.id, message);
      if (message.id === 1) {
        yield* allow({ respond: true, stop: true, send: true });
        step = "approved";
        return [
          { t: "approve", id: 2, thread: ThreadId.make(threadId), request: request ?? "" },
        ] as const;
      }
      if (message.id === 3) {
        // More presses than a person makes, on a thread that does not exist so nothing is run.
        return Array.from({ length: FLOOD_SIZE }, (_, index) => ({
          t: "summarize" as const,
          id: FLOOD_FIRST_ID + index,
          thread: ThreadId.make("no-such-thread"),
        }));
      }
      if (message.id === FLOOD_FIRST_ID + FLOOD_SIZE - 1) {
        yield* asOwner(GADGET_REVOKE_PATH, { id: paired.id }).pipe(Effect.orDie);
      }
      return none;
    });

    const closed = yield* runGadget({ url: baseUrl, token: paired.token, rows: 5, onMessage });
    const again = yield* runGadget({
      url: baseUrl,
      token: paired.token,
      rows: 5,
      onMessage: () => Effect.succeed([]),
    }).pipe(Effect.exit);
    return {
      welcome,
      ask,
      request,
      phases,
      acks,
      closed,
      reconnected: Exit.isSuccess(again),
    };
  },
  Effect.provide([FetchHttpClient.layer, NodeWS.layerWebSocketConstructor]),
);

test(
  "A companion gadget answers an approval and sends a message until it is removed",
  WEB,
  async ({ t3, app, screen }) => {
    const settings = await runPromise(threadRuntimeSettings);
    try {
      // Supervised mode makes the approval recording wait for an answer.
      await runPromise(settings.supervise);
      const project = await t3.project("gadget-desk");
      const thread = await t3.thread({
        project,
        title: "Gadget approval",
        messages: ["Write the probe file"],
        model: "approval",
      });

      const gadget = await runPromise(playGadget(app.baseUrl ?? "", thread.threadId));

      // A new gadget may answer and stop, never send, until its owner allows it.
      expect(gadget.welcome).toEqual({ respond: true, stop: true, send: false });
      expect(gadget.ask).toBe(
        "The agent asked to run a command. printf 'codex app-server approval fixture' > .codex-probe-write-action.txt",
      );
      expect(gadget.request ?? "").toMatch(/^[0-9a-f]{12}$/);
      expect(gadget.acks.get(1)).toEqual({
        t: "ack",
        id: 1,
        ok: false,
        error: "This gadget may not answer.",
      });
      expect(gadget.acks.get(2)).toEqual({ t: "ack", id: 2, ok: true });
      expect(gadget.phases[0]).toBe("approval");
      expect(gadget.phases.at(-1)).toBe("done");
      expect(gadget.acks.get(3)).toEqual({ t: "ack", id: 3, ok: true });
      expect(gadget.acks.get(FLOOD_FIRST_ID)?.error).toBe("That thread is gone.");
      expect(gadget.acks.get(FLOOD_FIRST_ID + FLOOD_SIZE - 1)?.error).toBe(
        "Too many commands. Slow down.",
      );
      expect(gadget.closed).toBe("revoked");
      expect(gadget.reconnected).toBe(false);

      await t3.open(thread);
      await expect(screen.getByText(GADGET_MESSAGE).first()).toBeVisible();
      await app.screenshot("message-sent-from-gadget");
    } finally {
      await runPromise(settings.restore);
    }
  },
);
