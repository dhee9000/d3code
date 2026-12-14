import { part, plural, useGT } from "gt-react";

import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { IDLE_MINUTE_OPTIONS } from "./idleArbitration";

/** How long the companion view waits without input before it shows its idle screen. */
export function IdleTimeoutSelect() {
  const gt = useGT();
  const minutes = useClientSettings((settings) => settings.companionIdleMinutes);
  const label = (count: number) =>
    count === 0
      ? gt({ context: "the idle screen never starts by itself" })`Never`
      : gt`${plural(
          { count },
          {
            one: part`After ${{ count }} minute`,
            other: part`After ${{ count }} minutes`,
          },
        )}`;
  return (
    <Select
      value={String(minutes)}
      onValueChange={(value) => {
        if (value) void updateClientSettings({ companionIdleMinutes: Number(value) });
      }}
    >
      <SelectTrigger size="sm" aria-label={gt`Idle screen`} className="w-48">
        <SelectValue>{label(minutes)}</SelectValue>
      </SelectTrigger>
      <SelectPopup align="end" alignItemWithTrigger={false}>
        {IDLE_MINUTE_OPTIONS.map((option) => (
          <SelectItem key={option} value={String(option)}>
            {label(option)}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}
