import { describe, expect, it } from "vite-plus/test";

import {
  activeWorkflowPaneTab,
  closeWorkflowPaneTab,
  openWorkflowPaneTab,
  readWorkflowPane,
  toggleWorkflowPaneTab,
  workflowBrowserTab,
  workflowPaneSplits,
  type WorkflowPaneState,
} from "./workflowPane.logic";

const issue = { kind: "issue", key: "i412" };
const pullRequest = { kind: "pullRequest", key: "p418" };
const transcript = { thread: "workflow:ab", env: "env-2" };

describe("the pane beside a run", () => {
  it("opens a tab once, shows it, and closing one shows the tab beside it", () => {
    let state: WorkflowPaneState = {};
    state = openWorkflowPaneTab(state, issue);
    state = openWorkflowPaneTab(state, pullRequest);
    state = openWorkflowPaneTab(state, transcript);
    expect(state).toEqual({ pane: [issue, pullRequest, transcript] });
    state = openWorkflowPaneTab(state, { ...issue });
    expect(state).toEqual({ pane: [issue, pullRequest, transcript], tab: 0 });
    state = closeWorkflowPaneTab(state, 0);
    expect(activeWorkflowPaneTab(state)).toEqual(pullRequest);
    // Closing one that does not show leaves the one that does.
    state = closeWorkflowPaneTab(state, 1);
    expect(state).toEqual({ pane: [pullRequest] });
    expect(closeWorkflowPaneTab(state, 0)).toEqual({});
  });
});

describe("a thread's browser beside a run", () => {
  const browser = { browser: "workflow:ab" };
  const linkedBrowser = { browser: "workflow:ab", env: "env-2" };

  it("reads back from the address, without blank ids or the same tab twice", () => {
    expect(
      readWorkflowPane(
        [
          browser,
          linkedBrowser,
          { ...browser },
          { browser: "" },
          { browser: "  " },
          { browser: "workflow:cd", env: " " },
        ],
        undefined,
      ),
    ).toEqual({ pane: [browser, linkedBrowser], tab: undefined });
  });

  it("is a tab of its own beside the same thread's transcript", () => {
    const transcript = { thread: "workflow:ab" };
    let state: WorkflowPaneState = openWorkflowPaneTab({}, transcript);
    state = openWorkflowPaneTab(state, browser);
    expect(state).toEqual({ pane: [transcript, browser] });
    expect(readWorkflowPane(state.pane, undefined).pane).toEqual([transcript, browser]);
    expect(openWorkflowPaneTab(state, { ...transcript })).toEqual({
      pane: [transcript, browser],
      tab: 0,
    });
  });

  it("opens, shows and closes as the other tabs do", () => {
    let state: WorkflowPaneState = openWorkflowPaneTab({}, browser);
    expect(openWorkflowPaneTab(state, { ...browser })).toEqual(state);
    state = openWorkflowPaneTab(state, linkedBrowser);
    expect(activeWorkflowPaneTab(state)).toEqual(linkedBrowser);
    state = toggleWorkflowPaneTab(state, linkedBrowser);
    expect(state).toEqual({ pane: [browser] });
    expect(closeWorkflowPaneTab(state, 0)).toEqual({});
  });

  it("names the thread's environment only when it is not the run's", () => {
    expect(
      workflowBrowserTab({ threadId: "workflow:ab", environmentId: "env-1" }, "env-1"),
    ).toEqual(browser);
    expect(
      workflowBrowserTab({ threadId: "workflow:ab", environmentId: "env-2" }, "env-1"),
    ).toEqual(linkedBrowser);
  });
});

describe("what opens beside the question", () => {
  it("splits for a browser, pull request or issue, and leaves a transcript over it", () => {
    expect(workflowPaneSplits({ browser: "workflow:ab" })).toBe(true);
    expect(workflowPaneSplits({ browser: "workflow:ab", env: "env-2" })).toBe(true);
    expect(workflowPaneSplits(pullRequest)).toBe(true);
    expect(workflowPaneSplits(issue)).toBe(true);
    expect(workflowPaneSplits(transcript)).toBe(false);
    expect(workflowPaneSplits({ thread: "workflow:ab" })).toBe(false);
    expect(workflowPaneSplits(null)).toBe(false);
  });
});
