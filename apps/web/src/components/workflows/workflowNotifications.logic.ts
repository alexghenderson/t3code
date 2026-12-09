import { groupWorkflowRuns, listedWorkflowRuns } from "@t3tools/client-runtime/workflows";
import type { WorkflowRunsSnapshot } from "@t3tools/contracts";

export type WorkflowRunPhase = "needs-you" | "active" | "finished";

export interface WorkflowRunObservation {
  readonly phase: WorkflowRunPhase;
  /** Ended as completed, not stopped or cancelled. */
  readonly completed: boolean;
  readonly title: string;
  readonly startedAtMs: number;
}

export type WorkflowNotificationKind = "needs-you" | "finished";

/**
 * A run that first shows up this long before the list was first read still counts as new, so a
 * server clock a little ahead does not hide it. Older ones only came back into the list.
 */
const NEW_RUN_SLACK_MS = 5 * 60_000;

/**
 * Each whole piece of work in the list, by run id, as the sidebar lists it: a run another invoked
 * is part of that one. Skipped runs are left out, as the list does.
 */
export function observeWorkflowRuns(
  snapshot: WorkflowRunsSnapshot,
): ReadonlyMap<string, WorkflowRunObservation> {
  const groups = groupWorkflowRuns(
    snapshot.workflows,
    listedWorkflowRuns(snapshot.runs, false).runs,
    snapshot.questions,
  );
  const observed = new Map<string, WorkflowRunObservation>();
  const add = (phase: WorkflowRunPhase) => (node: (typeof groups.needsYou)[number]) => {
    const parsed = Date.parse(node.run.startedAt);
    observed.set(node.run.runId, {
      phase,
      completed: node.run.status === "completed",
      title: node.run.title.trim() || node.run.workflow,
      startedAtMs: Number.isFinite(parsed) ? parsed : 0,
    });
  };
  groups.needsYou.forEach(add("needs-you"));
  for (const section of groups.workflows) {
    section.active.forEach(add("active"));
    section.finished.forEach(add("finished"));
  }
  return observed;
}

/**
 * What to announce for a run that changed: it came to need the user, or it completed. A run not
 * seen before is announced only when it started after the list was first read.
 */
export function workflowNotificationKind(
  prior: WorkflowRunObservation | undefined,
  next: WorkflowRunObservation,
  firstReadAtMs: number,
): WorkflowNotificationKind | null {
  if (prior === undefined && next.startedAtMs < firstReadAtMs - NEW_RUN_SLACK_MS) return null;
  if (next.phase === prior?.phase) return null;
  if (next.phase === "needs-you") return "needs-you";
  if (next.phase === "finished" && next.completed) return "finished";
  return null;
}
