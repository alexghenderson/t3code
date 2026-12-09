import {
  EnvironmentId,
  type WorkflowQuestion,
  type WorkflowRun,
  type WorkflowRunsSnapshot,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { sidebarWorkflowSections } from "./sidebarWorkflows.logic";

const at = (minute: number) => `2026-11-01T00:${String(minute).padStart(2, "0")}:00.000Z`;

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
  startedAt: at(0),
  updatedAt: at(0),
  endedAt: null,
  ...fields,
});

const question = (runId: string): WorkflowQuestion => ({
  runId,
  name: "approve",
  request: { title: "Ship?" } as never,
  askedAt: at(1),
  thread: null,
});

const snapshot = (
  runs: ReadonlyArray<WorkflowRun>,
  questions: ReadonlyArray<WorkflowQuestion> = [],
): WorkflowRunsSnapshot => ({ workflows: [], runs, questions });

const ended = (minute: number, status: WorkflowRun["status"] = "completed") => ({
  status,
  updatedAt: at(minute),
  endedAt: at(minute),
});

const primary = EnvironmentId.make("primary");
const secondary = EnvironmentId.make("secondary");
const ids = (runs: ReadonlyArray<{ readonly node: { readonly run: WorkflowRun } }>) =>
  runs.map((entry) => entry.node.run.runId);

describe("sidebarWorkflowSections", () => {
  it("puts questions and pauses under Needs you, the rest by whether it ended", () => {
    const sections = sidebarWorkflowSections([
      {
        environmentId: primary,
        snapshot: snapshot(
          [
            run("asks", { status: "waiting", updatedAt: at(3) }),
            run("paused", { status: "paused", updatedAt: at(4) }),
            run("working", { updatedAt: at(5) }),
            run("done", ended(6)),
          ],
          [question("asks")],
        ),
      },
    ]);
    expect(ids(sections.needsYou)).toEqual(["paused", "asks"]);
    expect(ids(sections.active)).toEqual(["working"]);
    expect(ids(sections.recent)).toEqual(["done"]);
  });

  it("lists a piece of work once, by its top run, under what its invoked runs need", () => {
    const sections = sidebarWorkflowSections([
      {
        environmentId: primary,
        snapshot: snapshot(
          [run("parent"), run("child", { parentRunId: "parent", status: "waiting" })],
          [question("child")],
        ),
      },
    ]);
    expect(ids(sections.needsYou)).toEqual(["parent"]);
    expect(sections.active).toEqual([]);
  });

  it("merges environments newest change first and keeps only the newest finished runs", () => {
    const sections = sidebarWorkflowSections(
      [
        {
          environmentId: primary,
          snapshot: snapshot([
            run("a", ended(1)),
            run("c", ended(3)),
            run("skip", ended(9, "skipped")),
          ]),
        },
        { environmentId: secondary, snapshot: snapshot([run("b", ended(2)), run("d", ended(4))]) },
      ],
      3,
    );
    expect(ids(sections.recent)).toEqual(["d", "c", "b"]);
    expect(sections.recent.map((entry) => entry.environmentId)).toEqual([
      secondary,
      primary,
      secondary,
    ]);
  });
});
