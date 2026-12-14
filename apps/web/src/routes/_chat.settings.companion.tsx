import { createFileRoute } from "@tanstack/react-router";

import { CompanionSettingsPanel } from "../components/settings/CompanionSettingsPanel";

export const Route = createFileRoute("/_chat/settings/companion")({
  component: CompanionSettingsPanel,
});
