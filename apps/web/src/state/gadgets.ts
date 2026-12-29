import { executeConnectedEnvironmentHttpRequest } from "@t3tools/client-runtime/state/environmentHttpAuth";
import {
  createEnvironmentCommand,
  createEnvironmentQueryAtomFamily,
} from "@t3tools/client-runtime/state/runtime";
import {
  GADGET_LIST_PATH,
  GADGET_PAIRING_CODE_PATH,
  GADGET_REVOKE_PATH,
  GADGET_UPDATE_PATH,
  Gadget,
  GadgetError,
  type GadgetIdInput,
  GadgetListResult,
  GadgetPairingCode,
  type GadgetUpdateInput,
} from "@t3tools/contracts/gadget";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { connectionAtomRuntime } from "../connection/runtime";

const GADGET_REQUEST_TIMEOUT_MS = 8_000;

const GadgetErrorBody = Schema.Struct({
  reason: GadgetError.fields.reason,
  message: Schema.String,
});
const GadgetRevokeResult = Schema.Struct({ ok: Schema.Boolean });

interface GadgetRequestInput<S extends Schema.Constraint> {
  readonly method: "GET" | "POST";
  readonly path: string;
  readonly body?: unknown;
  readonly success: S;
}

const sendGadgetRequest = Effect.fn("web.gadgets.sendRequest")(function* <
  S extends Schema.Constraint,
>(input: GadgetRequestInput<S>, url: string, headers: Record<string, string>) {
  const client = yield* HttpClient.HttpClient;
  const base = input.method === "GET" ? HttpClientRequest.get(url) : HttpClientRequest.post(url);
  const request = base.pipe(
    HttpClientRequest.setHeaders(headers),
    HttpClientRequest.acceptJson,
    input.body === undefined ? (self) => self : HttpClientRequest.bodyJsonUnsafe(input.body),
  );
  const response = yield* client.execute(request);
  if (response.status >= 200 && response.status < 300) {
    const value = yield* HttpClientResponse.schemaBodyJson(input.success)(response);
    return { ok: true as const, value };
  }
  const body = yield* HttpClientResponse.schemaBodyJson(GadgetErrorBody)(response).pipe(
    Effect.option,
  );
  return { ok: false as const, status: response.status, body };
});

/**
 * The gadget routes are plain server routes outside `EnvironmentHttpApi`. The `metadata` group
 * only supplies the environment's current origin: the request goes to the gadget path on it,
 * with the headers signed for that same URL.
 */
const gadgetRequest = <S extends Schema.Constraint>(input: GadgetRequestInput<S>) => {
  let requestUrl = "";
  return executeConnectedEnvironmentHttpRequest({
    group: "metadata",
    method: input.method,
    url: (urls) => {
      requestUrl = new URL(input.path, urls.descriptor()).toString();
      return requestUrl;
    },
    timeoutMs: GADGET_REQUEST_TIMEOUT_MS,
    requestInit: { cache: "no-store" },
    request: ({ headers }) => sendGadgetRequest(input, requestUrl, { ...headers }),
    // The routes answer a rejected session with a bare 403; a refused operation carries a body.
    isUnauthorizedResponse: (response) =>
      !response.ok && response.status === 403 && Option.isNone(response.body),
  }).pipe(
    Effect.flatMap((response) =>
      response.ok
        ? Effect.succeed(response.value)
        : Effect.fail(
            Option.match(response.body, {
              onNone: () =>
                new GadgetError({
                  reason: response.status === 403 ? "forbidden" : "failed",
                  message: `The gadget request failed with status ${response.status}.`,
                }),
              onSome: (body) => new GadgetError(body),
            }),
          ),
    ),
  );
};

export const gadgetEnvironment = {
  list: createEnvironmentQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:gadgets:list",
    staleTimeMs: 0,
    idleTtlMs: 60_000,
    execute: (_input: null) =>
      gadgetRequest({ method: "GET", path: GADGET_LIST_PATH, success: GadgetListResult }).pipe(
        Effect.map((result) => result.gadgets),
      ),
  }),
  createPairingCode: createEnvironmentCommand(connectionAtomRuntime, {
    label: "environment-data:gadgets:create-pairing-code",
    execute: (_input: null) =>
      gadgetRequest({
        method: "POST",
        path: GADGET_PAIRING_CODE_PATH,
        success: GadgetPairingCode,
      }),
  }),
  update: createEnvironmentCommand(connectionAtomRuntime, {
    label: "environment-data:gadgets:update",
    execute: (input: GadgetUpdateInput) =>
      gadgetRequest({ method: "POST", path: GADGET_UPDATE_PATH, body: input, success: Gadget }),
  }),
  revoke: createEnvironmentCommand(connectionAtomRuntime, {
    label: "environment-data:gadgets:revoke",
    execute: (input: GadgetIdInput) =>
      gadgetRequest({
        method: "POST",
        path: GADGET_REVOKE_PATH,
        body: input,
        success: GadgetRevokeResult,
      }),
  }),
};
