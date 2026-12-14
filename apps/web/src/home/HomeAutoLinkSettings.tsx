import { linkBatchBlockLabel } from "@t3tools/client-runtime/link-batch";
import { useGT, useMessages } from "gt-react";

import { Button } from "../components/ui/button";
import { Switch } from "../components/ui/switch";
import { SettingsRow } from "../components/settings/settingsLayout";
import { autoLinkFailureText } from "./autoLink";
import {
  type HomeLinkPlan,
  type HomeLinkTarget,
  linkHomeTo,
  setHomeAutoLinkEnabled,
  useHomeLinkPlan,
} from "./homeAutoLink";

/**
 * Inside home's linked environments: the switch for linking on its own, and each environment
 * home is not linked to with what is in the way. Linked ones are the rows above, where Forget
 * unlinks them.
 */
export function HomeAutoLinkSettings() {
  const gt = useGT();
  const plan = useHomeLinkPlan();
  const { home } = plan;
  if (home === null) return null;
  return (
    <>
      <SettingsRow
        devicePreference
        title={gt`Link my environments to ${{ home: home.label }} automatically`}
        description={gt`Lets ${{ home: home.label }} provide D3 features (summaries, bots, gadgets) for threads on every environment this app connects to, with full access there.`}
        control={
          <Switch
            aria-label={gt`Link my environments to ${{ home: home.label }} automatically`}
            checked={plan.enabled}
            onCheckedChange={setHomeAutoLinkEnabled}
          />
        }
      />
      {plan.targets.map((target) => (
        <UnlinkedEnvironmentRow key={target.environmentId} home={home} target={target} />
      ))}
    </>
  );
}

function UnlinkedEnvironmentRow({
  home,
  target,
}: {
  readonly home: NonNullable<HomeLinkPlan["home"]>;
  readonly target: HomeLinkTarget;
}) {
  const gt = useGT();
  const m = useMessages();
  const { skip, attempt } = target;
  if (skip === "linked" || skip === "also_a_home" || skip === "links_unknown") return null;
  const failed = attempt?.kind === "failed";
  const linking = attempt?.kind === "linking";
  const canLink = skip === null || skip === "off" || skip === "excluded";
  const status = linking
    ? gt`Linking…`
    : failed
      ? autoLinkFailureText(attempt.failure, { home: home.label, target: target.label }, m)
      : skip === "home_no_access"
        ? gt`Not linked. Your session on ${{ home: home.label }} cannot create links.`
        : skip === "not_connected" || skip === "no_access"
          ? gt`Not linked. ${{ reason: linkBatchBlockLabel(skip, m) }}.`
          : gt`Not linked to ${{ home: home.label }}.`;
  return (
    <SettingsRow
      title={target.label}
      description={status}
      control={
        canLink ? (
          <Button
            size="xs"
            variant="outline"
            disabled={linking}
            onClick={() => linkHomeTo(target.environmentId)}
          >
            {failed ? gt`Retry` : gt({ context: "verb, links an environment" })`Link`}
          </Button>
        ) : null
      }
    />
  );
}
