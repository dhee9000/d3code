import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

/**
 * The environment that serves the features an official T3 Code server lacks, whichever
 * environment hosts the thread on screen: this computer's own when it is a home, else the first
 * saved one that is.
 */
export function selectHomeEnvironmentId(input: {
  readonly localEnvironmentId: EnvironmentId | null;
  readonly savedEnvironmentIds: Iterable<EnvironmentId>;
  /** Connected, and its server advertises `companionHome`. */
  readonly isHome: (environmentId: EnvironmentId) => boolean;
}): EnvironmentId | null {
  if (input.localEnvironmentId !== null && input.isHome(input.localEnvironmentId))
    return input.localEnvironmentId;
  for (const environmentId of input.savedEnvironmentIds)
    if (input.isHome(environmentId)) return environmentId;
  return null;
}
