import * as Schema from "effect/Schema";

/**
 * What the summary model may put on a companion screen: a fixed catalog of blocks it fills with
 * data. The client owns how each one looks, so a model can arrange a screen but never style or
 * script it.
 */
export const COMPANION_DISPLAY_MAX_BLOCKS = 3;
export const COMPANION_DISPLAY_MAX_ITEMS = 6;

/** How the thread is going, which a theme shows as the weather behind the words. */
export const CompanionDisplayMood = Schema.Literals(["calm", "busy", "stuck", "celebrating"]);
export type CompanionDisplayMood = typeof CompanionDisplayMood.Type;

export const CompanionDisplayStepState = Schema.Literals(["done", "active", "todo"]);
export type CompanionDisplayStepState = typeof CompanionDisplayStepState.Type;

export const CompanionDisplayTone = Schema.Literals(["info", "success", "warning", "danger"]);
export type CompanionDisplayTone = typeof CompanionDisplayTone.Type;

const Items = <S extends Schema.Top>(item: S) =>
  Schema.Array(item).check(Schema.isMaxLength(COMPANION_DISPLAY_MAX_ITEMS));

export const CompanionDisplayBlock = Schema.Union([
  /** The plan the agent is working through, in order. */
  Schema.Struct({
    type: Schema.Literal("steps"),
    items: Items(Schema.Struct({ text: Schema.String, state: CompanionDisplayStepState })),
  }),
  /** Short label and value pairs: files touched, tests passing, the branch. */
  Schema.Struct({
    type: Schema.Literal("facts"),
    items: Items(Schema.Struct({ label: Schema.String, value: Schema.String })),
  }),
  /** One thing the owner should not miss. */
  Schema.Struct({
    type: Schema.Literal("callout"),
    tone: CompanionDisplayTone,
    text: Schema.String,
  }),
  /** A question the agent is waiting on, with the answers it offered. */
  Schema.Struct({
    type: Schema.Literal("choices"),
    question: Schema.String,
    options: Items(Schema.String),
  }),
]);
export type CompanionDisplayBlock = typeof CompanionDisplayBlock.Type;

export const CompanionDisplay = Schema.Struct({
  mood: CompanionDisplayMood,
  /** A few words to read from across the room. */
  headline: Schema.String,
  blocks: Schema.Array(CompanionDisplayBlock).check(
    Schema.isMaxLength(COMPANION_DISPLAY_MAX_BLOCKS),
  ),
});
export type CompanionDisplay = typeof CompanionDisplay.Type;
