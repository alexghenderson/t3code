import type { PreviewSessionSnapshot, ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { lazy, Suspense } from "react";

import { useThreadPreviewState } from "../../previewStateStore";
import { selectSelectedRightPanelSurface, useRightPanelStore } from "../../rightPanelStore";
import { Toggle, ToggleGroup } from "../ui/toggle-group";

const PreviewPanel = lazy(() =>
  import("../preview/PreviewPanel").then((module) => ({ default: module.PreviewPanel })),
);

function pageLabel(snapshot: PreviewSessionSnapshot): string | null {
  if (snapshot.navStatus._tag === "Idle") return null;
  if (snapshot.navStatus.title.trim().length > 0) return snapshot.navStatus.title;
  try {
    return new URL(snapshot.navStatus.url).host || null;
  } catch {
    return null;
  }
}

/**
 * An agent thread's integrated browser beside a workflow run. It shows the tab the thread's panel
 * has picked, and switches between the thread's tabs; opening and closing them stays with the
 * thread.
 */
export default function WorkflowBrowserPane({
  threadRef,
}: {
  readonly threadRef: ScopedThreadRef;
}) {
  const gt = useGT();
  const previewState = useThreadPreviewState(threadRef);
  const selected = useRightPanelStore((state) =>
    selectSelectedRightPanelSurface(state.byThreadKey, threadRef),
  );
  const tabs = Object.values(previewState.sessions).filter(
    (session) => !previewState.closingTabIds.has(session.tabId),
  );
  const pickedTabId =
    selected?.kind === "preview" &&
    selected.resourceId !== null &&
    tabs.some((session) => session.tabId === selected.resourceId)
      ? selected.resourceId
      : null;
  // The switcher and the browser show this one tab, so they can't disagree.
  const shownTabId = pickedTabId ?? previewState.activeTabId;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {tabs.length < 2 ? null : (
        <div className="flex shrink-0 overflow-x-auto border-b px-2 py-1">
          <ToggleGroup
            aria-label={gt`Browser tabs`}
            value={shownTabId === null ? [] : [shownTabId]}
            onValueChange={(next) => {
              const tabId = next[0];
              if (tabId !== undefined) useRightPanelStore.getState().openBrowser(threadRef, tabId);
            }}
          >
            {tabs.map((session) => (
              <Toggle key={session.tabId} value={session.tabId} className="max-w-48">
                <span className="truncate">{pageLabel(session) ?? gt`Browser`}</span>
              </Toggle>
            ))}
          </ToggleGroup>
        </div>
      )}
      <Suspense fallback={null}>
        <PreviewPanel
          mode="embedded"
          threadRef={threadRef}
          tabId={shownTabId}
          visible
          pictureInPicture={false}
          pickElement={false}
          attachCaptures={false}
        />
      </Suspense>
    </div>
  );
}
