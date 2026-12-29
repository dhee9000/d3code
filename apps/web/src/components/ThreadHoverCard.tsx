import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { appFlavorName, OFFICIAL_APP_FLAVOR_ID } from "@t3tools/shared/appFlavor";
import { useGT } from "gt-react";
import type { ComponentProps, ReactNode } from "react";
import { T3Wordmark } from "./T3Wordmark";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";
import { TooltipPopup } from "./ui/tooltip";
import { cn } from "~/lib/utils";
import { useServerConfigs } from "~/state/entities";
import { textDirection } from "~/textDirection";

const HOVER_CARD_CLASS_NAME = "max-w-80 text-left whitespace-normal";

export function ThreadHoverCardPopup({ className, ...props }: ComponentProps<typeof TooltipPopup>) {
  return (
    <TooltipPopup {...props} variant="glass" className={cn(HOVER_CARD_CLASS_NAME, className)} />
  );
}

/** A thread hover card on `render`, drawn by the shared tooltip so a list of rows mounts none. */
export function ThreadHoverCardTrigger({
  card,
  side = "right",
  align = "start",
  sideOffset = 4,
  ...props
}: Omit<ComponentProps<typeof SharedTooltipTrigger>, "label" | "variant" | "className"> & {
  card: ReactNode;
}) {
  return (
    <SharedTooltipTrigger
      {...props}
      label={card}
      side={side}
      align={align}
      sideOffset={sideOffset}
      variant="glass"
      className={HOVER_CARD_CLASS_NAME}
    />
  );
}

/** Which app the thread's server is. Nothing until that server has described itself. */
export function ThreadHoverCardFlavor({ environmentId }: { environmentId: EnvironmentId }) {
  const gt = useGT();
  const descriptor = useServerConfigs().get(environmentId)?.environment;
  if (descriptor === undefined) return null;
  const flavor = descriptor.flavor ?? OFFICIAL_APP_FLAVOR_ID;
  return (
    <div className="flex min-w-0 items-center gap-2">
      <T3Wordmark aria-hidden flavor={flavor} className="w-3 shrink-0 text-muted-foreground" />
      <div className="min-w-0 truncate text-foreground/75">
        {gt`Runs on ${{ app: appFlavorName(flavor) }}`}
      </div>
    </div>
  );
}

export function ThreadHoverCard({
  title,
  children,
  footer,
}: {
  title: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 max-w-80 flex-col gap-2 px-1 py-2">
      <div
        className="min-w-0 truncate text-xs leading-tight font-medium text-foreground"
        dir={textDirection(title)}
      >
        {title}
      </div>
      <div className="grid gap-1.5 pl-0.5 text-xs text-muted-foreground">{children}</div>
      {footer}
    </div>
  );
}
