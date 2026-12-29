import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ThreadStatusSummaryInput } from "@t3tools/contracts/threadStatusSummary";

export interface ThreadSummaryRoute {
  /** The environment the client asks. */
  readonly rpcEnvironmentId: EnvironmentId;
  readonly input: ThreadStatusSummaryInput;
}

/**
 * Where a thread's status summary comes from: its own environment when that writes summaries,
 * else home when home is linked to it. Null when neither can.
 */
export function selectThreadSummaryRoute(input: {
  readonly thread: { readonly id: ThreadId; readonly environmentId: EnvironmentId };
  /** Connected to, and its server writes thread summaries. */
  readonly summarizes: (environmentId: EnvironmentId) => boolean;
  readonly homeEnvironmentId: EnvironmentId | null;
  readonly homeLinks: ReadonlySet<EnvironmentId>;
}): ThreadSummaryRoute | null {
  const { thread, homeEnvironmentId } = input;
  if (input.summarizes(thread.environmentId)) {
    return { rpcEnvironmentId: thread.environmentId, input: { threadId: thread.id } };
  }
  if (
    homeEnvironmentId === null ||
    !input.summarizes(homeEnvironmentId) ||
    !input.homeLinks.has(thread.environmentId)
  ) {
    return null;
  }
  return {
    rpcEnvironmentId: homeEnvironmentId,
    input: { threadId: thread.id, environmentId: thread.environmentId },
  };
}
