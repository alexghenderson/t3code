import { threadWokeAt } from "@t3tools/client-runtime/state/thread-settled";
import {
  resolveThreadListRowStatus,
  type ThreadListStatus,
} from "@t3tools/client-runtime/state/thread-status";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

import type { SidebarListItem } from "../Sidebar.logic";

const NEEDS_YOU_STATUSES: ReadonlySet<ThreadListStatus> = new Set([
  "approval",
  "input",
  "request",
  "failed",
  "limited",
]);

/**
 * Whether an active thread waits on the user: it asks for something, failed, hit a limit, or woke
 * from a snooze and has not been opened since. Everything else is done.
 */
export function threadNeedsYou(
  thread: EnvironmentThreadShell,
  input: { readonly now: string; readonly lastVisitedAt: string | undefined },
): boolean {
  if (
    NEEDS_YOU_STATUSES.has(
      resolveThreadListRowStatus({ ...thread, lastVisitedAt: input.lastVisitedAt }),
    )
  ) {
    return true;
  }
  if (thread.settledOverride === "settled") return false;
  const wokeAt = threadWokeAt(thread, { now: input.now });
  if (wokeAt === null) return false;
  if (input.lastVisitedAt === undefined) return true;
  return Date.parse(input.lastVisitedAt) < Date.parse(wokeAt);
}

/**
 * Active threads with those that need the user first, each part kept in its own order. A group's
 * members move as one, under Needs you when any of them needs the user.
 */
export function splitThreadsByNeed<
  T extends { readonly group?: { readonly id: string } | null | undefined },
>(
  threads: readonly T[],
  needs: (thread: T) => boolean,
): { readonly needsYou: readonly T[]; readonly done: readonly T[] } {
  const groupNeeds = new Map<string, boolean>();
  for (const thread of threads) {
    if (!thread.group) continue;
    groupNeeds.set(thread.group.id, (groupNeeds.get(thread.group.id) ?? false) || needs(thread));
  }
  const needsYou: T[] = [];
  const done: T[] = [];
  for (const thread of threads) {
    const asks = thread.group ? groupNeeds.get(thread.group.id)! : needs(thread);
    (asks ? needsYou : done).push(thread);
  }
  return { needsYou, done };
}

/**
 * The list a drop is planned on: active rows of the other part are left out, so a reorder only
 * ever moves a thread among threads of its own part, whose order keys run in order.
 */
export function sidebarItemsForNeedDrop(
  items: readonly SidebarListItem[],
  keepActive: (item: Exclude<SidebarListItem, { kind: "marker" }>) => boolean,
): readonly SidebarListItem[] {
  return items.filter(
    (item) => item.kind === "marker" || item.section !== "active" || keepActive(item),
  );
}
