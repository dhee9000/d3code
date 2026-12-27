import {
  formatExpiresInLabel,
  formatRelativeTimeLabel,
} from "@t3tools/client-runtime/relative-time";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { AuthAccessWriteScope, AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  GADGET_NAME_MAX_LENGTH,
  type Gadget,
  type GadgetPairingCode,
  type GadgetPermissions,
  type GadgetSettings,
  type GadgetUpdateInput,
} from "@t3tools/contracts/gadget";
import { resolveEnvironmentMachineKind } from "@t3tools/contracts/server";
import { CheckIcon, ChevronDownIcon, CpuIcon, PlusIcon } from "lucide-react";
import { T, Var, getMessages, msg, part, plural, useGT, useMessages } from "gt-react";

import type { MessageResolver } from "~/i18n/messages";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { requestConfirmDialog } from "~/confirmDialog";
import { useProjects } from "~/state/entities";
import { gadgetEnvironment } from "~/state/gadgets";
import { useEnvironmentQuery } from "~/state/query";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";

import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { useNowSecond } from "../../hooks/useNowSecond";
import { cn } from "../../lib/utils";
import { ConnectionStatusDot } from "../ConnectionStatusDot";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { Input } from "../ui/input";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { ITEM_ROW_CLASSNAME, ITEM_ROW_INNER_CLASSNAME } from "./itemRows";
import { SettingsPageContainer, SettingsSection } from "./settingsLayout";
import { GadgetDeviceSettings } from "./GadgetDeviceSettings";
import { useSearchableSetting } from "./settingsSearch";
import { settingsScopeEnvironmentLabel } from "./settingsScopeAxis";
import { useAccessEnvironment } from "./useAccessEnvironment";

const LIST_REFRESH_MS = 5_000;
const PAIRING_LIST_REFRESH_MS = 2_000;

const PERMISSION_OPTIONS = [
  {
    key: "respond",
    title: msg("Approve and decline requests"),
    description: msg("Answer an agent's approval requests from the gadget."),
  },
  {
    key: "stop",
    title: msg("Stop threads"),
    description: msg("Interrupt a running thread from the gadget."),
  },
  {
    key: "send",
    title: msg("Send dictated messages"),
    description: msg(
      "Lets the gadget put text into your threads, such as a message spoken into its microphone.",
    ),
  },
] as const satisfies ReadonlyArray<{
  key: keyof GadgetPermissions;
  title: string;
  description: string;
}>;

/** Read aloud in two groups of four; the gadget takes the code without the space. */
function groupPairingCode(code: string): string {
  const middle = Math.ceil(code.length / 2);
  return `${code.slice(0, middle)} ${code.slice(middle)}`;
}

function commandFailureMessage(
  result: AtomCommandResult<unknown, unknown>,
  resolveMessage: MessageResolver,
): string | null {
  if (result._tag === "Success" || isAtomCommandInterrupted(result)) return null;
  const error = squashAtomCommandFailure(result);
  return error instanceof Error
    ? (thrownErrorMessage(error, resolveMessage) ?? error.message)
    : resolveMessage(msg("The environment request failed."));
}

async function reportGadgetFailure(
  title: string,
  result: AtomCommandResult<unknown, unknown>,
): Promise<void> {
  const description = commandFailureMessage(result, await getMessages());
  if (description === null) return;
  toastManager.add(stackedThreadToast({ type: "error", title, description }));
}

function PairingCodeRow({
  pairing,
  isCreating,
  onNewCode,
  onDismiss,
}: {
  readonly pairing: GadgetPairingCode;
  readonly isCreating: boolean;
  readonly onNewCode: () => void;
  readonly onDismiss: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const nowMs = useNowSecond();
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  const expired = new Date(pairing.expiresAt).getTime() <= nowMs;
  const simulatorCommand = `gadget-sim --pair ${pairing.code}`;

  return (
    <div className={ITEM_ROW_CLASSNAME}>
      <div className={ITEM_ROW_INNER_CLASSNAME}>
        <div className="min-w-0 flex-1 space-y-2">
          <h3 className="text-sm font-medium text-foreground">
            <T>Pairing code</T>
          </h3>
          <output
            aria-label={gt`Pairing code ${{ code: groupPairingCode(pairing.code) }}`}
            className={cn(
              "block font-mono text-3xl font-semibold tracking-widest",
              expired ? "text-muted-foreground/50 line-through" : "text-foreground select-all",
            )}
          >
            {groupPairingCode(pairing.code)}
          </output>
          <p className="text-xs text-muted-foreground">
            {expired
              ? gt`This code expired. Get a new one to pair the gadget.`
              : formatExpiresInLabel(pairing.expiresAt, nowMs, m)}
          </p>
          {expired ? null : (
            <div className="space-y-1 text-xs text-muted-foreground">
              <p>
                <T>Enter this code on the gadget. It works once.</T>
              </p>
              <p>
                <T>
                  For the simulator, run{" "}
                  <code className="rounded bg-muted px-1 py-0.5 font-mono text-foreground/85">
                    <Var>{simulatorCommand}</Var>
                  </code>
                </T>
              </p>
            </div>
          )}
        </div>
        <div className="flex w-full shrink-0 items-center gap-2 sm:w-auto sm:justify-end">
          {expired ? (
            <Button size="xs" variant="outline" disabled={isCreating} onClick={onNewCode}>
              <T>New code</T>
            </Button>
          ) : (
            <Button
              size="xs"
              variant="outline"
              onClick={() => copyToClipboard(pairing.code, undefined)}
            >
              {isCopied ? <CheckIcon aria-hidden /> : null}
              {isCopied ? gt`Copied` : gt`Copy code`}
            </Button>
          )}
          <Button size="xs" variant="ghost" onClick={onDismiss}>
            <T>Done</T>
          </Button>
        </div>
      </div>
    </div>
  );
}

function LastSeenLabel({ lastSeenAt }: { readonly lastSeenAt: string }) {
  const gt = useGT();
  const m = useMessages();
  const nowMs = useNowSecond();
  return gt`Last seen ${{ time: formatRelativeTimeLabel(lastSeenAt, m, nowMs) }}`;
}

function RenameGadgetDialog({
  gadget,
  open,
  isSaving,
  onOpenChange,
  onRename,
}: {
  readonly gadget: Gadget;
  readonly open: boolean;
  readonly isSaving: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onRename: (name: string) => void;
}) {
  const gt = useGT();
  const [name, setName] = useState<string>(gadget.name);
  const trimmedName = name.trim();
  const canSave = trimmedName.length > 0 && trimmedName !== gadget.name && !isSaving;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            <T>Rename gadget</T>
          </DialogTitle>
          <DialogDescription>
            <T>The gadget shows this name the next time it connects.</T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <Input
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={GADGET_NAME_MAX_LENGTH}
            aria-label={gt`Gadget name`}
            dir="auto"
            disabled={isSaving}
            autoFocus
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
              if (event.keyCode === 229) return;
              event.preventDefault();
              if (canSave) onRename(trimmedName);
            }}
          />
        </DialogPanel>
        <DialogFooter variant="bare">
          <Button variant="outline" disabled={isSaving} onClick={() => onOpenChange(false)}>
            <T>Cancel</T>
          </Button>
          <Button disabled={!canSave} onClick={() => onRename(trimmedName)}>
            {isSaving ? gt`Saving…` : gt({ context: "button, saves a new name" })`Save`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function FollowedProjectsPicker({
  projects,
  projectIds,
  disabled,
  onChange,
}: {
  readonly projects: ReadonlyArray<{ readonly id: ProjectId; readonly title: string }>;
  readonly projectIds: ReadonlyArray<ProjectId>;
  readonly disabled: boolean;
  readonly onChange: (projectIds: ReadonlyArray<ProjectId>) => void;
}) {
  const gt = useGT();
  const count = projectIds.length;
  const label =
    count === 0
      ? gt`All projects`
      : gt`${plural(
          { count },
          { one: part`${{ count }} project`, other: part`${{ count }} projects` },
        )}`;

  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            size="xs"
            variant="outline"
            disabled={disabled}
            aria-label={gt`Projects this gadget follows: ${{ label }}`}
          />
        }
      >
        {label}
        <ChevronDownIcon aria-hidden />
      </PopoverTrigger>
      <PopoverPopup align="end" className="w-72">
        <p className="mb-2 text-xs text-muted-foreground">
          <T>With none selected, the gadget follows every project.</T>
        </p>
        {projects.length === 0 ? (
          <p className="text-xs text-muted-foreground/70">
            <T>This environment has no projects yet.</T>
          </p>
        ) : (
          <div className="max-h-64 space-y-0.5 overflow-y-auto">
            {projects.map((project) => (
              <label
                key={project.id}
                className="flex cursor-pointer items-center gap-2.5 rounded-md px-1.5 py-1.5 text-sm hover:bg-muted/40"
              >
                <Checkbox
                  checked={projectIds.includes(project.id)}
                  disabled={disabled}
                  onCheckedChange={(checked) =>
                    onChange(
                      checked === true
                        ? [...projectIds.filter((id) => id !== project.id), project.id]
                        : projectIds.filter((id) => id !== project.id),
                    )
                  }
                />
                <span className="min-w-0 truncate" dir="auto">
                  {project.title}
                </span>
              </label>
            ))}
          </div>
        )}
      </PopoverPopup>
    </Popover>
  );
}

function GadgetRow({
  environmentId,
  gadget: listedGadget,
  listUpdatedAt,
  projects,
  onChanged,
  onRemoved,
}: {
  readonly environmentId: EnvironmentId;
  readonly gadget: Gadget;
  readonly listUpdatedAt: number;
  readonly projects: ReadonlyArray<{ readonly id: ProjectId; readonly title: string }>;
  readonly onChanged: () => void;
  readonly onRemoved: (id: Gadget["id"]) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const updateGadget = useAtomCommand(gadgetEnvironment.update, { reportFailure: false });
  const revokeGadget = useAtomCommand(gadgetEnvironment.revoke, { reportFailure: false });
  // The saved answer stands in until a list fetched after it arrives.
  const [saved, setSaved] = useState<{ readonly gadget: Gadget; readonly at: number } | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [isRenameOpen, setIsRenameOpen] = useState(false);
  const gadget = saved !== null && saved.at >= listUpdatedAt ? saved.gadget : listedGadget;

  const update = async (change: Omit<GadgetUpdateInput, "id">) => {
    setIsBusy(true);
    const result = await updateGadget({ environmentId, input: { id: gadget.id, ...change } });
    setIsBusy(false);
    if (result._tag === "Success") {
      setSaved({ gadget: result.value, at: Date.now() });
      onChanged();
      return true;
    }
    void reportGadgetFailure(gt`Could not update ${{ name: gadget.name }}`, result);
    return false;
  };

  // Settings are saved while a slider moves, so they neither block the row nor land out of order.
  const latestSettingsSave = useRef(0);
  const saveSettings = async (settings: GadgetSettings) => {
    const mine = ++latestSettingsSave.current;
    const result = await updateGadget({ environmentId, input: { id: gadget.id, settings } });
    if (mine !== latestSettingsSave.current) return;
    if (result._tag === "Success") {
      setSaved({ gadget: result.value, at: Date.now() });
      onChanged();
      return;
    }
    void reportGadgetFailure(gt`Could not update ${{ name: gadget.name }}`, result);
  };

  const rename = async (name: string) => {
    if (await update({ name })) setIsRenameOpen(false);
  };

  const remove = async () => {
    const confirmed = await (requestConfirmDialog(
      gt`Remove ${{ name: gadget.name }}? Its token stops working immediately, and the gadget has to be paired again to reconnect.`,
      { variant: "destructive" },
    ) ?? Promise.resolve(false));
    if (!confirmed) return;
    setIsBusy(true);
    const result = await revokeGadget({ environmentId, input: { id: gadget.id } });
    setIsBusy(false);
    if (result._tag === "Success") {
      onRemoved(gadget.id);
      return;
    }
    void reportGadgetFailure(gt`Could not remove ${{ name: gadget.name }}`, result);
  };

  const separator = <span aria-hidden> · </span>;

  return (
    <div className={ITEM_ROW_CLASSNAME}>
      <div className={ITEM_ROW_INNER_CLASSNAME}>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex min-h-5 items-center gap-1.5">
            <ConnectionStatusDot
              tooltipText={
                gadget.connected
                  ? gt({ context: "a gadget is connected right now" })`Online`
                  : gt({ context: "a gadget is not connected right now" })`Offline`
              }
              dotClassName={gadget.connected ? "bg-success" : "bg-muted-foreground/30"}
            />
            <h3 className="min-w-0 truncate text-sm font-medium text-foreground" dir="auto">
              {gadget.name}
            </h3>
          </div>
          <p className="text-xs text-muted-foreground">
            {gadget.board !== null ? (
              <>
                {gadget.board}
                {separator}
              </>
            ) : null}
            {gadget.firmware !== null ? (
              <>
                {gt`Firmware ${{ version: gadget.firmware }}`}
                {separator}
              </>
            ) : null}
            {gadget.battery !== null ? (
              <>
                {gt`Battery ${{ percent: gadget.battery }}%`}
                {separator}
              </>
            ) : null}
            {gadget.connected ? (
              gt({ context: "a gadget is connected right now" })`Online`
            ) : gadget.lastSeenAt !== null ? (
              <LastSeenLabel lastSeenAt={gadget.lastSeenAt} />
            ) : (
              gt`Never connected`
            )}
          </p>
        </div>
        <div className="flex w-full shrink-0 items-center gap-2 sm:w-auto sm:justify-end">
          <Button
            size="xs"
            variant="outline"
            disabled={isBusy}
            onClick={() => setIsRenameOpen(true)}
          >
            {gt({ context: "button, gives a gadget a new name" })`Rename`}
          </Button>
          <Button
            size="xs"
            variant="destructive-outline"
            disabled={isBusy}
            onClick={() => void remove()}
          >
            <T>Remove gadget</T>
          </Button>
        </div>
      </div>
      <div className="mt-3 space-y-3 border-t border-border/50 pt-3">
        {PERMISSION_OPTIONS.map((option) => (
          <label key={option.key} className="flex cursor-pointer items-start justify-between gap-4">
            <span className="min-w-0">
              <span className="block text-xs font-medium text-foreground">{m(option.title)}</span>
              <span className="block text-xs leading-snug text-muted-foreground">
                {m(option.description)}
              </span>
            </span>
            <Switch
              size="sm"
              className="mt-0.5"
              aria-label={m(option.title)}
              checked={gadget.permissions[option.key]}
              disabled={isBusy}
              onCheckedChange={(checked) =>
                void update({ permissions: { ...gadget.permissions, [option.key]: checked } })
              }
            />
          </label>
        ))}
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="text-xs font-medium text-foreground">
              <T>Followed projects</T>
            </p>
            <p className="text-xs leading-snug text-muted-foreground">
              <T>The gadget shows threads from these projects only.</T>
            </p>
          </div>
          <FollowedProjectsPicker
            projects={projects}
            projectIds={gadget.projectIds}
            disabled={isBusy}
            onChange={(projectIds) => void update({ projectIds })}
          />
        </div>
        <GadgetDeviceSettings gadget={gadget} disabled={isBusy} onSave={saveSettings} />
      </div>
      {isRenameOpen ? (
        <RenameGadgetDialog
          gadget={gadget}
          open
          isSaving={isBusy}
          onOpenChange={setIsRenameOpen}
          onRename={(name) => void rename(name)}
        />
      ) : null}
    </div>
  );
}

function GadgetsList({
  environmentId,
  connected,
}: {
  readonly environmentId: EnvironmentId;
  readonly connected: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const searchableSetting = useSearchableSetting();
  const canWriteAccess = useEnvironmentScope(environmentId, AuthAccessWriteScope);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const canManage = canWriteAccess && canOperate;
  const enabled = canManage && connected;
  const list = useEnvironmentQuery(
    enabled ? gadgetEnvironment.list({ environmentId, input: null }) : null,
    m,
  );
  const createPairingCode = useAtomCommand(gadgetEnvironment.createPairingCode, {
    reportFailure: false,
  });
  const allProjects = useProjects();
  const projects = allProjects.filter(
    (project) => project.environmentId === environmentId && project.isScratch !== true,
  );
  const [pairing, setPairing] = useState<{
    readonly code: GadgetPairingCode;
    readonly knownIds: ReadonlySet<string>;
  } | null>(null);
  const [isCreatingCode, setIsCreatingCode] = useState(false);
  const [removedIds, setRemovedIds] = useState<ReadonlySet<string>>(() => new Set());

  const gadgets = list.data?.filter((gadget) => !removedIds.has(gadget.id)) ?? null;
  const pairedSinceCode =
    pairing !== null &&
    gadgets !== null &&
    gadgets.some((gadget) => !pairing.knownIds.has(gadget.id));
  // A code works once: forgotten here, it cannot come back when its gadget is later removed.
  if (pairedSinceCode) setPairing(null);
  const shownPairing = pairing !== null && !pairedSinceCode ? pairing.code : null;

  const refreshList = useEffectEvent(() => {
    if (document.visibilityState === "visible" && !list.isPending) list.refresh();
  });
  const refreshMs = shownPairing === null ? LIST_REFRESH_MS : PAIRING_LIST_REFRESH_MS;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the server has no gadget stream, so the list is fetched again on a timer and when the window comes back
  useEffect(() => {
    if (!enabled) return;
    const refresh = () => refreshList();
    const interval = window.setInterval(refresh, refreshMs);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [enabled, refreshMs]);

  const addGadget = async () => {
    if (gadgets === null) return;
    setIsCreatingCode(true);
    const result = await createPairingCode({ environmentId, input: null });
    setIsCreatingCode(false);
    if (result._tag === "Success") {
      setPairing({ code: result.value, knownIds: new Set(gadgets.map((gadget) => gadget.id)) });
      list.refresh();
      return;
    }
    void reportGadgetFailure(gt`Could not create a pairing code`, result);
  };

  const setting = searchableSetting("gadgets");

  return (
    <SettingsSection
      id={setting.id}
      title={setting.title}
      description={gt`Small devices that show what your threads are doing and answer their requests.`}
      headerAction={
        canManage ? (
          <Button
            size="xs"
            variant="default"
            disabled={!enabled || gadgets === null || isCreatingCode}
            onClick={() => void addGadget()}
          >
            <PlusIcon className="size-3" />
            {isCreatingCode ? gt`Creating…` : gt`Add gadget`}
          </Button>
        ) : undefined
      }
    >
      {!canManage ? (
        <p className="px-4 py-3 text-xs text-muted-foreground">
          <T>
            This connection cannot manage gadgets. It needs permission to manage access and to
            operate threads.
          </T>
        </p>
      ) : !connected ? (
        <p className="px-4 py-3 text-xs text-muted-foreground">
          <T>Connect to this environment to manage its gadgets.</T>
        </p>
      ) : (
        <>
          {shownPairing !== null ? (
            <PairingCodeRow
              pairing={shownPairing}
              isCreating={isCreatingCode}
              onNewCode={() => void addGadget()}
              onDismiss={() => setPairing(null)}
            />
          ) : null}
          {gadgets === null ? (
            <p className="px-4 py-3 text-xs text-muted-foreground">
              {list.error ?? gt`Loading gadgets…`}
            </p>
          ) : gadgets.length === 0 ? (
            shownPairing === null ? (
              <Empty>
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <CpuIcon />
                  </EmptyMedia>
                  <EmptyTitle>
                    <T>No gadgets paired</T>
                  </EmptyTitle>
                  <EmptyDescription>
                    <T>
                      A companion gadget is a small device with a screen, buttons or a light. It
                      shows what your threads are doing and can approve or decline their requests.
                      Select Add gadget, then enter the code on the device.
                    </T>
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : null
          ) : (
            gadgets.map((gadget) => (
              <GadgetRow
                key={gadget.id}
                environmentId={environmentId}
                gadget={gadget}
                listUpdatedAt={list.dataUpdatedAt}
                projects={projects}
                onChanged={list.refresh}
                onRemoved={(id) => {
                  setRemovedIds((current) => new Set([...current, id]));
                  list.refresh();
                }}
              />
            ))
          )}
          {gadgets !== null && list.error !== null ? (
            <p className="px-4 py-2 text-xs text-muted-foreground">{list.error}</p>
          ) : null}
        </>
      )}
    </SettingsSection>
  );
}

export function GadgetsSettingsPanel() {
  const gt = useGT();
  const [selectedEnvironmentId, setSelectedEnvironmentId] = useState<EnvironmentId | null>(null);
  const { candidates, environment } = useAccessEnvironment(selectedEnvironmentId);
  const environmentId = environment?.environmentId ?? null;
  const setting = useSearchableSetting()("gadgets");

  return (
    <SettingsPageContainer>
      {candidates.length > 1 && environmentId !== null ? (
        <div className="flex min-w-0 items-center gap-1.5 px-3 text-sm text-muted-foreground sm:px-4">
          <span className="shrink-0">
            <T>Showing gadgets for</T>
          </span>
          <Select
            value={environmentId}
            onValueChange={(next) => {
              if (next !== null) setSelectedEnvironmentId(next);
            }}
          >
            <SelectTrigger size="sm" className="w-auto max-w-72" aria-label={gt`Environment`}>
              <SelectValue>
                {(value: EnvironmentId) => {
                  const selected = candidates.find(
                    (candidate) => candidate.environmentId === value,
                  );
                  return selected ? settingsScopeEnvironmentLabel(selected, candidates) : null;
                }}
              </SelectValue>
            </SelectTrigger>
            <SelectPopup alignItemWithTrigger={false}>
              {candidates.map((candidate) => (
                <SelectItem
                  hideIndicator
                  key={candidate.environmentId}
                  value={candidate.environmentId}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <EnvironmentMachineIcon
                      aria-hidden
                      kind={resolveEnvironmentMachineKind(candidate.serverConfig)}
                      className="size-3.5 shrink-0"
                    />
                    <span className="min-w-0 truncate">
                      {settingsScopeEnvironmentLabel(candidate, candidates)}
                    </span>
                  </span>
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </div>
      ) : null}
      {environment !== null && environmentId !== null ? (
        // Keyed so a pairing code and pending work never carry over to another environment.
        <GadgetsList
          key={environmentId}
          environmentId={environmentId}
          connected={environment.connection.phase === "connected"}
        />
      ) : (
        <SettingsSection id={setting.id} title={setting.title}>
          <p className="px-4 py-3 text-xs text-muted-foreground">
            <T>Connect an environment to manage its gadgets.</T>
          </p>
        </SettingsSection>
      )}
    </SettingsPageContainer>
  );
}
