import { useAtomValue } from "@effect/atom-react";
import { workflowRunState, type WorkflowRunTone } from "@t3tools/client-runtime/workflows";
import type { ContextMenuSource, WorkflowRunsSnapshot } from "@t3tools/contracts";
import { workflowRunContextRecord } from "@t3tools/shared/composerContextReferences";
import { useLocation, useNavigate } from "@tanstack/react-router";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react";
import { ArrowUpRightIcon, ChevronDownIcon, PlusIcon, WorkflowIcon } from "lucide-react";
import { memo, type ReactNode, useState } from "react";

import { contextMenuSourceOf, openContextMenuFromKeyboard } from "../../contextMenuSource";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useNowMinute } from "../../hooks/useNowMinute";
import { cn } from "../../lib/utils";
import { useEnvironments } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import {
  COMPOSER_WORKFLOW_RUN_DRAG_TYPE,
  encodeWorkflowRunDragPayload,
} from "../chat/composerMentionDrag";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuItemDetail, MenuPopup, MenuTrigger } from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useSidebarMobile } from "../ui/sidebar";
import { useWorkflowEnvironmentIds } from "../workflows/useWorkflowEnvironmentIds";
import { type SidebarWorkflowRun, sidebarWorkflowSections } from "./sidebarWorkflows.logic";
import { StartWorkflowDialog, type StartWorkflowTarget } from "./StartWorkflowDialog";
import { useSidebarWorkflowRunMenu } from "./useSidebarWorkflowRunMenu";

const EXPANDED_KEY = "t3code:sidebar:workflows-expanded";
const GROUP_EXPANDED_KEY = (id: string) => `t3code:sidebar:workflows-expanded:${id}`;

const DOT_TONE: Record<WorkflowRunTone, string> = {
  input: "bg-warning",
  failed: "bg-error",
  working: "bg-info",
  quiet: "bg-muted-foreground",
  done: "bg-success",
};

/** The open run's key, `environment:run`, while the workflows page shows one. */
function useOpenWorkflowRunKey(): string | null {
  return useLocation({
    select: (location) => {
      if (location.pathname !== "/workflows") return null;
      const search = location.search as { readonly env?: unknown; readonly run?: unknown };
      return typeof search.env === "string" && typeof search.run === "string"
        ? `${search.env}:${search.run}`
        : null;
    },
  });
}

/**
 * Workflow runs above the projects: what needs you, what is under way, then the latest that
 * ended. Shown only while a connected server has workflows on.
 */
export function SidebarWorkflows() {
  const environmentIds = useWorkflowEnvironmentIds();
  if (environmentIds.length === 0) return null;
  return <SidebarWorkflowsSection environmentIdsKey={JSON.stringify(environmentIds)} />;
}

const SidebarWorkflowsSection = memo(function SidebarWorkflowsSection(props: {
  environmentIdsKey: string;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const live = useAtomValue(serverEnvironment.workflowsLiveAcross(props.environmentIdsKey));
  const [expanded, setExpanded] = useLocalStorage(EXPANDED_KEY, true, Schema.Boolean);
  const openRunKey = useOpenWorkflowRunKey();
  const nowMs = Date.parse(`${useNowMinute()}:00.000Z`);
  const { environments } = useEnvironments();
  const [startTarget, setStartTarget] = useState<StartWorkflowTarget | null>(null);
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const openRunMenu = useSidebarWorkflowRunMenu();

  const sources = live.flatMap(({ environmentId, result }) => {
    const snapshot: WorkflowRunsSnapshot | null = Option.getOrNull(AsyncResult.value(result));
    return snapshot === null ? [] : [{ environmentId, snapshot }];
  });
  const sections = sidebarWorkflowSections(sources);
  const groups = [
    {
      id: "needs-you",
      label: gt({ context: "sidebar workflow section" })`Needs you`,
      runs: sections.needsYou,
      expandedByDefault: true,
    },
    {
      id: "active",
      label: gt({ context: "sidebar workflow section" })`Active`,
      runs: sections.active,
      expandedByDefault: true,
    },
    {
      id: "recent",
      label: gt({ context: "sidebar workflow section" })`Recent`,
      runs: sections.recent,
      expandedByDefault: false,
    },
  ].filter((group) => group.runs.length > 0);
  const waiting = sections.needsYou.length;
  const startable = sources.flatMap(({ environmentId, snapshot }) =>
    snapshot.workflows.map((workflow) => ({ environmentId, workflow })),
  );
  const environmentLabel = (environmentId: string) =>
    sources.length > 1
      ? (environments.find((environment) => environment.environmentId === environmentId)?.label ??
        null)
      : null;

  // The run alone, in the main pane, with the sidebar left open.
  const openRun = (entry: SidebarWorkflowRun) => {
    if (isMobile) setOpenMobile(false);
    void navigate({
      to: "/workflows",
      search: { env: entry.environmentId, run: entry.node.run.runId, solo: true },
    });
  };

  return (
    <section
      data-testid="sidebar-workflows"
      className="mb-2 flex flex-col gap-px border-b border-sidebar-border pb-2"
    >
      <div className="group/workflows relative">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
          className="flex h-8 w-full cursor-pointer items-center gap-2.5 rounded-(--control-radius) px-(--sidebar-row-content-inset) text-left outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <WorkflowIcon aria-hidden className="size-4 shrink-0 text-sidebar-muted-foreground" />
          <span className="min-w-0 flex-1 truncate text-sm font-medium text-sidebar-foreground/90">
            {gt`Workflows`}
          </span>
          {!expanded && waiting > 0 ? (
            <span className="flex shrink-0 items-center gap-1.5 text-xs tabular-nums text-sidebar-muted-foreground group-hover/workflows:invisible pointer-coarse:invisible">
              <span aria-hidden className="size-1.5 rounded-full bg-warning" />
              <span aria-hidden>{waiting}</span>
              <span className="sr-only">
                {gt({
                  context: "sidebar workflow count, read after its name",
                })`, ${{ count: waiting }} need you`}
              </span>
            </span>
          ) : null}
          {/* Room for the header buttons, which show on hover left of the chevron. */}
          <span className="w-0 shrink-0 group-hover/workflows:w-10 group-focus-within/workflows:w-10 group-has-data-popup-open/workflows:w-10 pointer-coarse:w-10" />
          <ChevronDownIcon
            aria-hidden
            className={cn(
              "size-3 shrink-0 text-sidebar-muted-foreground transition-transform",
              !expanded && "-rotate-90",
            )}
          />
        </button>
        <span className="absolute inset-y-0 right-6 flex items-center opacity-0 focus-within:opacity-100 group-hover/workflows:opacity-100 has-data-popup-open:opacity-100 pointer-coarse:opacity-100">
          {startable.length > 0 ? (
            <Menu>
              <MenuTrigger
                render={
                  <Button size="icon-xs" variant="ghost-muted" aria-label={gt`Start a workflow`} />
                }
              >
                <PlusIcon aria-hidden />
              </MenuTrigger>
              <MenuPopup align="end">
                {startable.map((target) => {
                  const label = environmentLabel(target.environmentId);
                  return (
                    <MenuItem
                      key={`${target.environmentId}:${target.workflow.name}`}
                      onClick={() => setStartTarget(target)}
                    >
                      {target.workflow.name}
                      {label ? <MenuItemDetail>{label}</MenuItemDetail> : null}
                    </MenuItem>
                  );
                })}
              </MenuPopup>
            </Menu>
          ) : null}
          <SharedTooltipTrigger
            render={
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt`Open workflows`}
                onClick={() => void navigate({ to: "/workflows" })}
              />
            }
            label={gt`Open workflows`}
          >
            <ArrowUpRightIcon aria-hidden />
          </SharedTooltipTrigger>
        </span>
      </div>
      {expanded
        ? groups.map((group) => (
            <SidebarWorkflowGroup
              key={group.id}
              id={group.id}
              label={group.label}
              expandedByDefault={group.expandedByDefault}
              count={group.runs.length}
            >
              {group.runs.map((entry) => (
                <SidebarWorkflowRunRow
                  key={entry.key}
                  entry={entry}
                  nowMs={nowMs}
                  isOpen={openRunKey === entry.key}
                  onOpen={openRun}
                  onContextMenu={openRunMenu}
                />
              ))}
            </SidebarWorkflowGroup>
          ))
        : null}
      {startTarget !== null ? (
        <StartWorkflowDialog target={startTarget} onClose={() => setStartTarget(null)} />
      ) : null}
    </section>
  );
});

/** One group of runs, opened and closed on its own; the choice is kept per group. */
function SidebarWorkflowGroup(props: {
  id: string;
  label: string;
  expandedByDefault: boolean;
  count: number;
  children: ReactNode;
}) {
  const [expanded, setExpanded] = useLocalStorage(
    GROUP_EXPANDED_KEY(props.id),
    props.expandedByDefault,
    Schema.Boolean,
  );
  return (
    <div role="group" aria-label={props.label} className="flex flex-col gap-px">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
        className="group/workflow-group flex w-full cursor-pointer items-center gap-1 rounded-sm px-(--sidebar-row-content-inset) pt-1.5 pb-0.5 text-left text-2xs font-medium text-sidebar-muted-foreground outline-none hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <span className="min-w-0 truncate">{props.label}</span>
        <ChevronDownIcon
          aria-hidden
          className={cn(
            "size-3 shrink-0 opacity-0 transition-transform group-hover/workflow-group:opacity-100 group-focus-visible/workflow-group:opacity-100 pointer-coarse:opacity-100",
            !expanded && "-rotate-90 opacity-100",
          )}
        />
        {!expanded ? <span className="ms-auto tabular-nums">{props.count}</span> : null}
      </button>
      {expanded ? props.children : null}
    </div>
  );
}

const SidebarWorkflowRunRow = memo(function SidebarWorkflowRunRow(props: {
  entry: SidebarWorkflowRun;
  nowMs: number;
  isOpen: boolean;
  onOpen: (entry: SidebarWorkflowRun) => void;
  onContextMenu: (
    entry: SidebarWorkflowRun,
    position: { readonly x: number; readonly y: number },
    source: ContextMenuSource,
  ) => void;
}) {
  const m = useMessages();
  const { run } = props.entry.node;
  const state = workflowRunState(props.entry.node, m);
  const title = run.title.trim() || run.workflow;
  const time = formatRelativeTimeLabel(run.endedAt ?? run.updatedAt, m, props.nowMs);
  return (
    <button
      type="button"
      aria-current={props.isOpen ? "page" : undefined}
      onClick={() => props.onOpen(props.entry)}
      onContextMenu={(event) => {
        event.preventDefault();
        props.onContextMenu(
          props.entry,
          { x: event.clientX, y: event.clientY },
          contextMenuSourceOf(event),
        );
      }}
      onKeyDown={openContextMenuFromKeyboard}
      // Dropped on a composer, the run becomes a context chip.
      draggable
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = "copyMove";
        event.dataTransfer.setData(
          COMPOSER_WORKFLOW_RUN_DRAG_TYPE,
          encodeWorkflowRunDragPayload(workflowRunContextRecord(props.entry.environmentId, run)),
        );
      }}
      className={cn(
        "flex h-8 w-full cursor-pointer items-center gap-2.5 rounded-md px-(--sidebar-row-content-inset) text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        props.isOpen
          ? "bg-sidebar-row-active text-sidebar-foreground"
          : "text-sidebar-foreground/80 hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
      )}
    >
      <span className="flex size-4 shrink-0 items-center justify-center">
        <span aria-hidden className={cn("size-1.5 rounded-full", DOT_TONE[state.tone])} />
      </span>
      <span className="min-w-0 flex-1 truncate">
        {title}
        <span className="sr-only">, {state.word}</span>
      </span>
      {time ? (
        <span className="shrink-0 text-xs tabular-nums text-sidebar-muted-foreground">{time}</span>
      ) : null}
    </button>
  );
});
