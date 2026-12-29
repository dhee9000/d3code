import { CompanionScene } from "@t3tools/contracts/settings";
import { msg, useGT, useMessages } from "gt-react";

import { SCENE_SWATCH } from "../../companion/scenes";
import {
  getClientSettings,
  updateClientSettings,
  useClientSettings,
} from "../../hooks/useSettings";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";

const SCENE_NAMES = {
  blueprint: msg({ context: "name of an animated backdrop: drafting marks" })`Blueprint`,
  rainfall: msg({ context: "name of an animated backdrop: falling rain" })`Rainfall`,
  tidepool: msg({ context: "name of an animated backdrop: drifting waves" })`Tidepool`,
  campfire: msg({ context: "name of an animated backdrop: rising embers" })`Campfire`,
  still: msg({ context: "name of the choice with no animated backdrop" })`Still`,
} satisfies Record<CompanionScene, unknown>;

const SCENES = CompanionScene.literals;

export function useCompanionScene(): CompanionScene {
  return useClientSettings((settings) => settings.companionScene);
}

/** Moves this device to the next scene, wrapping at the end. */
export function cycleCompanionScene(): CompanionScene {
  const current = getClientSettings().companionScene;
  const next = SCENES[(SCENES.indexOf(current) + 1) % SCENES.length] ?? "blueprint";
  void updateClientSettings({ companionScene: next });
  return next;
}

function SceneSwatch({ scene }: { readonly scene: CompanionScene }) {
  return (
    <span aria-hidden className="font-mono text-xs whitespace-pre text-muted-foreground">
      {SCENE_SWATCH[scene]}
    </span>
  );
}

/** One button on a companion surface: shows the scene in use, and a press moves to the next. */
export function SceneCycleButton() {
  const gt = useGT();
  const messages = useMessages();
  const scene = useCompanionScene();
  const name = messages(SCENE_NAMES[scene]);
  return (
    <Button
      size="sm"
      variant="ghost"
      title={gt`Scene: ${{ name }}. Press for the next one.`}
      aria-label={gt`Scene: ${{ name }}. Press for the next one.`}
      onClick={cycleCompanionScene}
    >
      <SceneSwatch scene={scene} />
      <span className="max-lg:sr-only">{name}</span>
    </Button>
  );
}

export function SceneSelect() {
  const gt = useGT();
  const messages = useMessages();
  const scene = useCompanionScene();
  return (
    <Select
      value={scene}
      onValueChange={(value) => {
        if (value) void updateClientSettings({ companionScene: value });
      }}
    >
      <SelectTrigger size="sm" aria-label={gt`Scene`} className="w-48">
        <SelectValue>{messages(SCENE_NAMES[scene])}</SelectValue>
      </SelectTrigger>
      <SelectPopup align="end" alignItemWithTrigger={false}>
        {SCENES.map((option) => (
          <SelectItem key={option} value={option}>
            <span className="flex w-full items-center justify-between gap-4">
              {messages(SCENE_NAMES[option])}
              <SceneSwatch scene={option} />
            </span>
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}
