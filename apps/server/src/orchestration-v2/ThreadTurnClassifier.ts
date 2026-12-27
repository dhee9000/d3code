import * as TypeSafeClient from "@effect/ai-typesafe/TypeSafeClient";
import * as TypeSafeDecisionModel from "@effect/ai-typesafe/TypeSafeDecisionModel";
import type {
  ThreadBoardActivity,
  ThreadBoardColumn,
  ThreadBoardDomain,
} from "@t3tools/contracts/threadBoard";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import * as Decision from "effect/ai/Decision";
import * as DecisionModel from "effect/ai/DecisionModel";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";

import { requireSettingsSecret } from "../secrets/settingsSecretValue.ts";
import * as ServerSettings from "../serverSettings.ts";

/** Where a thread whose last turn finished can sit. */
export type FinishedTurnColumn = Extract<ThreadBoardColumn, "needs_you" | "review" | "done">;

export interface BoardTurn {
  /** A running turn is read for the kind of work only; a finished one also for whose move it is. */
  readonly kind: "running" | "finished";
  readonly title: string;
  readonly lastUserMessage: string;
  readonly lastAssistantMessage: string;
}

export interface BoardTurnReading {
  /** Only a finished turn has one. */
  readonly column?: FinishedTurnColumn;
  readonly activity: ThreadBoardActivity;
  readonly domain: ThreadBoardDomain;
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

/**
 * Reads a turn and says what kind of work it is and, once it has finished, whose move it is,
 * using TypeSafe's Jev decision model.
 */
export class ThreadTurnClassifier extends Context.Service<
  ThreadTurnClassifier,
  {
    /** Whether a key is saved; a saved key that cannot be read still counts. */
    readonly configured: Effect.Effect<boolean>;
    /** Each later value of `configured`, repeats included. */
    readonly configuredChanges: Stream.Stream<boolean>;
    /** One request per turn read, however many questions it answers. */
    readonly classify: (
      turn: BoardTurn,
    ) => Effect.Effect<BoardTurnReading, ThreadTurnClassifierError>;
  }
>()("t3/orchestration-v2/ThreadTurnClassifier") {}

const JEV_MODEL = "jev-latest";
/** Jev bills by input; the last few thousand characters hold the ask or the wrap-up. */
const MAX_MESSAGE_CHARS = 4_000;
/** A running turn's reply is unfinished; its opening lines are enough to tell the kind of work. */
const MAX_RUNNING_REPLY_CHARS = 1_000;

const TurnInput = Schema.Struct({
  title: Schema.String,
  lastUserMessage: Schema.String,
  lastAssistantMessage: Schema.String,
});

// Jev bills by input, so every question asked of the same turn rides in one request.
const workDecisions = {
  activity: Decision.classify({
    instructions:
      "A coding agent is working in a thread for its owner. `title` names the thread, `lastUserMessage` is what the owner last asked and `lastAssistantMessage` is the agent's latest reply, which may be empty. What kind of work is this turn?",
    criteria: {
      writing_code: "Implementing or changing product code: a feature, a fix, a refactor.",
      designing:
        "Visual or interaction design: layout, styling, UI polish, animation, how something looks or feels.",
      architecting:
        "Planning structure before or instead of code: technical design, contracts, schemas, migrations plans, choosing an approach.",
      triaging:
        "Investigating a bug, failure or report: reproducing it, reading logs, finding the cause.",
      testing: "Writing or running tests, or verifying that something behaves as intended.",
      deploying:
        "Releasing or shipping: CI/CD pipelines, publishing, version bumps, rolling out to an environment.",
      building:
        "Build system and setup work: dependencies, tooling, configuration, compiling, project scaffolding.",
      reviewing: "Reading someone's changes or a pull request and commenting on them.",
      researching:
        "Answering a question or exploring options: reading code or docs to explain, compare or summarize.",
      documenting: "Writing docs, comments, changelogs, READMEs or other write-ups.",
      unclear: "None of the others fits, or there is too little to tell.",
    },
  }),
  domain: Decision.classify({
    instructions:
      "A coding agent is working in a thread for its owner. `title` names the thread, `lastUserMessage` is what the owner last asked and `lastAssistantMessage` is the agent's latest reply, which may be empty. Which part of the product does this turn touch most?",
    criteria: {
      frontend: "Web or desktop user interface: components, pages, styles, client state.",
      backend: "Server code: APIs, services, business logic, authentication, background jobs.",
      mobile: "A native or cross-platform mobile app for iOS or Android.",
      infrastructure:
        "Hosting and operations: deployment, CI, containers, cloud resources, networking, monitoring.",
      data: "Databases and data: schemas, queries, migrations, pipelines, analytics, models.",
      docs: "Documentation, guides, marketing copy or other prose.",
      tooling:
        "Developer tooling: build scripts, linters, editors, test harnesses, the repository itself.",
      unclear: "None of the others fits, or there is too little to tell.",
    },
  }),
};

const RunningTurnReading = Decision.make({ input: TurnInput, decisions: workDecisions });

const FinishedTurnReading = Decision.make({
  input: TurnInput,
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
    ...workDecisions,
  },
});

/**
 * The start of what was asked, and of a finished reply its end, where the ask or wrap-up sits; of
 * a running one its start, where the agent says what it is setting out to do.
 */
function trimTurn(turn: BoardTurn): typeof TurnInput.Type {
  return {
    title: turn.title.slice(0, 200),
    lastUserMessage: turn.lastUserMessage.slice(0, MAX_MESSAGE_CHARS),
    lastAssistantMessage:
      turn.kind === "finished"
        ? turn.lastAssistantMessage.slice(-MAX_MESSAGE_CHARS)
        : turn.lastAssistantMessage.slice(0, MAX_RUNNING_REPLY_CHARS),
  };
}

export const readBoardTurn = Effect.fn("ThreadTurnClassifier.readBoardTurn")(function* (
  turn: BoardTurn,
) {
  const input = trimTurn(turn);
  if (turn.kind === "running") {
    const { answers } = yield* DecisionModel.decide(RunningTurnReading, { input });
    return {
      activity: answers.activity.label,
      domain: answers.domain.label,
    } satisfies BoardTurnReading;
  }
  const { answers } = yield* DecisionModel.decide(FinishedTurnReading, { input });
  return {
    column: answers.column.label,
    activity: answers.activity.label,
    domain: answers.domain.label,
  } satisfies BoardTurnReading;
});

const make = Effect.gen(function* () {
  const settings = yield* ServerSettings.ServerSettingsService;
  const resolver = yield* SecretResolver.SecretResolver;
  const http = yield* HttpClient.HttpClient;
  const decisionModel = TypeSafeDecisionModel.layer({ model: JEV_MODEL });

  const classify = Effect.fn("ThreadTurnClassifier.classify")(function* (turn: BoardTurn) {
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
    return yield* readBoardTurn(turn).pipe(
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
