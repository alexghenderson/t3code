import {
  EnvironmentId,
  type WorkflowQuestion,
  type WorkflowRun,
  type WorkflowRunsSnapshot,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { buildWorkflowRunMenuItems, sidebarWorkflowSections } from "./sidebarWorkflows.logic";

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

describe("buildWorkflowRunMenuItems", () => {
  const menu = (fields: Partial<WorkflowRun>, canAddToChat = true, can = true) =>
    buildWorkflowRunMenuItems({
      run: run("r", fields),
      canAddToChat,
      canResume: can,
      canCancel: can,
    });
  const ids = (items: ReturnType<typeof menu>) => items.map((item) => item.id);

  it("offers resume only while paused and stop only until the run ends", () => {
    expect(ids(menu({ status: "running" }))).toEqual([
      "add-to-chat",
      "open-definition",
      "copy",
      "stop",
    ]);
    expect(ids(menu({ status: "paused" }))).toEqual([
      "add-to-chat",
      "open-definition",
      "copy",
      "resume",
      "stop",
    ]);
    expect(ids(menu({ status: "completed", endedAt: at(5) }))).toEqual([
      "add-to-chat",
      "open-definition",
      "copy",
    ]);
  });

  it("leaves out add to chat with no composer on the run's environment", () => {
    expect(ids(menu({}, false))).not.toContain("add-to-chat");
  });

  it("disables resume for a retired version and both without permission", () => {
    const retired = menu({ status: "paused", retired: true });
    expect(retired.find((item) => item.id === "resume")?.disabled).toBe(true);
    expect(retired.find((item) => item.id === "stop")?.disabled).toBe(false);
    const readOnly = menu({ status: "paused" }, true, false);
    expect(readOnly.filter((item) => item.disabled).map((item) => item.id)).toEqual([
      "resume",
      "stop",
    ]);
  });

  it("copies the run id or the workflow name", () => {
    const copy = menu({}).find((item) => item.id === "copy");
    expect(copy?.children?.map((item) => item.id)).toEqual(["copy-run-id", "copy-workflow-name"]);
  });
});
