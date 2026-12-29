import {
  type LinkBatchFailure,
  linkBatchFailureLabel,
  linkWithMintedCode,
} from "@t3tools/client-runtime/link-batch";
import type { AuthMcpClientAccess } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { PeerLinkCreateInput } from "@t3tools/contracts/peerLink";
import * as Result from "effect/Result";
import { msg } from "gt-react";

import type { MessageResolver } from "../i18n/messages";

/** Home works on the other environment's threads as its user would, so the link is never fenced. */
const HOME_LINK_ACCESS: AuthMcpClientAccess = "full-access";

/** Why home is not linked to an environment on its own. Null: nothing is in the way. */
export type AutoLinkSkip =
  | "no_home"
  | "is_home"
  | "also_a_home"
  | "off"
  | "excluded"
  | "home_links_off"
  | "home_no_access"
  | "not_connected"
  | "no_access"
  | "links_unknown"
  | "linked";

export function autoLinkSkip(input: {
  readonly enabled: boolean;
  /** The user unlinked this environment from home, which holds until they link it again. */
  readonly excluded: boolean;
  readonly home: {
    readonly environmentId: EnvironmentId;
    readonly offersLinks: boolean;
    /** The client's session there may create links: `access:write`. */
    readonly writable: boolean;
    /** The environments it links to, or null until it has said. */
    readonly links: ReadonlySet<EnvironmentId> | null;
  } | null;
  readonly target: {
    readonly environmentId: EnvironmentId;
    readonly connected: boolean;
    readonly companionHome: boolean;
    /** The client's session there may create pairing codes: `access:write`. */
    readonly writable: boolean;
  };
}): AutoLinkSkip | null {
  const { home, target } = input;
  if (home === null) return "no_home";
  if (target.environmentId === home.environmentId) return "is_home";
  if (target.companionHome) return "also_a_home";
  if (!home.offersLinks) return "home_links_off";
  if (home.links === null) return "links_unknown";
  if (home.links.has(target.environmentId)) return "linked";
  if (!home.writable) return "home_no_access";
  if (!target.connected) return "not_connected";
  if (!target.writable) return "no_access";
  if (!input.enabled) return "off";
  if (input.excluded) return "excluded";
  return null;
}

export interface AutoLinkFailure {
  readonly kind: LinkBatchFailure | "labs_off" | "no_address";
  /** The linking server's own account of it, when it gave one. */
  readonly detail: string | null;
}

export type AutoLinkOutcome =
  | { readonly kind: "linked" }
  | { readonly kind: "failed"; readonly failure: AutoLinkFailure };

// What T3 Code before v0.1.16 answers a link's sign-in with while its Labs switch is off.
const LABS_OFF_ANSWER = "Linked environments is off";

const failed = (kind: LinkBatchFailure, detail: string | null): AutoLinkOutcome => ({
  kind: "failed",
  failure:
    kind === "code_refused" && detail?.includes(LABS_OFF_ANSWER)
      ? { kind: "labs_off", detail: null }
      : { kind, detail },
});

/**
 * Links home to `target` once. Its addresses another machine can reach come first, each checked
 * to answer as the target. `sameMachineUrls` are the target's loopback addresses, given only
 * when home runs on the client's own machine: the server refuses to name a machine at loopback,
 * so that link is made by address alone and undone unless the target is what answered.
 */
export async function attemptAutoLink(input: {
  readonly target: {
    readonly environmentId: EnvironmentId;
    readonly label: string;
    readonly urls: ReadonlyArray<string>;
    readonly sameMachineUrls: ReadonlyArray<string>;
  };
  readonly mint: (
    environmentId: EnvironmentId,
    access: AuthMcpClientAccess,
  ) => Promise<Result.Result<string, unknown>>;
  readonly link: (
    input: PeerLinkCreateInput,
  ) => Promise<Result.Result<{ readonly environmentId: EnvironmentId }, unknown>>;
  readonly unlink: (environmentId: EnvironmentId) => Promise<unknown>;
}): Promise<AutoLinkOutcome> {
  const { target } = input;
  const attempt = { access: HOME_LINK_ACCESS, mint: input.mint };
  let named: AutoLinkOutcome | null = null;
  if (target.urls.length > 0) {
    const outcome = await linkWithMintedCode({ ...attempt, machine: target, link: input.link });
    if (outcome.kind === "linked") return outcome;
    named = failed(outcome.failure, outcome.detail);
    if (outcome.failure !== "unreachable") return named;
  }
  if (target.sameMachineUrls.length === 0) {
    return named ?? { kind: "failed", failure: { kind: "no_address", detail: null } };
  }
  let stranger = false;
  const outcome = await linkWithMintedCode({
    ...attempt,
    machine: { ...target, urls: target.sameMachineUrls },
    link: async ({ expectedEnvironmentId: _id, expectedLabel: _label, ...byAddress }) => {
      const linked = await input.link(byAddress);
      if (Result.isFailure(linked) || linked.success.environmentId === target.environmentId) {
        return linked;
      }
      stranger = true;
      await input.unlink(linked.success.environmentId);
      return Result.fail(null);
    },
  });
  if (outcome.kind === "linked") return outcome;
  return stranger ? failed("wrong_environment", null) : failed(outcome.failure, outcome.detail);
}

export function autoLinkFailureText(
  failure: AutoLinkFailure,
  names: { readonly home: string; readonly target: string },
  resolve: MessageResolver,
): string {
  switch (failure.kind) {
    case "labs_off":
      return resolve(
        msg`Linked environments is switched off on ${{ target: names.target }}. Update T3 Code there, or switch on Settings → Labs → Linked environments there, then retry.`,
      );
    case "no_address":
      return resolve(
        msg`This app has no address for ${{ target: names.target }} that ${{ home: names.home }} can reach.`,
      );
    default:
      return failure.detail ?? linkBatchFailureLabel(failure.kind, resolve);
  }
}
