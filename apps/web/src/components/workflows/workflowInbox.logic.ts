import {
  readWorkflowQuestion,
  type WorkflowRunNode,
  workflowReferenceIssue,
  workflowReferenceLabel,
  workflowReferencePullRequest,
  workflowReferenceThreadId,
  type WorkflowQuestionView,
} from "@t3tools/client-runtime/workflows";
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import {
  type ProjectId,
  WorkflowReferenceKind,
  workflowQuestionKey,
  type WorkflowQuestion,
  type WorkflowRun,
  type WorkflowRunSubject,
  type WorkflowRunsSnapshot,
  type WorkflowStep,
} from "@t3tools/contracts";
import { parseUrl } from "@t3tools/shared/url";

import type { WorkflowPaneTab } from "./workflowPane.logic";

/** A question open on a run: what a row is decided by. */
export interface WorkflowInboxAsk {
  /** The question's own key, which its draft, answer and progress are kept under. */
  readonly key: string;
  readonly question: WorkflowQuestion;
  readonly view: WorkflowQuestionView;
  /** The question's kind, or "" for one asked without one. */
  readonly kind: string;
}

/**
 * A row of the list, in either scope: an open question with its run under Needs you, a whole run
 * under All runs. Either way the same row, decided where it stands when it has an ask.
 */
export interface WorkflowInboxRow {
  readonly key: string;
  /** The run the row is: the one that asks under Needs you, the whole piece of work under All. */
  readonly runId: string;
  readonly run: WorkflowRun | null;
  readonly ask: WorkflowInboxAsk | null;
  readonly item: "issue" | "pr" | "other";
}

const workflowInboxAsk = (question: WorkflowQuestion): WorkflowInboxAsk => ({
  key: workflowQuestionKey(question),
  question,
  view: readWorkflowQuestion(question),
  kind: question.kind ?? "",
});

export type WorkflowInboxSort = "oldest" | "newest";

export interface WorkflowInboxFilter {
  readonly text: string;
  /** null for every kind. */
  readonly kind: string | null;
  readonly sort: WorkflowInboxSort;
}

const itemOf = (run: WorkflowRun | null): WorkflowInboxRow["item"] => {
  const subject = run?.subject;
  if (subject === undefined) return "other";
  if (subject.kind === "pullRequest") return "pr";
  if (subject.kind === "issue") return "issue";
  const path = subject.url === null ? "" : (parseUrl(subject.url)?.pathname ?? "");
  if (/\/pulls?\/\d+/.test(path)) return "pr";
  if (/\/issues\/\d+/.test(path)) return "issue";
  return "other";
};

export function workflowInboxRows(snapshot: WorkflowRunsSnapshot): ReadonlyArray<WorkflowInboxRow> {
  const runs = new Map(snapshot.runs.map((run) => [run.runId, run]));
  return snapshot.questions.map((question) => {
    const run = runs.get(question.runId) ?? null;
    const ask = workflowInboxAsk(question);
    return { key: ask.key, runId: question.runId, run, ask, item: itemOf(run) };
  });
}

const firstQuestion = (node: WorkflowRunNode): WorkflowQuestion | undefined => {
  const own = node.questions[0];
  if (own !== undefined) return own;
  for (const child of node.children) {
    const question = firstQuestion(child);
    if (question !== undefined) return question;
  }
  return undefined;
};

/** All runs as rows: one per piece of work, with the first question open in it, if any. */
export function workflowInboxRunRows(
  nodes: ReadonlyArray<WorkflowRunNode>,
): ReadonlyArray<WorkflowInboxRow> {
  return nodes.map((node) => {
    const question = firstQuestion(node);
    return {
      key: `run:${node.run.runId}`,
      runId: node.run.runId,
      run: node.run,
      ask: question === undefined ? null : workflowInboxAsk(question),
      item: itemOf(node.run),
    };
  });
}

const matchesText = (row: WorkflowInboxRow, text: string) => {
  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = [
    row.ask?.view.title ?? "",
    row.run?.title ?? "",
    row.run?.workflow ?? "",
    ...(row.run?.tags ?? []),
  ]
    .join(" ")
    .toLowerCase();
  return words.every((word) => haystack.includes(word));
};

/** All runs as shown: in the order given, narrowed by the filter's words. */
export function workflowInboxRunList(
  rows: ReadonlyArray<WorkflowInboxRow>,
  text: string,
): ReadonlyArray<WorkflowInboxRow> {
  return rows.filter((row) => matchesText(row, text));
}

/**
 * The queue as shown: `open` rows plus the rows answered this session, which keep their place so
 * the rows around them do not move when one is resolved.
 */
export function workflowInboxQueue(
  open: ReadonlyArray<WorkflowInboxRow>,
  answered: ReadonlyArray<WorkflowInboxRow>,
  filter: WorkflowInboxFilter,
): ReadonlyArray<WorkflowInboxRow> {
  const openKeys = new Set(open.map((row) => row.key));
  const rows = [...open, ...answered.filter((row) => !openKeys.has(row.key))];
  const matches = (row: WorkflowInboxRow) =>
    (filter.kind === null || row.ask?.kind === filter.kind) && matchesText(row, filter.text);
  const direction = filter.sort === "oldest" ? 1 : -1;
  return rows
    .filter(matches)
    .toSorted(
      (left, right) =>
        direction *
          (left.ask?.question.askedAt ?? "").localeCompare(right.ask?.question.askedAt ?? "") ||
        left.key.localeCompare(right.key),
    );
}

/**
 * Where the selection goes once `from` is resolved: the next open row after it in the queue as
 * shown, else the nearest open one before it, else nowhere (the queue is clear).
 */
export function workflowInboxNext(
  queue: ReadonlyArray<WorkflowInboxRow>,
  from: string,
  isOpen: (key: string) => boolean,
): string | null {
  const at = queue.findIndex((row) => row.key === from);
  if (at === -1) return queue.find((row) => isOpen(row.key))?.key ?? null;
  const after = queue.slice(at + 1).find((row) => isOpen(row.key));
  if (after !== undefined) return after.key;
  return queue.slice(0, at).findLast((row) => isOpen(row.key))?.key ?? null;
}

/** The open row `step` rows away from `from`, skipping answered ones; stays put at either end. */
export function workflowInboxStep(
  queue: ReadonlyArray<WorkflowInboxRow>,
  from: string | null,
  step: 1 | -1,
  isOpen: (key: string) => boolean,
): string | null {
  const openRows = queue.filter((row) => isOpen(row.key) || row.key === from);
  if (openRows.length === 0) return null;
  const at = from === null ? -1 : openRows.findIndex((row) => row.key === from);
  if (at === -1) return (step === 1 ? openRows[0] : openRows.at(-1))?.key ?? null;
  const next = Math.min(openRows.length - 1, Math.max(0, at + step));
  return openRows[next]?.key ?? null;
}

/** What a question links to: what opens beside the queue, and what only opens on the web. */
export interface WorkflowInboxLinks {
  /** Issues, pull requests and agent threads the app's own views open; the run's subject first. */
  readonly inApp: ReadonlyArray<WorkflowRunSubject>;
  readonly external: ReadonlyArray<{ readonly label: string; readonly url: string }>;
}

const opensInApp = (reference: WorkflowRunSubject) =>
  workflowReferenceIssue(reference) !== null ||
  workflowReferencePullRequest(reference) !== null ||
  workflowReferenceThreadId(reference) !== null;

/**
 * The subject, or the item its address names, such as the pull request a web address subject
 * points at, when the app can open it beside the queue: what a moved selection follows.
 */
export function workflowInboxPrimaryLink(
  row: WorkflowInboxRow,
  pullRequestAt: (url: string) => WorkflowLinkedPullRequest | null,
): WorkflowRunSubject | null {
  const subject = row.run?.subject;
  if (subject === undefined) return null;
  const target = workflowInAppReference([], subject, pullRequestAt);
  return opensInApp(target) ? target : null;
}

/** The addresses of the items the app opens itself, which a bare link to the same place repeats. */
const inAppAddresses = (references: ReadonlyArray<WorkflowRunSubject>) =>
  new Set(
    references.flatMap((reference) =>
      opensInApp(reference) && reference.url !== null ? [linkAddress(reference.url)] : [],
    ),
  );

/**
 * The run's references as chips show them: a web address another of its items already stands
 * for, such as a pull request run's own address beside that pull request, is left out.
 */
export function workflowDistinctReferences<Reference extends WorkflowRunSubject>(
  references: ReadonlyArray<Reference>,
): ReadonlyArray<Reference> {
  const covered = inAppAddresses(references);
  return references.filter(
    (reference) =>
      opensInApp(reference) || reference.url === null || !covered.has(linkAddress(reference.url)),
  );
}

export function workflowInboxLinks(
  row: WorkflowInboxRow,
  references: ReadonlyArray<WorkflowRunSubject>,
): WorkflowInboxLinks {
  const seen = new Set<string>();
  const all = [...(row.run?.subject === undefined ? [] : [row.run.subject]), ...references].filter(
    (reference) => {
      const key = `${reference.kind}:${reference.key}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    },
  );
  const inApp = all.filter(opensInApp);
  const covered = inAppAddresses(inApp);
  const external: Array<{ readonly label: string; readonly url: string }> = [];
  const addExternal = (label: string, url: string) => {
    if (covered.has(linkAddress(url))) return;
    covered.add(linkAddress(url));
    external.push({ label, url });
  };
  for (const reference of all) {
    if (!opensInApp(reference) && reference.url !== null) {
      addExternal(workflowReferenceLabel(reference), reference.url);
    }
  }
  for (const link of row.ask?.view.links ?? []) addExternal(link.label, link.url);
  return { inApp, external };
}

/** Whether `tab` in the pane beside the queue shows `reference`. */
export function showsReference(tab: WorkflowPaneTab | null, reference: WorkflowRunSubject) {
  if (tab === null) return false;
  if ("thread" in tab) {
    const address = reference.address as { readonly threadId?: unknown } | null;
    return reference.kind === "thread" && address?.threadId === tab.thread;
  }
  // A thread's browser is no item of the run's.
  if ("browser" in tab) return false;
  return tab.kind === reference.kind && tab.key === reference.key;
}

/** Where a pull request a link names lives in the app: what its own view needs to open it. */
export interface WorkflowLinkedPullRequest {
  readonly projectId: ProjectId;
  readonly repository: string;
  readonly number: number;
  readonly host?: string | undefined;
}

/** A link's address without its fragment or a trailing slash, so two ways to write one match. */
const linkAddress = (url: string) => url.replace(/#.*$/su, "").replace(/\/+$/u, "");

/**
 * The item a link in a run opens beside it: the run's own at the same address or naming the same
 * pull request, such as its files tab; else any pull request `pullRequestAt` places in the app,
 * kept by its canonical address so the pane opens it again from the address bar. Null for anything
 * else.
 */
export function workflowLinkReference(
  references: ReadonlyArray<WorkflowRunSubject>,
  url: string,
  pullRequestAt: (url: string) => WorkflowLinkedPullRequest | null,
): WorkflowRunSubject | null {
  const address = linkAddress(url);
  const parsed = sourceControlClients.parseChangeRequestUrl(url);
  const link = parsed?.link;
  const own = references.find((reference) => {
    if (!opensInApp(reference)) return false;
    if (reference.url !== null && linkAddress(reference.url) === address) return true;
    const pullRequest = workflowReferencePullRequest(reference);
    return (
      link !== undefined &&
      pullRequest !== null &&
      pullRequest.number === link.number &&
      pullRequest.repository.toLowerCase() === link.repository.toLowerCase()
    );
  });
  if (own !== undefined) return own;
  if (parsed === null || link === undefined) return null;
  const pullRequest = pullRequestAt(url);
  // One tab per pull request, however the link names it: its files tab, a comment, a query. The
  // pane opens it at its summary, so nothing past its own address is kept.
  const canonical =
    parsed.definition.changeRequestUrl({
      host: link.host,
      repository: link.repository,
      number: link.number,
      webUrl: link.repositoryUrl,
    }) ?? address;
  return pullRequest === null
    ? null
    : {
        kind: WorkflowReferenceKind.pullRequest,
        key: canonical,
        address: {
          projectId: pullRequest.projectId,
          repository: pullRequest.repository,
          number: pullRequest.number,
          ...(pullRequest.host === undefined ? {} : { host: pullRequest.host }),
        },
        title: "",
        // The same item from the click and from the address bar.
        url: canonical,
      };
}

/**
 * What opening `reference` beside the run shows: itself when the app has a view of it or it has no
 * address; else the item at its address, such as the pull request a web address subject names,
 * from the run's own or placed by `pullRequestAt`; else itself.
 */
export function workflowInAppReference(
  references: ReadonlyArray<WorkflowRunSubject>,
  reference: WorkflowRunSubject,
  pullRequestAt: (url: string) => WorkflowLinkedPullRequest | null,
): WorkflowRunSubject {
  if (opensInApp(reference) || reference.url === null) return reference;
  return workflowLinkReference(references, reference.url, pullRequestAt) ?? reference;
}

/**
 * What `tab` shows: one of the run's items, or a pull request a link opened, which the tab names
 * by its address. Null while it is neither.
 */
export function workflowPaneReference(
  references: ReadonlyArray<WorkflowRunSubject>,
  tab: WorkflowPaneTab | null,
  pullRequestAt: (url: string) => WorkflowLinkedPullRequest | null,
): WorkflowRunSubject | null {
  if (tab === null) return null;
  const own = references.find((reference) => showsReference(tab, reference));
  // A tab an older address keeps for a web address shows the item there, as a click now opens.
  if (own !== undefined) return workflowInAppReference(references, own, pullRequestAt);
  if (!("kind" in tab) || tab.kind !== WorkflowReferenceKind.pullRequest) return null;
  const linked = workflowLinkReference([], tab.key, pullRequestAt);
  return linked !== null && showsReference(tab, linked) ? linked : null;
}

/** The thread the run's latest agent step ran in, which its links open beside when they name none. */
export function workflowRunLatestThread(
  steps: ReadonlyArray<WorkflowStep> | undefined,
): { readonly threadId: string; readonly environmentId: string | null } | null {
  const step = steps?.findLast((candidate) => candidate.kind === "agent" && candidate.threadId);
  return step?.threadId == null
    ? null
    : { threadId: step.threadId, environmentId: step.environmentId };
}
