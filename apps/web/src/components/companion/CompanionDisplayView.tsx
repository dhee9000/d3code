import type { CompanionDisplay, CompanionDisplayBlock } from "@t3tools/contracts/companionDisplay";
import { CheckIcon } from "lucide-react";

import { cn } from "~/lib/utils";

type Block<T extends CompanionDisplayBlock["type"]> = Extract<CompanionDisplayBlock, { type: T }>;

const CALLOUT_TONE: Readonly<Record<Block<"callout">["tone"], string>> = {
  info: "border-info/50 bg-info/8",
  success: "border-success/50 bg-success/8",
  warning: "border-warning/50 bg-warning/8",
  danger: "border-destructive/50 bg-destructive/8",
};

function Steps({ block }: { readonly block: Block<"steps"> }) {
  return (
    <ol className="flex flex-col gap-2">
      {block.items.map((step, index) => (
        <li
          // oxlint-disable-next-line react/no-array-index-key -- a plan's steps have no identity but their order
          key={index}
          aria-current={step.state === "active" ? "step" : undefined}
          className={cn(
            "flex items-start gap-4 text-2xl leading-snug sm:text-3xl",
            step.state === "todo" && "text-muted-foreground",
            step.state === "done" && "text-muted-foreground line-through decoration-1",
          )}
        >
          <span
            aria-hidden
            className={cn(
              "mt-1.5 flex size-6 shrink-0 items-center justify-center rounded-full border-2 sm:mt-2",
              step.state === "done" &&
                "border-(--scene-accent) bg-(--scene-accent) text-background",
              step.state === "active" && "border-(--scene-accent)",
              step.state === "todo" && "border-border",
            )}
          >
            {step.state === "done" ? <CheckIcon className="size-4" strokeWidth={3} /> : null}
            {step.state === "active" ? (
              <span className="size-2.5 rounded-full bg-(--scene-accent)" />
            ) : null}
          </span>
          <span dir="auto" className="line-clamp-2 min-w-0">
            {step.text}
          </span>
        </li>
      ))}
    </ol>
  );
}

function Facts({ block }: { readonly block: Block<"facts"> }) {
  return (
    <dl className="flex flex-wrap gap-x-10 gap-y-3">
      {block.items.map((fact, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- the model's facts carry no id and two may share a label
        <div key={index} className="flex min-w-0 flex-col">
          <dt dir="auto" className="truncate text-lg text-muted-foreground sm:text-xl">
            {fact.label}
          </dt>
          <dd dir="auto" className="truncate text-2xl font-medium tabular-nums sm:text-3xl">
            {fact.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Callout({ block }: { readonly block: Block<"callout"> }) {
  return (
    <p
      dir="auto"
      className={cn(
        "line-clamp-3 rounded-lg border px-5 py-3 text-2xl leading-snug sm:text-3xl",
        CALLOUT_TONE[block.tone],
      )}
    >
      {block.text}
    </p>
  );
}

function Choices({ block }: { readonly block: Block<"choices"> }) {
  return (
    <div className="flex flex-col gap-3">
      <p dir="auto" className="line-clamp-3 text-2xl leading-snug sm:text-3xl">
        {block.question}
      </p>
      <ol className="flex flex-wrap gap-2">
        {block.options.map((option, index) => (
          <li
            // oxlint-disable-next-line react/no-array-index-key -- options are told apart by their letter, which is their order
            key={index}
            className="flex max-w-full items-center gap-3 rounded-lg border border-border bg-background/70 py-2 pr-4 pl-2 text-xl sm:text-2xl"
          >
            <span
              aria-hidden
              className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted font-mono text-lg"
            >
              {String.fromCharCode(65 + index)}
            </span>
            <span dir="auto" className="truncate">
              {option}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function DisplayBlock({ block }: { readonly block: CompanionDisplayBlock }) {
  switch (block.type) {
    case "steps":
      return <Steps block={block} />;
    case "facts":
      return <Facts block={block} />;
    case "callout":
      return <Callout block={block} />;
    case "choices":
      return <Choices block={block} />;
  }
}

/** The screen the summary model laid out, in this app's own shapes. */
export function CompanionDisplayView({ display }: { readonly display: CompanionDisplay }) {
  return (
    <div className="flex max-w-6xl min-w-0 flex-col gap-5">
      <p dir="auto" className="line-clamp-3 text-2xl leading-snug sm:text-3xl">
        {display.headline}
      </p>
      {display.blocks.map((block, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- blocks have no id; a new summary replaces the whole list
        <div key={`${index}:${block.type}`} className="motion-safe:animate-step-in">
          <DisplayBlock block={block} />
        </div>
      ))}
    </div>
  );
}
