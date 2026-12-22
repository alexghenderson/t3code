import {
  groupWorkflowRuns,
  listedWorkflowRuns,
  workflowRunLists,
  type WorkflowRunNode,
} from "@t3tools/client-runtime/workflows";
import type {
  ContextMenuItem,
  EnvironmentId,
  WorkflowRun,
  WorkflowRunsSnapshot,
} from "@t3tools/contracts";
import { msg, mSource } from "gt-react";

import type { MessageResolver } from "../../i18n/messages";

/** How many finished runs the sidebar keeps under Recent. */
export const SIDEBAR_RECENT_WORKFLOW_RUNS = 5;

export interface SidebarWorkflowRun {
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly node: WorkflowRunNode;
}

export interface SidebarWorkflowSections {
  /** A question is open or the run is paused, on it or a run it invoked. */
  readonly needsYou: ReadonlyArray<SidebarWorkflowRun>;
  /** Under way and waiting on nobody. */
  readonly active: ReadonlyArray<SidebarWorkflowRun>;
  /** Ended, newest change first, cut to `SIDEBAR_RECENT_WORKFLOW_RUNS`. */
  readonly recent: ReadonlyArray<SidebarWorkflowRun>;
}

const byChange = (left: SidebarWorkflowRun, right: SidebarWorkflowRun) =>
  right.node.run.updatedAt.localeCompare(left.node.run.updatedAt) ||
  left.key.localeCompare(right.key);

/**
 * The sidebar's three lists across every environment with workflows: whole pieces of work, so a
 * run another invoked is reached through that one. Skipped runs are left out, as the page does.
 */
export function sidebarWorkflowSections(
  sources: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly snapshot: WorkflowRunsSnapshot;
  }>,
  recentLimit: number = SIDEBAR_RECENT_WORKFLOW_RUNS,
): SidebarWorkflowSections {
  const needsYou: SidebarWorkflowRun[] = [];
  const active: SidebarWorkflowRun[] = [];
  const recent: SidebarWorkflowRun[] = [];
  for (const { environmentId, snapshot } of sources) {
    const groups = groupWorkflowRuns(
      snapshot.workflows,
      listedWorkflowRuns(snapshot.runs, false).runs,
      snapshot.questions,
    );
    const lists = workflowRunLists(groups);
    const entry = (node: WorkflowRunNode): SidebarWorkflowRun => ({
      key: `${environmentId}:${node.run.runId}`,
      environmentId,
      node,
    });
    needsYou.push(...lists["needs-you"].map(entry));
    active.push(...lists.running.map(entry));
    recent.push(...groups.workflows.flatMap((section) => section.finished).map(entry));
  }
  return {
    needsYou: needsYou.toSorted(byChange),
    active: active.toSorted(byChange),
    recent: recent.toSorted(byChange).slice(0, recentLimit),
  };
}

export type WorkflowRunMenuId =
  | "add-to-chat"
  | "open-definition"
  | "copy"
  | "copy-run-id"
  | "copy-workflow-name"
  | "resume"
  | "stop";

export interface WorkflowRunMenuState {
  readonly run: Pick<WorkflowRun, "status" | "endedAt" | "retired">;
  /** A thread or draft on the run's environment is open, so its composer can take the run. */
  readonly canAddToChat: boolean;
  readonly canResume: boolean;
  readonly canCancel: boolean;
}

/** A sidebar run's context menu. Opening the run is the row's own click. */
export function buildWorkflowRunMenuItems(
  state: WorkflowRunMenuState,
  resolve: MessageResolver = mSource,
): ReadonlyArray<ContextMenuItem<WorkflowRunMenuId>> {
  const paused = state.run.status === "paused";
  return [
    ...(state.canAddToChat
      ? [
          {
            id: "add-to-chat" as const,
            label: resolve(msg("Add to chat")),
            icon: "message-square-plus",
          },
        ]
      : []),
    { id: "open-definition", label: resolve(msg("Open definition")), icon: "file-code" },
    {
      id: "copy",
      label: resolve(msg({ context: "submenu of things to copy" })`Copy`),
      icon: "copy",
      children: [
        { id: "copy-run-id", label: resolve(msg("Run ID")), icon: "hash" },
        { id: "copy-workflow-name", label: resolve(msg("Workflow name")), icon: "workflow" },
      ],
    },
    ...(paused
      ? [
          {
            id: "resume" as const,
            label: resolve(msg("Resume run")),
            icon: "play",
            disabled: state.run.retired || !state.canResume,
            separatorBefore: true,
          },
        ]
      : []),
    ...(state.run.endedAt === null
      ? [
          {
            id: "stop" as const,
            label: resolve(msg("Stop run")),
            icon: "square",
            destructive: true,
            disabled: !state.canCancel,
            ...(paused ? {} : { separatorBefore: true }),
          },
        ]
      : []),
  ];
}
