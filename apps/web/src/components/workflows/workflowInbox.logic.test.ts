import { workflowReferencePullRequest } from "@t3tools/client-runtime/workflows";
import { ProjectId, type WorkflowRunSubject, type WorkflowRunsSnapshot } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  showsReference,
  workflowDistinctReferences,
  workflowInAppReference,
  workflowInboxNext,
  workflowInboxPrimaryLink,
  workflowInboxRows,
  workflowLinkReference,
  workflowPaneReference,
} from "./workflowInbox.logic";

const run = (runId: string, title: string, url: string) => ({
  runId,
  workflow: url.includes("/pull/") ? "pr-review" : "issue-triage",
  version: 1,
  title,
  status: "waiting" as const,
  detail: null,
  result: null,
  pauses: 0,
  retired: false,
  resumesAt: null,
  parentRunId: null,
  parentStep: null,
  subject: { kind: "url", key: url, address: url, title: "", url },
  startedAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
  endedAt: null,
});
const question = (runId: string, askedAt: string, kind: string) => ({
  runId,
  name: "ask",
  request: { title: `${runId}?`, choices: ["Yes", "No"] },
  kind,
  askedAt,
  thread: null,
});
const snapshot: WorkflowRunsSnapshot = {
  workflows: [],
  runs: [
    run("a", "#1 Crash on start", "https://example.com/o/r/issues/1"),
    run("b", "PR #2 Fix crash", "https://example.com/o/r/pull/2"),
    run("c", "#3 Slow diff", "https://example.com/o/r/issues/3"),
  ],
  questions: [
    question("a", "2026-12-01T10:00:00.000Z", "bug"),
    question("b", "2026-12-01T11:00:00.000Z", "merge"),
    question("c", "2026-12-01T12:00:00.000Z", "bug"),
  ],
};
const rows = workflowInboxRows(snapshot);
const keys = (list: ReadonlyArray<{ readonly key: string }>) => list.map((row) => row.key);

describe("workflow inbox queue", () => {
  it("reads a subject's kind before its address, and only the address's path, even where URL.parse is missing", () => {
    const issueUrl = "https://github.com/acme/app/issues/7?next=/pull/8";
    const pageUrl = "https://example.com/report?next=/pull/8#/issues/9";
    const parse = URL.parse;
    Reflect.deleteProperty(URL, "parse");
    try {
      const typed = workflowInboxRows({
        workflows: [],
        runs: [
          {
            ...run("a", "Issue", issueUrl),
            subject: { ...run("a", "", issueUrl).subject, kind: "issue" },
          },
          run("b", "Page", pageUrl),
          run("c", "PR", "https://github.com/acme/app/pull/8"),
          run("d", "Broken", "not a url /pull/8"),
        ],
        questions: ["a", "b", "c", "d"].map((id) =>
          question(id, "2026-12-01T10:00:00.000Z", "bug"),
        ),
      });
      expect(typed.map((row) => row.item)).toEqual(["issue", "other", "pr", "other"]);
    } finally {
      URL.parse = parse;
    }
  });

  it("advances to the next open row, then back, then to nothing at the end", () => {
    const [a, b, c] = keys(rows) as [string, string, string];
    expect(workflowInboxNext(rows, a, (key) => key !== a)).toBe(b);
    // The last row resolved: the nearest open one before it.
    expect(workflowInboxNext(rows, c, (key) => key === a)).toBe(a);
    expect(workflowInboxNext(rows, c, () => false)).toBeNull();
  });
});

describe("workflow links", () => {
  const pullRequest: WorkflowRunSubject = {
    kind: "pullRequest",
    key: JSON.stringify(["github.com", "acme/app", 12]),
    address: { projectId: "project-1", host: "github.com", repository: "acme/app", number: 12 },
    title: "Fix crash",
    url: "https://github.com/acme/app/pull/12",
  };
  const page: WorkflowRunSubject = {
    kind: "url",
    key: "https://example.com/report",
    address: { url: "https://example.com/report" },
    title: "Report",
    url: "https://example.com/report",
  };
  const references = [page, pullRequest];
  const nowhere = () => null;
  const elsewhere = (url: string) =>
    url.includes("/other/")
      ? { projectId: ProjectId.make("project-2"), repository: "acme/other", number: 3 }
      : null;

  it("finds the run's own pull request however the link names it", () => {
    for (const url of [
      "https://github.com/acme/app/pull/12",
      "https://github.com/acme/app/pull/12/",
      "https://github.com/acme/app/pull/12#issuecomment-1",
      "https://github.com/acme/app/pull/12/files#diff-abc",
      "https://github.com/ACME/App/pull/12",
    ]) {
      expect(workflowLinkReference(references, url, nowhere)).toBe(pullRequest);
    }
  });

  it("opens nothing for a link to a page the app has no view of", () => {
    expect(workflowLinkReference(references, "https://example.com/report", nowhere)).toBeNull();
    expect(workflowLinkReference(references, "https://github.com/acme/app", elsewhere)).toBeNull();
  });

  it("opens a pull request the run does not list by its address, which the pane reads back", () => {
    const url = "https://github.com/acme/other/pull/3#discussion";
    const linked = workflowLinkReference(references, url, elsewhere);
    expect(linked).toMatchObject({
      kind: "pullRequest",
      key: "https://github.com/acme/other/pull/3",
    });
    expect(workflowReferencePullRequest(linked!)).toEqual({
      projectId: "project-2",
      repository: "acme/other",
      number: 3,
    });
    expect(workflowLinkReference(references, url, nowhere)).toBeNull();
    // Its other pages and a query are the same pull request, so the same tab.
    for (const other of [
      "https://github.com/acme/other/pull/3/files",
      "https://github.com/acme/other/pull/3?notification_referrer_id=1",
      "https://github.com/acme/other/pull/3/",
    ]) {
      expect(workflowLinkReference(references, other, elsewhere)).toMatchObject({
        key: "https://github.com/acme/other/pull/3",
        url: "https://github.com/acme/other/pull/3",
      });
    }

    const tab = { kind: linked!.kind, key: linked!.key };
    expect(workflowPaneReference(references, tab, elsewhere)).toEqual(linked);
    // A tab naming one the run no longer lists shows nothing.
    expect(
      workflowPaneReference([], { kind: pullRequest.kind, key: pullRequest.key }, elsewhere),
    ).toBeNull();
  });

  it("shows none of the run's items in a thread's browser, though the thread is one of them", () => {
    const thread: WorkflowRunSubject = {
      kind: "thread",
      key: "t1",
      address: { threadId: "t1" },
      title: "Agent",
      url: null,
    };
    const browser = { browser: "t1" };
    expect(showsReference({ thread: "t1" }, thread)).toBe(true);
    expect(showsReference(browser, thread)).toBe(false);
    expect(workflowPaneReference([...references, thread], browser, elsewhere)).toBeNull();
  });
});

describe("a pull request run's web address subject", () => {
  const url = "https://github.com/acme/repo/pull/3711";
  const subject: WorkflowRunSubject = { kind: "url", key: url, address: { url }, title: "", url };
  const pullRequest: WorkflowRunSubject = {
    kind: "pullRequest",
    key: JSON.stringify(["github.com", "acme/repo", 3711]),
    address: { projectId: "project-1", host: "github.com", repository: "acme/repo", number: 3711 },
    title: "Fix crash",
    url,
  };
  const page: WorkflowRunSubject = {
    kind: "url",
    key: "https://example.com/report",
    address: { url: "https://example.com/report" },
    title: "Report",
    url: "https://example.com/report",
  };
  const nowhere = () => null;
  const placed = (link: string) =>
    link.includes("/pull/3711")
      ? { projectId: ProjectId.make("project-1"), repository: "acme/repo", number: 3711 }
      : null;

  it("opens the run's pull request at that address", () => {
    expect(workflowInAppReference([subject, pullRequest], subject, nowhere)).toBe(pullRequest);
  });

  it("opens a pull request the app places when the run lists none", () => {
    const opened = workflowInAppReference([subject], subject, placed);
    expect(opened).toMatchObject({ kind: "pullRequest", key: url, url });
    expect(workflowReferencePullRequest(opened)).toEqual({
      projectId: "project-1",
      repository: "acme/repo",
      number: 3711,
    });
  });

  it("leaves an address the app has no view of as it is", () => {
    expect(workflowInAppReference([page, pullRequest], page, placed)).toBe(page);
    expect(workflowInAppReference([subject], subject, nowhere)).toBe(subject);
  });

  it("is what a moved selection follows", () => {
    const [row] = workflowInboxRows({
      workflows: [],
      runs: [{ ...run("a", "PR", url), subject }],
      questions: [question("a", "2026-12-01T10:00:00.000Z", "merge")],
    });
    expect(workflowInboxPrimaryLink(row!, placed)).toMatchObject({ kind: "pullRequest", key: url });
    expect(workflowInboxPrimaryLink(row!, nowhere)).toBeNull();
  });

  it("gets no chip beside the pull request it names", () => {
    expect(workflowDistinctReferences([subject, pullRequest, page])).toEqual([pullRequest, page]);
    expect(workflowDistinctReferences([subject, page])).toEqual([subject, page]);
  });
});
