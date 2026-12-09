import {
  groupWorkflowRuns,
  listedWorkflowRuns,
  workflowRunLists,
  type WorkflowRunNode,
} from "@t3tools/client-runtime/workflows";
import type { EnvironmentId, WorkflowRunsSnapshot } from "@t3tools/contracts";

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
