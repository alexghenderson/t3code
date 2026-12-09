import type { WorkflowQuestion, WorkflowRun, WorkflowRunsSnapshot } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { observeWorkflowRuns, workflowNotificationKind } from "./workflowNotifications.logic";

const START = "2026-12-09T10:00:00.000Z";
const START_MS = Date.parse(START);

const run = (runId: string, fields: Partial<WorkflowRun> = {}): WorkflowRun => ({
  runId,
  workflow: "release",
  version: 1,
  title: runId,
  status: "running",
  detail: null,
  result: null,
  pauses: 0,
  retired: false,
  resumesAt: null,
  parentRunId: null,
  parentStep: null,
  startedAt: START,
  updatedAt: START,
  endedAt: null,
  ...fields,
});
const question = (runId: string): WorkflowQuestion => ({
  runId,
  name: "approve",
  request: { title: "Ship?" } as never,
  askedAt: START,
  thread: null,
});
const snapshot = (
  runs: ReadonlyArray<WorkflowRun>,
  questions: ReadonlyArray<WorkflowQuestion> = [],
): WorkflowRunsSnapshot => ({ workflows: [], runs, questions });

const kindOf = (
  before: WorkflowRunsSnapshot,
  after: WorkflowRunsSnapshot,
  runId: string,
  firstReadAtMs = START_MS,
) =>
  workflowNotificationKind(
    observeWorkflowRuns(before).get(runId),
    observeWorkflowRuns(after).get(runId)!,
    firstReadAtMs,
  );

describe("workflow notifications", () => {
  it("announces a run that comes to need the user, once", () => {
    const asking = snapshot([run("a", { status: "waiting" })], [question("a")]);
    expect(kindOf(snapshot([run("a")]), asking, "a")).toBe("needs-you");
    expect(kindOf(asking, asking, "a")).toBeNull();
  });

  it("announces a run that a run it invoked makes wait on the user", () => {
    const parent = run("a", { status: "waiting" });
    const child = run("b", { parentRunId: "a", status: "paused" });
    const asking = snapshot([parent, child]);
    expect(observeWorkflowRuns(asking).has("b")).toBe(false);
    expect(kindOf(snapshot([parent, run("b", { parentRunId: "a" })]), asking, "a")).toBe(
      "needs-you",
    );
  });

  it("announces a completed run but not a stopped one", () => {
    const ended = { endedAt: "2026-12-09T10:05:00.000Z" };
    expect(
      kindOf(snapshot([run("a")]), snapshot([run("a", { status: "completed", ...ended })]), "a"),
    ).toBe("finished");
    expect(
      kindOf(snapshot([run("a")]), snapshot([run("a", { status: "stopped", ...ended })]), "a"),
    ).toBeNull();
  });

  it("announces a new run only when it started after the list was first read", () => {
    const done = snapshot([run("a", { status: "completed", endedAt: "2026-12-09T10:05:00.000Z" })]);
    expect(kindOf(snapshot([]), done, "a")).toBe("finished");
    expect(kindOf(snapshot([]), done, "a", START_MS + 60 * 60_000)).toBeNull();
  });
});
