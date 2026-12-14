import { useGT } from "gt-react";
import {
  ActivityIcon,
  CircleCheckIcon,
  Gamepad2Icon,
  HandIcon,
  LayoutGridIcon,
  MaximizeIcon,
  MoonIcon,
  XIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import {
  type CompanionView,
  setCompanionIdle,
  setCompanionMode,
  setCompanionView,
  toggleCompanionGuide,
  useCompanionGuideOpen,
} from "../../companion/companionMode";
import { isElectron } from "../../env";
import { cn, isMacPlatform } from "~/lib/utils";
import { Button } from "../ui/button";
import { SceneCycleButton } from "./ScenePicker";
import {
  type Controller,
  type ControllerGuideHint,
  ControllerHints,
  ControllerLegend,
} from "./ControllerGuide";

/** Room a view leaves at its top edge so the bar floating there covers none of its content. */
export const COMPANION_BAR_INSET = "pt-15";

// The desktop window on macOS draws its traffic lights over this corner.
const CLEARS_WINDOW_BUTTONS =
  isElectron && typeof navigator !== "undefined" && isMacPlatform(navigator.platform);

export interface CompanionBarProps {
  readonly view: CompanionView;
  readonly waiting: number;
  readonly working: number;
  readonly controller: Controller | null;
  readonly hints: ReadonlyArray<ControllerGuideHint>;
}

/**
 * The board's one line of chrome, floating over its top edge: what needs you, what the controller
 * does here, the page, and the way out.
 */
export function CompanionBar({
  view,
  waiting,
  working,
  controller,
  hints,
  pager,
}: CompanionBarProps & { readonly pager?: ReactNode }) {
  const gt = useGT();
  const legendOpen = useCompanionGuideOpen() && controller !== null;
  return (
    <>
      <div
        className={cn(
          "drag-region absolute inset-x-2 top-2 z-20 flex h-11 items-center gap-4 rounded-lg border border-border bg-background/85 pr-1.5 text-base font-medium backdrop-blur-md",
          CLEARS_WINDOW_BUTTONS ? "pl-21" : "pl-4",
        )}
      >
        <p className="flex shrink-0 items-center gap-4">
          {waiting === 0 ? null : (
            <span className="flex items-center gap-1.5 text-warning">
              <HandIcon aria-hidden className="size-4.5" />
              {gt`${String(waiting)} waiting on you`}
            </span>
          )}
          {working === 0 ? null : (
            <span className="flex items-center gap-1.5 text-info">
              <ActivityIcon aria-hidden className="size-4.5" />
              {gt`${String(working)} working`}
            </span>
          )}
          {waiting === 0 && working === 0 ? (
            <span className="flex items-center gap-1.5 font-normal text-muted-foreground">
              <CircleCheckIcon aria-hidden className="size-4.5" />
              {gt`Nothing needs you`}
            </span>
          ) : null}
        </p>
        <div className="hidden min-w-0 flex-1 justify-center font-normal md:flex">
          {controller === null ? null : <ControllerHints controller={controller} hints={hints} />}
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          {pager}
          <SceneCycleButton />
          <Button
            size="icon"
            variant="ghost"
            aria-label={gt`Show idle screen`}
            title={gt`Show idle screen`}
            onClick={() => setCompanionIdle(true)}
          >
            <MoonIcon />
          </Button>
          {controller === null ? null : (
            <Button
              size="icon"
              variant="ghost"
              aria-label={legendOpen ? gt`Hide all controls` : gt`Show all controls`}
              title={legendOpen ? gt`Hide all controls` : gt`Show all controls`}
              aria-pressed={legendOpen}
              aria-controls="companion-controller-legend"
              onClick={toggleCompanionGuide}
            >
              <Gamepad2Icon />
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setCompanionView(view === "overview" ? "thread" : "overview")}
          >
            {view === "overview" ? <MaximizeIcon /> : <LayoutGridIcon />}
            <span className="max-sm:sr-only">
              {view === "overview" ? gt`Open thread` : gt`All threads`}
            </span>
          </Button>
          <Button
            size="icon"
            variant="ghost"
            aria-label={gt`Exit companion view`}
            title={gt`Exit companion view`}
            onClick={() => setCompanionMode(false)}
          >
            <XIcon />
          </Button>
        </div>
      </div>
      {legendOpen ? (
        <div
          id="companion-controller-legend"
          className="absolute inset-x-2 top-15 z-20 max-h-[calc(100dvh-4.25rem)] overflow-y-auto rounded-lg border border-border bg-popover p-6 text-popover-foreground shadow-xl motion-safe:animate-step-in"
        >
          <ControllerLegend controller={controller} />
        </div>
      ) : null}
    </>
  );
}
