import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { BOT_DOCUMENT_MAX_LENGTH, BOT_NAME_MAX_LENGTH, type Bot } from "@t3tools/contracts/bots";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { BotIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { isElectron } from "../../env";
import { useProjects } from "../../state/entities";
import { useEnvironmentProviders, usePrimaryEnvironmentId } from "../../state/environments";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { resolveProjectDefaultProviderModelSelection } from "../../providerInstances";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SidebarInset } from "../ui/sidebar";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import { WorkspacePageHeader } from "../WorkspacePageHeader";

const NEW_BOT = "new";

interface BotProject {
  readonly id: ProjectId;
  readonly title: string;
}

function BotEditor(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot | null;
  readonly projects: ReadonlyArray<BotProject>;
  readonly canEdit: boolean;
  readonly onSaved: (bot: Bot) => void;
  readonly onDeleted: () => void;
}) {
  const { bot, projects } = props;
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const saveBot = useAtomCommand(serverEnvironment.saveBot, { label: "bot save" });
  const deleteBot = useAtomCommand(serverEnvironment.deleteBot, { label: "bot delete" });
  const openBotChat = useAtomCommand(serverEnvironment.openBotChat, { label: "bot open chat" });
  const [name, setName] = useState(bot?.name ?? "");
  const [description, setDescription] = useState(bot?.description ?? "");
  const [projectId, setProjectId] = useState<ProjectId | null>(
    bot?.projectId ?? projects[0]?.id ?? null,
  );
  const [identity, setIdentity] = useState(bot?.identity ?? "");
  const [memory, setMemory] = useState(bot?.memory ?? "");
  const [busy, setBusy] = useState(false);
  const providers = useEnvironmentProviders().get(props.environmentId) ?? [];
  const settings = useEnvironmentSettings(props.environmentId);
  const fallbackModelSelection = resolveProjectDefaultProviderModelSelection(
    providers,
    settings,
    projectId,
  );

  const dirty =
    bot === null ||
    name !== bot.name ||
    description !== bot.description ||
    projectId !== bot.projectId ||
    identity !== bot.identity ||
    memory !== bot.memory;
  const valid = name.trim() !== "" && projectId !== null;
  const selectedProject = projects.find((project) => project.id === projectId);

  const report = (title: string, error: unknown) =>
    toastManager.add({
      type: "error",
      title,
      description: thrownErrorMessage(error, m) ?? String(error),
    });

  const save = async () => {
    if (!valid || projectId === null) return null;
    setBusy(true);
    const result = await saveBot({
      environmentId: props.environmentId,
      input: {
        ...(bot === null ? {} : { id: bot.id }),
        name: name.trim(),
        description,
        projectId,
        identity,
        memory,
      },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        report(gt`Could not save the bot`, squashAtomCommandFailure(result));
      }
      return null;
    }
    props.onSaved(result.value);
    return result.value;
  };

  const openChat = async () => {
    const saved = dirty ? await save() : bot;
    if (saved === null) return;
    setBusy(true);
    const result = await openBotChat({
      environmentId: props.environmentId,
      input: {
        id: saved.id,
        ...(fallbackModelSelection === null ? {} : { fallbackModelSelection }),
      },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        report(gt`Could not open the bot's chat`, squashAtomCommandFailure(result));
      }
      return;
    }
    await navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(props.environmentId, result.value.threadId)),
    });
  };

  const remove = async () => {
    if (bot === null) return;
    setBusy(true);
    const result = await deleteBot({ environmentId: props.environmentId, input: { id: bot.id } });
    setBusy(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        report(gt`Could not delete the bot`, squashAtomCommandFailure(result));
      }
      return;
    }
    props.onDeleted();
  };

  const disabled = busy || !props.canEdit;

  return (
    <form
      className="mx-auto flex w-full max-w-2xl flex-col gap-5 px-6 py-6"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <label className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-muted-foreground">
          <T>Name</T>
        </span>
        <Input
          value={name}
          maxLength={BOT_NAME_MAX_LENGTH}
          disabled={disabled}
          placeholder={gt`Release notes writer`}
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <label className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-muted-foreground">
          <T>What it is for</T>
        </span>
        <Input
          value={description}
          disabled={disabled}
          placeholder={gt`Drafts release notes from merged pull requests`}
          onChange={(event) => setDescription(event.target.value)}
        />
      </label>
      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-muted-foreground">
          <T>Project</T>
        </span>
        <Select
          value={projectId ?? ""}
          disabled={disabled}
          onValueChange={(next) => {
            if (next) setProjectId(next as ProjectId);
          }}
        >
          <SelectTrigger aria-label={gt`Project`}>
            <SelectValue>{selectedProject?.title ?? gt`Choose a project`}</SelectValue>
          </SelectTrigger>
          <SelectPopup alignItemWithTrigger={false}>
            {projects.map((project) => (
              <SelectItem key={project.id} value={project.id}>
                {project.title}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
        <span className="text-xs text-muted-foreground">
          <T>The bot's main chat runs in this project's folder.</T>
        </span>
      </div>
      <label className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-muted-foreground">
          <T>Identity and instructions</T>
        </span>
        <Textarea
          value={identity}
          rows={8}
          maxLength={BOT_DOCUMENT_MAX_LENGTH}
          disabled={disabled}
          placeholder={gt`Who the bot is, what it does, and the steps it follows every time.`}
          onChange={(event) => setIdentity(event.target.value)}
        />
      </label>
      <label className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-muted-foreground">
          <T>Memory</T>
        </span>
        <Textarea
          value={memory}
          rows={6}
          maxLength={BOT_DOCUMENT_MAX_LENGTH}
          disabled={disabled}
          placeholder={gt`The bot writes what it learns here. You can edit it.`}
          onChange={(event) => setMemory(event.target.value)}
        />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={disabled || !valid || !dirty}>
          {bot === null ? <T>Create bot</T> : <T>Save</T>}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={disabled || !valid}
          onClick={() => void openChat()}
        >
          <T>Open chat</T>
        </Button>
        {bot === null ? null : (
          <Button
            type="button"
            variant="ghost-destructive"
            disabled={disabled}
            onClick={() => void remove()}
          >
            <T>Delete</T>
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        <T>
          To run a bot on a schedule, ask it in its chat, for example "every weekday at 9, do this".
          Deleting a bot keeps its chat.
        </T>
      </p>
    </form>
  );
}

export function BotsPage() {
  const gt = useGT();
  const environmentId = usePrimaryEnvironmentId();
  const allProjects = useProjects();
  const botsQuery = useEnvironmentQuery(
    environmentId === null ? null : serverEnvironment.bots({ environmentId, input: {} }),
    useMessages(),
  );
  const canEdit = useAtomValue(serverEnvironment.saveBot.permissionAtom(environmentId));
  const [selected, setSelected] = useState<string | null>(null);

  const bots = botsQuery.data?.bots ?? [];
  const selectedBot = bots.find((bot) => bot.id === selected) ?? null;
  const editing = selected === NEW_BOT || selectedBot !== null;
  const projects = allProjects.filter(
    (project) =>
      project.environmentId === environmentId &&
      (project.archivedAt == null || project.id === selectedBot?.projectId),
  );

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden bg-background">
        <WorkspacePageHeader electron={isElectron} className="border-b border-border">
          <span className="text-sm font-medium text-foreground">
            <T>Bots</T>
          </span>
        </WorkspacePageHeader>
        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          <nav
            aria-label={gt`Bots`}
            className="flex shrink-0 flex-col gap-1 border-b border-border p-3 md:w-64 md:overflow-y-auto md:border-r md:border-b-0"
          >
            <Button
              variant="outline"
              size="sm"
              disabled={!canEdit || environmentId === null}
              onClick={() => setSelected(NEW_BOT)}
            >
              <PlusIcon />
              <T>New bot</T>
            </Button>
            {bots.map((bot) => (
              <Button
                key={bot.id}
                variant="ghost"
                size="sm"
                aria-current={bot.id === selected ? "true" : undefined}
                data-pressed={bot.id === selected ? "" : undefined}
                onClick={() => setSelected(bot.id)}
              >
                <BotIcon />
                <span className="min-w-0 flex-1 truncate text-left">{bot.name}</span>
              </Button>
            ))}
            {botsQuery.error === null ? null : (
              <p className="px-1 text-xs text-destructive-foreground">{botsQuery.error}</p>
            )}
          </nav>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {editing && environmentId !== null ? (
              <BotEditor
                key={selectedBot?.id ?? NEW_BOT}
                environmentId={environmentId}
                bot={selectedBot}
                projects={projects}
                canEdit={canEdit}
                onSaved={(bot) => {
                  botsQuery.refresh();
                  setSelected(bot.id);
                }}
                onDeleted={() => {
                  botsQuery.refresh();
                  setSelected(null);
                }}
              />
            ) : (
              <Empty className="h-full">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <BotIcon />
                  </EmptyMedia>
                  <EmptyTitle>
                    <T>Give an agent a job and a memory</T>
                  </EmptyTitle>
                  <EmptyDescription>
                    <T>
                      A bot is a named agent with its own instructions and memory. It works in one
                      project and you talk to it in one long-running chat.
                    </T>
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            )}
          </div>
        </div>
      </div>
    </SidebarInset>
  );
}
