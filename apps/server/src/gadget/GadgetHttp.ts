import { AuthAccessWriteScope, AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import {
  GADGET_LIST_PATH,
  GADGET_MAX_FRAME_BYTES,
  GADGET_PAIR_PATH,
  GADGET_PAIRING_CODE_PATH,
  GADGET_PING_INTERVAL_MS,
  GADGET_PROTOCOL_VERSION,
  GADGET_REVOKE_PATH,
  GADGET_SOCKET_PATH,
  GADGET_UPDATE_PATH,
  GadgetDeviceMessage,
  type GadgetError,
  GadgetIdInput,
  GadgetPairRequest,
  type GadgetServerMessage,
  GadgetUpdateInput,
} from "@t3tools/contracts/gadget";
import * as ByteSize from "effect/ByteSize";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as HttpIncomingMessage from "effect/http/HttpIncomingMessage";
import * as Socket from "effect/socket/Socket";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import { GadgetService } from "./GadgetService.ts";

const NO_STORE = { "cache-control": "no-store" };
const JSON_MAX_BODY_BYTES = 4096;
// A gadget that connects and says nothing is not a gadget.
const HELLO_TIMEOUT = "10 seconds";

const decodeDeviceMessage = Schema.decodeUnknownEffect(Schema.fromJsonString(GadgetDeviceMessage));
const decodePair = Schema.decodeUnknownEffect(GadgetPairRequest);
const decodeUpdate = Schema.decodeUnknownEffect(GadgetUpdateInput);
const decodeId = Schema.decodeUnknownEffect(GadgetIdInput);

const readJson = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  return yield* request.json.pipe(
    Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(JSON_MAX_BODY_BYTES)),
  );
});

const errorResponse = (error: GadgetError) =>
  HttpServerResponse.json(
    { reason: error.reason, message: error.message },
    {
      status:
        error.reason === "not_found"
          ? 404
          : error.reason === "forbidden"
            ? 403
            : error.reason === "invalid"
              ? 400
              : 500,
      headers: NO_STORE,
    },
  );

const badRequest = HttpServerResponse.json(
  { reason: "invalid", message: "The request was not valid." },
  { status: 400, headers: NO_STORE },
);

const bearerToken = (request: HttpServerRequest.HttpServerRequest) => {
  const header = request.headers["authorization"] ?? "";
  return header.startsWith("Bearer ") ? header.slice("Bearer ".length).trim() : "";
};

/** One socket is one gadget session: a `hello`, then commands in and thread rows out. */
const runGadgetSocket = Effect.fn("gadget.runSocket")(function* (
  socket: Socket.Socket,
  gadgets: GadgetService["Service"],
  gadget: Parameters<GadgetService["Service"]["open"]>[0],
) {
  const writer = yield* socket.writer;
  const reader = yield* socket.reader;
  const send = (message: GadgetServerMessage) => writer.write(JSON.stringify(message));
  const invalid = send({ t: "bye", reason: "invalid", v: GADGET_PROTOCOL_VERSION }).pipe(
    Effect.andThen(writer.write(new Socket.CloseEvent(1008, "Invalid gadget frame"))),
  );
  const decode = (frame: string | Uint8Array) =>
    typeof frame !== "string" || frame.length > GADGET_MAX_FRAME_BYTES
      ? Effect.succeedNone
      : decodeDeviceMessage(frame).pipe(Effect.option);

  const first = yield* reader.pull.pipe(Effect.timeoutOption(HELLO_TIMEOUT));
  const hello =
    Option.isSome(first) && first.value[0] !== undefined
      ? yield* decode(first.value[0])
      : Option.none();
  if (Option.isNone(hello) || hello.value.t !== "hello") return yield* invalid;
  const session = yield* gadgets.open(gadget, hello.value);

  const write = Effect.gen(function* () {
    while (true) {
      const message = yield* Queue.take(session.outbound).pipe(
        Effect.timeoutOption(GADGET_PING_INTERVAL_MS),
      );
      if (Option.isNone(message)) {
        yield* send({ t: "ping" });
        continue;
      }
      yield* send(message.value);
      if (message.value.t === "bye") {
        yield* writer.write(new Socket.CloseEvent(1000, message.value.reason));
        return;
      }
    }
  });
  const read = Effect.gen(function* () {
    const rest = Option.isSome(first) ? first.value.slice(1) : [];
    let frames: ReadonlyArray<string | Uint8Array> = rest;
    while (true) {
      for (const frame of frames) {
        const message = yield* decode(frame);
        if (Option.isNone(message)) return yield* invalid;
        yield* session.receive(message.value);
      }
      frames = yield* reader.pull;
    }
  });
  yield* Effect.raceFirst(read, write).pipe(Effect.ignore);
});

export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const auth = yield* EnvironmentAuth.EnvironmentAuth;
    const gadgets = yield* GadgetService;

    // Whoever pairs a gadget hands out its powers, so they must hold them.
    const owner = Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const session = yield* auth.authenticateHttpRequest(request).pipe(Effect.option);
      return (
        Option.isSome(session) &&
        session.value.scopes.includes(AuthAccessWriteScope) &&
        session.value.scopes.includes(AuthOrchestrationOperateScope)
      );
    });
    const forbidden = HttpServerResponse.empty({ status: 403 });
    const reply = <A>(effect: Effect.Effect<A, GadgetError>) =>
      effect.pipe(
        Effect.flatMap((value) => HttpServerResponse.json(value, { headers: NO_STORE })),
        Effect.catchTags({ GadgetError: errorResponse }),
      );

    return Layer.mergeAll(
      HttpRouter.add(
        "GET",
        GADGET_SOCKET_PATH,
        Effect.gen(function* () {
          const request = yield* HttpServerRequest.HttpServerRequest;
          const token = bearerToken(request);
          const gadget =
            token === ""
              ? Option.none()
              : yield* gadgets.authenticate(token).pipe(Effect.orElseSucceed(() => Option.none()));
          if (Option.isNone(gadget)) return HttpServerResponse.empty({ status: 401 });
          const socket = yield* request.upgrade;
          // A socket that dies at any point, the handshake included, just ends its session.
          yield* runGadgetSocket(socket, gadgets, gadget.value).pipe(Effect.scoped, Effect.ignore);
          return HttpServerResponse.empty();
        }),
      ),
      // Unauthenticated by design: the one-time code is the credential.
      HttpRouter.add(
        "POST",
        GADGET_PAIR_PATH,
        Effect.gen(function* () {
          const body = yield* readJson.pipe(Effect.flatMap(decodePair), Effect.option);
          if (Option.isNone(body)) return yield* badRequest;
          return yield* reply(gadgets.pair(body.value));
        }),
      ),
      HttpRouter.add(
        "POST",
        GADGET_PAIRING_CODE_PATH,
        Effect.gen(function* () {
          if (!(yield* owner)) return forbidden;
          return yield* reply(gadgets.createPairingCode);
        }),
      ),
      HttpRouter.add(
        "GET",
        GADGET_LIST_PATH,
        Effect.gen(function* () {
          if (!(yield* owner)) return forbidden;
          return yield* reply(Effect.map(gadgets.list, (list) => ({ gadgets: list })));
        }),
      ),
      HttpRouter.add(
        "POST",
        GADGET_UPDATE_PATH,
        Effect.gen(function* () {
          if (!(yield* owner)) return forbidden;
          const body = yield* readJson.pipe(Effect.flatMap(decodeUpdate), Effect.option);
          if (Option.isNone(body)) return yield* badRequest;
          return yield* reply(gadgets.update(body.value));
        }),
      ),
      HttpRouter.add(
        "POST",
        GADGET_REVOKE_PATH,
        Effect.gen(function* () {
          if (!(yield* owner)) return forbidden;
          const body = yield* readJson.pipe(Effect.flatMap(decodeId), Effect.option);
          if (Option.isNone(body)) return yield* badRequest;
          return yield* reply(Effect.as(gadgets.revoke(body.value.id), { ok: true }));
        }),
      ),
    );
  }),
);
