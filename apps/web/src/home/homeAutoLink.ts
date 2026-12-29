import { useAtomValue } from "@effect/atom-react";
import { connectionRoutes, routeHttpBaseUrl } from "@t3tools/client-runtime/connection";
import { linkableMachines, offersLinkedEnvironments } from "@t3tools/client-runtime/link-request";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AuthAccessWriteScope } from "@t3tools/contracts/auth";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { PeerLinkCreateInput } from "@t3tools/contracts/peerLink";
import { isLocalLoopbackHost } from "@t3tools/shared/hostClassification";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { getMessages, msg } from "gt-react";

import { toastManager } from "../components/ui/toast";
import {
  readLocalStorageValue,
  subscribeLocalStorageKey,
  writeLocalStorageValue,
} from "../hooks/useLocalStorage";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { clientHostEnvironmentAtom } from "../state/clientHostEnvironment";
import { peerLinkEnvironment } from "../state/peerLinks";
import { mintPairingCodeOn } from "../state/peerPairingCode";
import { environmentPresentations } from "../state/presentation";
import { relayEnvironmentDiscovery } from "../state/relay";
import { environmentSession, sessionHasScope } from "../state/session";
import {
  attemptAutoLink,
  type AutoLinkFailure,
  autoLinkFailureText,
  autoLinkSkip,
  type AutoLinkSkip,
} from "./autoLink";
import { homeEnvironmentIdAtom } from "./homeEnvironment";

const SETTING_KEY = "d3code:home-auto-link:v1";
const Setting = Schema.Struct({
  enabled: Schema.Boolean,
  /** Environments the user unlinked from home: they stay unlinked until linked again by hand. */
  excluded: Schema.Array(EnvironmentId),
});
type Setting = typeof Setting.Type;
const DEFAULT_SETTING: Setting = { enabled: true, excluded: [] };

const readSetting = () => readLocalStorageValue(SETTING_KEY, DEFAULT_SETTING, Setting);
const updateSetting = (update: (setting: Setting) => Setting) =>
  writeLocalStorageValue(SETTING_KEY, update, DEFAULT_SETTING, Setting);

const settingAtom = Atom.make((get) => {
  get.addFinalizer(subscribeLocalStorageKey(SETTING_KEY, () => get.setSelf(readSetting())));
  return readSetting();
}).pipe(Atom.withLabel("web-home-auto-link:setting"));

export type HomeLinkAttempt =
  | { readonly kind: "linking" }
  | { readonly kind: "failed"; readonly failure: AutoLinkFailure };

/** This app session's attempts by environment. A failure stays until the user retries. */
const attemptsAtom = Atom.make<ReadonlyMap<EnvironmentId, HomeLinkAttempt>>(new Map()).pipe(
  Atom.keepAlive,
  Atom.withLabel("web-home-auto-link:attempts"),
);

export interface HomeLinkTarget {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly skip: AutoLinkSkip | null;
  readonly attempt: HomeLinkAttempt | null;
  readonly urls: ReadonlyArray<string>;
  readonly sameMachineUrls: ReadonlyArray<string>;
}

export interface HomeLinkPlan {
  readonly enabled: boolean;
  readonly home: { readonly environmentId: EnvironmentId; readonly label: string } | null;
  readonly targets: ReadonlyArray<HomeLinkTarget>;
}

const isLoopbackUrl = (url: string) => {
  const hostname = URL.parse(url)?.hostname;
  return hostname !== undefined && isLocalLoopbackHost(hostname);
};

/** Home, and where each of the client's other environments stands with it. */
const homeLinkPlanAtom = Atom.make((get): HomeLinkPlan => {
  const setting = get(settingAtom);
  const homeId = get(homeEnvironmentIdAtom);
  const presentations = get(environmentPresentations.presentationsAtom);
  const homePresentation = homeId === null ? undefined : presentations.get(homeId);
  if (homeId === null || homePresentation === undefined) {
    return { enabled: setting.enabled, home: null, targets: [] };
  }
  const writable = (environmentId: EnvironmentId) =>
    sessionHasScope(get(environmentSession.sessionStateAtom(environmentId)), AuthAccessWriteScope);
  const offersLinks = offersLinkedEnvironments(homePresentation.serverConfig);
  const names = offersLinks
    ? get(peerLinkEnvironment.names({ environmentId: homeId, input: {} }))
    : null;
  const home = {
    environmentId: homeId,
    offersLinks,
    writable: writable(homeId),
    links:
      names !== null && AsyncResult.isSuccess(names)
        ? new Set(names.value.links.map((link) => link.environmentId))
        : null,
  };
  const environments = [...presentations].map(([environmentId, presentation]) => ({
    ...presentation,
    environmentId,
  }));
  const machines = linkableMachines({
    environments,
    threadEnvironmentId: homeId,
    links: [],
    connect: get(relayEnvironmentDiscovery.stateValueAtom).environments,
  });
  // Loopback here is loopback for home only when both sit on this machine.
  const homeIsHere = get(clientHostEnvironmentAtom(homeId));
  const attempts = get(attemptsAtom);
  const excluded = new Set(setting.excluded);
  return {
    enabled: setting.enabled,
    home: { environmentId: homeId, label: homePresentation.entry.target.label },
    targets: environments
      .filter(({ environmentId }) => environmentId !== homeId)
      .map((environment) => {
        const { environmentId } = environment;
        const connected = environment.connection.phase === "connected";
        return {
          environmentId,
          label: environment.entry.target.label,
          skip: autoLinkSkip({
            enabled: setting.enabled,
            excluded: excluded.has(environmentId),
            home,
            target: {
              environmentId,
              connected,
              companionHome:
                environment.serverConfig?.environment.capabilities.companionHome === true,
              writable: connected && writable(environmentId),
            },
          }),
          attempt: attempts.get(environmentId) ?? null,
          urls: machines.find((machine) => machine.environmentId === environmentId)?.urls ?? [],
          sameMachineUrls: homeIsHere
            ? connectionRoutes(environment.entry).flatMap((route) => {
                // A relay or an SSH tunnel is this client's own way in, not an address.
                if (route.target._tag === "RelayConnectionTarget") return [];
                if (route.target._tag === "SshConnectionTarget") return [];
                const url = routeHttpBaseUrl(route);
                return url !== null && isLoopbackUrl(url) ? [url] : [];
              })
            : [],
        };
      }),
  };
}).pipe(Atom.withLabel("web-home-auto-link:plan"));

export function useHomeLinkPlan(): HomeLinkPlan {
  return useAtomValue(homeLinkPlanAtom);
}

export function setHomeAutoLinkEnabled(enabled: boolean): void {
  updateSetting((setting) => ({ ...setting, enabled }));
}

const setAttempt = (environmentId: EnvironmentId, attempt: HomeLinkAttempt | null) =>
  appAtomRegistry.update(attemptsAtom, (attempts) => {
    const next = new Map(attempts);
    if (attempt === null) next.delete(environmentId);
    else next.set(environmentId, attempt);
    return next;
  });

// The link input holds the pairing code, so a failure is never written to the console.
const quiet = { reportFailure: false, reportDefect: false };

async function link(home: NonNullable<HomeLinkPlan["home"]>, target: HomeLinkTarget) {
  setAttempt(target.environmentId, { kind: "linking" });
  const outcome = await attemptAutoLink({
    target,
    mint: mintPairingCodeOn,
    link: async (input: PeerLinkCreateInput) => {
      const linked = await runAtomCommand(
        appAtomRegistry,
        peerLinkEnvironment.link,
        { environmentId: home.environmentId, input },
        quiet,
      );
      return linked._tag === "Success"
        ? Result.succeed(linked.value)
        : Result.fail(squashAtomCommandFailure(linked));
    },
    unlink: (environmentId) =>
      runAtomCommand(
        appAtomRegistry,
        peerLinkEnvironment.unlink,
        { environmentId: home.environmentId, input: { environmentId } },
        quiet,
      ),
  });
  const names = { home: home.label, target: target.label };
  const m = await getMessages();
  if (outcome.kind === "linked") {
    setAttempt(target.environmentId, null);
    toastManager.add({
      type: "success",
      title: m(msg`Linked ${{ home: names.home }} to ${{ target: names.target }}`),
      description: m(
        msg`${{ home: names.home }} can now provide D3 features for threads there, with full access.`,
      ),
    });
    return;
  }
  setAttempt(target.environmentId, outcome);
  toastManager.add({
    type: "error",
    title: m(msg`Could not link ${{ home: names.home }} to ${{ target: names.target }}`),
    description: autoLinkFailureText(outcome.failure, names, m),
  });
}

/** One attempt per home and environment in an app session; only the user starts another. */
const attempted = new Set<string>();

function linkWhatIsReady(plan: HomeLinkPlan): void {
  const { home } = plan;
  if (home === null) return;
  for (const target of plan.targets) {
    const key = `${home.environmentId}\n${target.environmentId}`;
    if (target.skip !== null || attempted.has(key)) continue;
    // Addresses arrive after the connection does; an attempt without one fails for the session.
    if (target.urls.length === 0 && target.sameMachineUrls.length === 0) continue;
    attempted.add(key);
    void link(home, target);
  }
}

/**
 * Links home to each environment this app is connected to: as one is added, and for those
 * already saved once home connects.
 */
export function startHomeAutoLink(): void {
  appAtomRegistry.subscribe(homeLinkPlanAtom, linkWhatIsReady, { immediate: true });
}

/** The user asked for the link, so being off or unlinked before does not hold it back. */
export function linkHomeTo(environmentId: EnvironmentId): void {
  const plan = appAtomRegistry.get(homeLinkPlanAtom);
  const target = plan.targets.find((candidate) => candidate.environmentId === environmentId);
  if (plan.home === null || target === undefined || target.attempt?.kind === "linking") return;
  if (target.skip !== null && target.skip !== "off" && target.skip !== "excluded") return;
  attempted.add(`${plan.home.environmentId}\n${environmentId}`);
  updateSetting((setting) => ({
    ...setting,
    excluded: setting.excluded.filter((excluded) => excluded !== environmentId),
  }));
  void link(plan.home, target);
}

/** A link the user removed from home stays removed, instead of coming back on the next launch. */
export function noteUnlinked(linkingEnvironmentId: EnvironmentId, environmentId: EnvironmentId) {
  if (appAtomRegistry.get(homeEnvironmentIdAtom) !== linkingEnvironmentId) return;
  setAttempt(environmentId, null);
  updateSetting((setting) => ({
    ...setting,
    excluded: [...new Set([...setting.excluded, environmentId])],
  }));
}
