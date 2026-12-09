import { describe, expect, it } from "vite-plus/test";

import type { SidebarListItem } from "../Sidebar.logic";
import { sidebarItemsForNeedDrop, splitThreadsByNeed } from "./sidebarThreadNeeds.logic";

const thread = (id: string, asks = false, group?: string) => ({
  id,
  asks,
  ...(group === undefined ? {} : { group: { id: group } }),
});

describe("splitThreadsByNeed", () => {
  it("lists what needs the user first, each part in its own order", () => {
    const { needsYou, done } = splitThreadsByNeed(
      [thread("a"), thread("b", true), thread("c"), thread("d", true)],
      (candidate) => candidate.asks,
    );
    expect(needsYou.map((candidate) => candidate.id)).toEqual(["b", "d"]);
    expect(done.map((candidate) => candidate.id)).toEqual(["a", "c"]);
  });

  it("moves a group as one, under Needs you when any member needs the user", () => {
    const { needsYou, done } = splitThreadsByNeed(
      [thread("a", false, "g"), thread("b"), thread("c", true, "g")],
      (candidate) => candidate.asks,
    );
    expect(needsYou.map((candidate) => candidate.id)).toEqual(["a", "c"]);
    expect(done.map((candidate) => candidate.id)).toEqual(["b"]);
  });
});

describe("sidebarItemsForNeedDrop", () => {
  it("leaves out only the other part's active rows", () => {
    const items: SidebarListItem[] = [
      { kind: "marker", marker: "pinned-header" },
      { kind: "thread", key: "pinned", section: "pinned" },
      { kind: "marker", marker: "needs-you-header" },
      { kind: "thread", key: "asking", section: "active" },
      { kind: "marker", marker: "done-header" },
      { kind: "thread", key: "done", section: "active" },
      { kind: "thread", key: "settled", section: "settled" },
    ];
    const kept = sidebarItemsForNeedDrop(items, (item) => item.key !== "asking");
    expect(kept.map((item) => (item.kind === "marker" ? item.marker : item.key))).toEqual([
      "pinned-header",
      "pinned",
      "needs-you-header",
      "done-header",
      "done",
      "settled",
    ]);
  });
});
