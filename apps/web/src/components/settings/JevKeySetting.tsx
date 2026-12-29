import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, useGT } from "gt-react";

import { useHomeEnvironmentId } from "../../home/homeEnvironment";
import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { Button } from "../ui/button";
import { SecretInput } from "./SecretInput";
import { SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

function JevKeyRow({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const setting = useSearchableSetting();
  // A saved key arrives redacted and a secret reference as an object; only unset is empty.
  const saved = useEnvironmentSettings(environmentId, (settings) => settings.jevApiKey !== "");
  const updateSettings = useUpdateEnvironmentSettings(environmentId);
  return (
    <SettingsRow
      {...setting("companion-board")}
      serverScoped
      description={gt`Jev is TypeSafe AI's decision model. With a key, the board asks it where each finished turn belongs: waiting on you, ready to look over, or done. Each question costs a fraction of a cent. Without a key, finished threads are sorted by status alone.`}
      status={saved ? gt`A key is saved.` : gt`No key saved.`}
      control={
        <div className="flex items-center gap-2">
          <div className="w-64 max-w-full">
            <SecretInput
              size="sm"
              aria-label={gt`Jev API key`}
              placeholder={gt`Enter API key`}
              value=""
              configured={saved}
              maxLength={4096}
              onCommit={(next) => updateSettings({ jevApiKey: next.trim() })}
            />
          </div>
          {saved ? (
            <Button size="sm" variant="ghost" onClick={() => updateSettings({ jevApiKey: "" })}>
              <T>Remove key</T>
            </Button>
          ) : null}
        </div>
      }
    />
  );
}

/** The key lives on the home environment, which is the one that places threads for the board. */
export function JevKeySetting() {
  const home = useHomeEnvironmentId();
  const primary = usePrimaryEnvironmentId();
  const environmentId = home ?? primary;
  return environmentId === null ? null : <JevKeyRow environmentId={environmentId} />;
}
