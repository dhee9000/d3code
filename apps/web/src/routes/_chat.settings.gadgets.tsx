import { createFileRoute } from "@tanstack/react-router";

import { GadgetsSettingsPanel } from "../components/settings/GadgetsSettingsPanel";

export const Route = createFileRoute("/_chat/settings/gadgets")({
  component: GadgetsSettingsPanel,
});
