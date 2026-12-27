import type { CompanionDisplayMood } from "@t3tools/contracts/companionDisplay";

import type { BoardTone } from "./boardState";

/** The weather one thread's state calls for when its summary did not name a mood. */
export function toneMood(tone: BoardTone): CompanionDisplayMood {
  if (tone === "attention" || tone === "failed") return "stuck";
  if (tone === "working") return "busy";
  return tone === "done" ? "celebrating" : "calm";
}

/** The weather over many threads: anyone waiting on the owner outweighs any amount of work. */
export function fleetMood(waiting: number, working: number): CompanionDisplayMood {
  if (waiting > 0) return "stuck";
  return working > 0 ? "busy" : "calm";
}
