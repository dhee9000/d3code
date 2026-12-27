#!/usr/bin/env node
// A companion gadget with no hardware: pairs with a server and prints every frame it is sent.
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeWS from "@effect/platform-node/NodeWS";
import {
  GADGET_PAIR_PATH,
  GADGET_PROTOCOL_VERSION,
  GADGET_SOCKET_PATH,
  type GadgetDeviceMessage,
  GadgetPairResult,
  GadgetServerMessage,
} from "@t3tools/contracts/gadget";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Socket from "effect/socket/Socket";

const decodeServerMessage = Schema.decodeUnknownEffect(Schema.fromJsonString(GadgetServerMessage));
const encodeDeviceMessage = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

/** Trades a pairing code from Settings for the gadget's own token. */
export const pairGadget = Effect.fn("fakeGadget.pair")(function* (input: {
  readonly url: string;
  readonly code: string;
  readonly name: string;
}) {
  return yield* HttpClientRequest.post(`${input.url}${GADGET_PAIR_PATH}`).pipe(
    HttpClientRequest.bodyJson({ code: input.code, name: input.name, board: "fake-gadget" }),
    Effect.flatMap(HttpClient.execute),
    Effect.flatMap(HttpClientResponse.filterStatusOk),
    Effect.flatMap(HttpClientResponse.schemaBodyJson(GadgetPairResult)),
    Effect.provide(FetchHttpClient.layer),
  );
});

/**
 * Runs one gadget session until the server closes it. `onMessage` sees every frame and returns
 * the frames to send back, so a test can script a gadget's presses.
 */
export const runGadget = Effect.fn("fakeGadget.run")(function* (input: {
  readonly url: string;
  readonly token: string;
  readonly rows: number;
  readonly onMessage: (
    message: GadgetServerMessage,
  ) => Effect.Effect<ReadonlyArray<GadgetDeviceMessage>>;
}) {
  const socket = yield* Socket.makeWebSocket(
    `${input.url.replace(/^http/, "ws")}${GADGET_SOCKET_PATH}`,
    { headers: { authorization: `Bearer ${input.token}` } },
  );
  const writer = yield* socket.writer;
  const reader = yield* socket.reader;
  const send = (message: GadgetDeviceMessage) =>
    encodeDeviceMessage(message).pipe(Effect.flatMap((frame) => writer.write(frame)));
  yield* send({
    t: "hello",
    v: GADGET_PROTOCOL_VERSION,
    fw: "fake-0",
    board: "fake-gadget",
    caps: {
      display: { w: 172, h: 320, color: true },
      rows: input.rows,
      led: true,
      haptic: true,
      mic: false,
      speaker: false,
      rotate: true,
      controls: [
        { id: 1, kind: "button", label: "Button" },
        { id: 2, kind: "dial", label: "Dial" },
      ],
      binds: [
        { c: 1, g: "tap", a: "ok" },
        { c: 1, g: "hold", a: "approve" },
        { c: 2, g: "cw", a: "down" },
        { c: 2, g: "ccw", a: "up" },
      ],
    },
  });
  while (true) {
    for (const frame of yield* reader.pull) {
      if (typeof frame !== "string") continue;
      const message = yield* decodeServerMessage(frame);
      yield* Effect.forEach(yield* input.onMessage(message), send, { discard: true });
      if (message.t === "bye") return message.reason;
    }
  }
}, Effect.scoped);

const url = Flag.String("url").pipe(
  Flag.withDescription("The server's address, such as http://localhost:3773."),
);

const pair = Command.make(
  "pair",
  {
    url,
    code: Flag.String("code").pipe(Flag.withDescription("The pairing code shown in Settings.")),
    name: Flag.String("name").pipe(Flag.withDefault("Fake gadget")),
  },
  (input) => pairGadget(input).pipe(Effect.flatMap((result) => Console.log(result.token))),
).pipe(Command.withDescription("Pair with a server and print the gadget token."));

const run = Command.make(
  "run",
  {
    url,
    token: Flag.String("token").pipe(Flag.withDescription("The token `pair` printed.")),
    rows: Flag.Int("rows").pipe(Flag.withDefault(5)),
    approve: Flag.Boolean("approve").pipe(
      Flag.withDescription("Approve every request as it arrives. Only for a throwaway server."),
      Flag.withDefault(false),
    ),
  },
  (input) => {
    let nextId = 1;
    return runGadget({
      ...input,
      onMessage: (message) =>
        Console.log(JSON.stringify(message)).pipe(
          Effect.as(
            input.approve &&
              message.t === "thread" &&
              message.row.phase === "approval" &&
              message.row.request !== undefined
              ? [
                  {
                    t: "approve" as const,
                    id: nextId++,
                    thread: message.row.id,
                    request: message.row.request,
                  },
                ]
              : [],
          ),
        ),
    }).pipe(
      Effect.flatMap((reason) => Console.log(`closed: ${reason}`)),
      Effect.provide(NodeWS.layerWebSocketConstructor),
    );
  },
).pipe(Command.withDescription("Connect as a gadget and print each frame as a line of JSON."));

const command = Command.make("fake-gadget").pipe(
  Command.withDescription("A companion gadget without hardware, for trying the gadget endpoint."),
  Command.withSubcommands([pair, run]),
);

if (import.meta.main) {
  Command.run(command, { version: "0.0.0" }).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
}
