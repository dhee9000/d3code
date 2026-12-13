import * as TypeSafeClient from "@effect/ai-typesafe/TypeSafeClient";
import * as TypeSafeDecisionModel from "@effect/ai-typesafe/TypeSafeDecisionModel";
import type { ThreadBoardColumn } from "@t3tools/contracts";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import * as Decision from "effect/ai/Decision";
import * as DecisionModel from "effect/ai/DecisionModel";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { FetchHttpClient, HttpClient } from "effect/http";

import { requireSettingsSecret } from "../secrets/settingsSecretValue.ts";
import * as ServerSettings from "../serverSettings.ts";

/** Where a thread whose last turn finished can sit. */
export type FinishedTurnColumn = Extract<ThreadBoardColumn, "needs_you" | "review" | "done">;

export interface FinishedTurn {
  readonly title: string;
  readonly lastUserMessage: string;
  readonly lastAssistantMessage: string;
}

export class ThreadTurnClassifierError extends Schema.TaggedError<ThreadTurnClassifierError>()(
  "ThreadTurnClassifierError",
  {
    reason: Schema.Literals(["missing-key", "unreadable-key", "request-failed"]),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return this.reason === "request-failed"
      ? "Jev could not place the thread."
      : this.reason === "missing-key"
        ? "No Jev key is saved."
        : "The saved Jev key could not be read.";
  }
}

/** Reads a finished turn and says whose move it is, using TypeSafe's Jev decision model. */
export class ThreadTurnClassifier extends Context.Service<
  ThreadTurnClassifier,
  {
    /** Whether a key is saved; a saved key that cannot be read still counts. */
    readonly configured: Effect.Effect<boolean>;
    /** Each later value of `configured`, repeats included. */
    readonly configuredChanges: Stream.Stream<boolean>;
    readonly classify: (
      turn: FinishedTurn,
    ) => Effect.Effect<FinishedTurnColumn, ThreadTurnClassifierError>;
  }
>()("t3/orchestration-v2/ThreadTurnClassifier") {}

const JEV_MODEL = "jev-latest";
/** Jev bills by input; the last few thousand characters hold the ask or the wrap-up. */
const MAX_MESSAGE_CHARS = 4_000;

const FinishedTurnPlacement = Decision.make({
  input: Schema.Struct({
    title: Schema.String,
    lastUserMessage: Schema.String,
    lastAssistantMessage: Schema.String,
  }),
  decisions: {
    column: Decision.classify({
      instructions:
        "A coding agent finished its turn in a thread. `lastUserMessage` is what the owner last asked and `lastAssistantMessage` is the agent's final reply. Whose move is it now?",
      criteria: {
        needs_you:
          "The agent is waiting on the owner: its reply asks a question, asks for a decision or permission, or says it is blocked or could not finish.",
        review:
          "The agent finished work the owner should look at: it changed code, opened a pull request, or reported findings or a plan to read.",
        done: "Nothing is left for the owner: the agent answered a quick question, confirmed something, or the work is merged or closed.",
      },
    }),
  },
});

/** The start of what was asked and the end of what was answered, where the ask or wrap-up sits. */
function trimFinishedTurn(turn: FinishedTurn): FinishedTurn {
  return {
    title: turn.title.slice(0, 200),
    lastUserMessage: turn.lastUserMessage.slice(0, MAX_MESSAGE_CHARS),
    lastAssistantMessage: turn.lastAssistantMessage.slice(-MAX_MESSAGE_CHARS),
  };
}

export const classifyFinishedTurn = Effect.fn("ThreadTurnClassifier.classifyFinishedTurn")(
  function* (turn: FinishedTurn) {
    const { answers } = yield* DecisionModel.decide(FinishedTurnPlacement, {
      input: trimFinishedTurn(turn),
    });
    return answers.column.label;
  },
);

const make = Effect.gen(function* () {
  const settings = yield* ServerSettings.ServerSettingsService;
  const resolver = yield* SecretResolver.SecretResolver;
  const http = yield* HttpClient.HttpClient;
  const decisionModel = TypeSafeDecisionModel.layer({ model: JEV_MODEL });

  const classify = Effect.fn("ThreadTurnClassifier.classify")(function* (turn: FinishedTurn) {
    // Read per call, so a key saved in Settings works without a restart.
    const source = yield* settings.getSettings.pipe(
      Effect.map((value) => value.jevApiKey),
      Effect.mapError(
        (cause) => new ThreadTurnClassifierError({ reason: "unreadable-key", cause }),
      ),
    );
    if (!source) return yield* new ThreadTurnClassifierError({ reason: "missing-key" });
    const key = yield* requireSettingsSecret(resolver, source).pipe(
      Effect.mapError(
        (cause) => new ThreadTurnClassifierError({ reason: "unreadable-key", cause }),
      ),
    );
    return yield* classifyFinishedTurn(turn).pipe(
      Effect.provide(
        decisionModel.pipe(
          Layer.provide(TypeSafeClient.layer({ apiKey: Redacted.make(key.trim()) })),
        ),
      ),
      Effect.provideService(HttpClient.HttpClient, http),
      // The key goes only to TypeSafe, never to wherever a redirect points.
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
      Effect.mapError(
        (cause) => new ThreadTurnClassifierError({ reason: "request-failed", cause }),
      ),
    );
  });

  return ThreadTurnClassifier.of({
    configured: settings.getSettings.pipe(
      Effect.map((value) => Boolean(value.jevApiKey)),
      Effect.orElseSucceed(() => false),
    ),
    configuredChanges: settings.streamChanges.pipe(Stream.map((value) => Boolean(value.jevApiKey))),
    classify,
  });
});

export const layer = Layer.effect(ThreadTurnClassifier, make);
