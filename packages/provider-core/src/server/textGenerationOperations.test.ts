import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import { describe, expect, it } from "vite-plus/test";

import { decodeJsonReply, fromRunner } from "./textGenerationOperations.ts";

const cleanupPromptSentBy = (options?: { readonly enforcesOutputSchema?: boolean }) => {
  let prompt = "";
  const textGeneration = fromRunner(
    "test",
    (request) => {
      prompt = request.prompt;
      return decodeJsonReply(request, "test", '{"transcription":"Hello world."}');
    },
    options,
  );
  return textGeneration
    .generateTranscriptionPostProcessing({
      cwd: "/",
      prompt: "Clean up the transcript.",
      modelSelection: { instanceId: ProviderInstanceId.make("test"), model: "test" },
    })
    .pipe(
      Effect.map(() => prompt),
      Effect.runPromise,
    );
};

describe("generateTranscriptionPostProcessing", () => {
  it("asks prompt-only runners for the JSON reply they decode", async () => {
    expect(await cleanupPromptSentBy()).toContain(
      'Return only a JSON object with a single "transcription"',
    );
  });

  it("does not ask for JSON when the runner enforces the output schema", async () => {
    expect(await cleanupPromptSentBy({ enforcesOutputSchema: true })).toBe(
      "Clean up the transcript.",
    );
  });
});

describe("generateThreadStatusSummary", () => {
  const summaryFrom = (reply: unknown) =>
    fromRunner("test", (request) => decodeJsonReply(request, "test", JSON.stringify(reply)))
      .generateThreadStatusSummary({
        cwd: "/",
        title: "Fix the login bug",
        statusLabel: "working on the current turn",
        conversation: "",
        modelSelection: { instanceId: ProviderInstanceId.make("test"), model: "test" },
      })
      .pipe(Effect.runPromise);

  it("keeps the spoken summary when the display is missing or does not fit", async () => {
    expect(await summaryFrom({ summary: "Running the tests." })).toEqual({
      summary: "Running the tests.",
    });
    expect(
      await summaryFrom({ summary: "Running the tests.", display: { mood: "frantic", blocks: 3 } }),
    ).toEqual({ summary: "Running the tests." });
  });

  it("turns the model's flat blocks into the catalog and drops the empty ones", async () => {
    const block = (type: string, fields: Record<string, unknown>) => ({
      type,
      text: "",
      tone: "info",
      items: [],
      ...fields,
    });
    const { display } = await summaryFrom({
      summary: "Waiting on you.",
      display: {
        mood: "stuck",
        headline: "**Which database?**",
        blocks: [
          block("steps", {
            items: [
              { label: "Read the schema", value: "done" },
              { label: "Pick a database", value: "Active" },
              { label: "Migrate", value: "later" },
              { label: " ", value: "todo" },
            ],
          }),
          block("facts", { items: [{ label: "Branch", value: "" }] }),
          block("choices", {
            text: "Which database should it use?",
            items: [
              { label: "Postgres", value: "" },
              { label: "SQLite", value: "" },
            ],
          }),
          block("callout", { tone: "warning", text: "Tests are failing." }),
          block("callout", { tone: "info", text: "A fourth block." }),
        ],
      },
    });
    expect(display).toEqual({
      mood: "stuck",
      headline: "Which database?",
      blocks: [
        {
          type: "steps",
          items: [
            { text: "Read the schema", state: "done" },
            { text: "Pick a database", state: "active" },
            { text: "Migrate", state: "todo" },
          ],
        },
        {
          type: "choices",
          question: "Which database should it use?",
          options: ["Postgres", "SQLite"],
        },
        { type: "callout", tone: "warning", text: "Tests are failing." },
      ],
    });
  });
});
