import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";

import { environmentCatalog } from "../connection/catalog";
import { environmentPresentations, environmentSummaries } from "../state/presentation";
import { localEnvironmentIdAtom } from "../state/primaryEnvironment";
import { selectHomeEnvironmentId } from "./selectHomeEnvironment";

export const homeEnvironmentIdAtom = Atom.make((get) => {
  // Server configurations stay cached while an environment is away, so connection is asked apart.
  const connected = new Set(get(environmentSummaries.connectedEnvironmentIdsAtom));
  const configs = get(environmentPresentations.serverConfigsAtom);
  return selectHomeEnvironmentId({
    localEnvironmentId: get(localEnvironmentIdAtom),
    savedEnvironmentIds: get(environmentCatalog.catalogValueAtom).entries.keys(),
    isHome: (environmentId) =>
      connected.has(environmentId) &&
      configs.get(environmentId)?.environment.capabilities.companionHome === true,
  });
}).pipe(Atom.withLabel("web-home-environment-id"));

export function useHomeEnvironmentId(): EnvironmentId | null {
  return useAtomValue(homeEnvironmentIdAtom);
}
