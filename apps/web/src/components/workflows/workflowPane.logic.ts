import { WorkflowReferenceKind } from "@t3tools/contracts";

/**
 * What is open beside a run: agent transcripts and the things the run touched, one tab each. It
 * lives in the address, so a reload or a shared link opens the same tabs.
 */
export type WorkflowPaneTab =
  /** An agent's thread, and the linked environment it is in when not the run's own. */
  | { readonly thread: string; readonly env?: string }
  /** An agent thread's integrated browser, on the linked environment when not the run's own. */
  | { readonly browser: string; readonly env?: string }
  /** One of the run's references, by its kind and key. */
  | { readonly kind: string; readonly key: string };

export interface WorkflowPaneState {
  readonly pane?: ReadonlyArray<WorkflowPaneTab> | undefined;
  /** Which tab shows; the last one when it names none. */
  readonly tab?: number | undefined;
}

// A link is typed into an address bar: what it holds is capped like the rest of the address.
const MOST_TABS = 12;
const LONGEST = 400;
// A web address subject is keyed by the whole address, which can run past a short id.
const LONGEST_URL = 8192;

const text = (value: unknown, longest = LONGEST): value is string =>
  typeof value === "string" && value !== "" && value.length <= longest;

function readTab(raw: unknown): WorkflowPaneTab | null {
  if (typeof raw !== "object" || raw === null) return null;
  const fields = raw as Readonly<Record<string, unknown>>;
  // Blank ids cannot be made into a ThreadId or EnvironmentId, and a blank env is not this one.
  const blankEnv = text(fields.env) && !fields.env.trim();
  if (text(fields.thread)) {
    if (!fields.thread.trim() || blankEnv) return null;
    return text(fields.env)
      ? { thread: fields.thread, env: fields.env }
      : { thread: fields.thread };
  }
  if (text(fields.browser)) {
    if (!fields.browser.trim() || blankEnv) return null;
    return text(fields.env)
      ? { browser: fields.browser, env: fields.env }
      : { browser: fields.browser };
  }
  if (!text(fields.kind)) return null;
  return text(fields.key, fields.kind === WorkflowReferenceKind.url ? LONGEST_URL : LONGEST)
    ? { kind: fields.kind, key: fields.key }
    : null;
}

export const isWorkflowBrowserTab = (
  tab: WorkflowPaneTab | null,
): tab is Extract<WorkflowPaneTab, { readonly browser: string }> =>
  tab !== null && "browser" in tab;

/** The narrowest column a split leaves useful: a question and a panel of their own minimum widths. */
export const WORKFLOW_PANE_SPLIT_MIN_WIDTH = 800;

/**
 * Whether `tab` opens beside the question or run rather than over it, given room: a browser,
 * pull request or issue is read alongside what it belongs to. An agent's transcript is its own
 * reading, so it stays over the question.
 */
export const workflowPaneSplits = (tab: WorkflowPaneTab | null): boolean =>
  tab !== null && !("thread" in tab);

export const sameWorkflowPaneTab = (left: WorkflowPaneTab, right: WorkflowPaneTab) =>
  "thread" in left
    ? "thread" in right && left.thread === right.thread && left.env === right.env
    : "browser" in left
      ? "browser" in right && left.browser === right.browser && left.env === right.env
      : "kind" in right && left.kind === right.kind && left.key === right.key;

/** The browser tab of `thread`, which names its environment only when it is not the run's. */
export function workflowBrowserTab(
  thread: { readonly threadId: string; readonly environmentId: string },
  runEnvironmentId: string,
): WorkflowPaneTab {
  return thread.environmentId === runEnvironmentId
    ? { browser: thread.threadId }
    : { browser: thread.threadId, env: thread.environmentId };
}

/** The pane an address names, without what it cannot read or holds twice. */
export function readWorkflowPane(rawPane: unknown, rawTab: unknown): WorkflowPaneState {
  const entries: ReadonlyArray<unknown> = Array.isArray(rawPane) ? rawPane : [];
  const tabs: Array<WorkflowPaneTab> = [];
  for (const raw of entries) {
    const tab = readTab(raw);
    if (tab === null || tabs.some((open) => sameWorkflowPaneTab(open, tab))) continue;
    tabs.push(tab);
    if (tabs.length === MOST_TABS) break;
  }
  // The router keeps any address value validateSearch leaves out, so what cannot be read is cleared, not omitted.
  if (tabs.length === 0) return { pane: undefined, tab: undefined };
  const tab =
    typeof rawTab === "number"
      ? rawTab
      : typeof rawTab === "string" && rawTab.trim() !== ""
        ? Number(rawTab)
        : Number.NaN;
  const selected = readTab(entries[tab]);
  const at = selected === null ? -1 : tabs.findIndex((open) => sameWorkflowPaneTab(open, selected));
  return {
    pane: tabs,
    tab: at >= 0 && at < tabs.length - 1 ? at : undefined,
  };
}

/** The index of the tab that shows, or -1 when nothing is open. */
function activeWorkflowPaneIndex(state: WorkflowPaneState): number {
  const count = state.pane?.length ?? 0;
  return state.tab !== undefined && state.tab < count ? state.tab : count - 1;
}

export function activeWorkflowPaneTab(state: WorkflowPaneState): WorkflowPaneTab | null {
  return state.pane?.[activeWorkflowPaneIndex(state)] ?? null;
}

const stateOf = (tabs: ReadonlyArray<WorkflowPaneTab>, active: number): WorkflowPaneState =>
  tabs.length === 0
    ? {}
    : active === tabs.length - 1
      ? { pane: tabs }
      : { pane: tabs, tab: active };

/** Shows `tab`, opening it after the others when it is not open yet. */
export function openWorkflowPaneTab(
  state: WorkflowPaneState,
  tab: WorkflowPaneTab,
): WorkflowPaneState {
  const tabs = state.pane ?? [];
  const at = tabs.findIndex((open) => sameWorkflowPaneTab(open, tab));
  if (at !== -1) return stateOf(tabs, at);
  const next = [...tabs, tab].slice(-MOST_TABS);
  return stateOf(next, next.length - 1);
}

/** Closes the tab at `index`. The one beside it shows if it was showing. */
export function closeWorkflowPaneTab(state: WorkflowPaneState, index: number): WorkflowPaneState {
  const tabs = state.pane ?? [];
  if (index < 0 || index >= tabs.length) return state;
  const active = activeWorkflowPaneIndex(state);
  const rest = tabs.filter((_, at) => at !== index);
  return stateOf(rest, active > index ? active - 1 : Math.min(active, rest.length - 1));
}

/** Asking for the tab that shows closes it, as the pressed control that asked says it will. */
export function toggleWorkflowPaneTab(
  state: WorkflowPaneState,
  tab: WorkflowPaneTab,
): WorkflowPaneState {
  const active = activeWorkflowPaneTab(state);
  return active !== null && sameWorkflowPaneTab(active, tab)
    ? closeWorkflowPaneTab(state, activeWorkflowPaneIndex(state))
    : openWorkflowPaneTab(state, tab);
}
