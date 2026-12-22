import { msg, getMessages } from "gt-react";
import type { AnyRouter } from "@tanstack/react-router";
import type { EnvironmentId, ThreadId, WorkflowRunsSnapshot } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, type AtomRegistry } from "effect/reactivity";
import { CircleCheckIcon, MessageCircleQuestionIcon } from "lucide-react";

import { getClientSettings, subscribeClientSettings } from "../../hooks/useSettings";
import { isWindowsPlatform } from "../../lib/utils";
import { serverEnvironment } from "../../state/server";
import {
  hasDesktopNotifications,
  hasNotificationSound,
  playNotificationSound,
  threadNotificationTag,
} from "../../threadNotifications";
import { toastManager } from "../ui/toast";
import { workflowEnvironmentIdsAtom } from "./useWorkflowEnvironmentIds";
import {
  observeWorkflowRuns,
  workflowNotificationKind,
  type WorkflowNotificationKind,
  type WorkflowRunObservation,
} from "./workflowNotifications.logic";

type ToastId = ReturnType<typeof toastManager.add>;

interface WatchedEnvironment {
  readonly unsubscribe: () => void;
}

const runKeyOf = (environmentId: EnvironmentId, runId: string) => `${environmentId}:${runId}`;

/**
 * Announces workflow runs in every connected environment with workflows on: when one comes to need
 * the user, and when one completes. Uses the thread notification settings. App-lifetime.
 */
export function startWorkflowNotifications(
  registry: AtomRegistry.AtomRegistry,
  router: AnyRouter,
): () => void {
  const watched = new Map<EnvironmentId, WatchedEnvironment>();
  const shown = new Map<string, Notification>();
  const openToasts = new Map<string, ToastId[]>();
  let notificationSequence = 0;

  const openRunKey = (): string | null => {
    const location = router.state.location;
    if (location.pathname !== "/workflows") return null;
    const search = location.search as { readonly env?: unknown; readonly run?: unknown };
    return typeof search.env === "string" && typeof search.run === "string"
      ? `${search.env}:${search.run}`
      : null;
  };
  const openRun = (environmentId: EnvironmentId, runId: string) =>
    void router.navigate({
      to: "/workflows",
      search: { env: environmentId, run: runId, solo: true },
    });
  const forgetToast = (key: string, toastId: ToastId) => {
    const remaining = (openToasts.get(key) ?? []).filter((id) => id !== toastId);
    if (remaining.length === 0) openToasts.delete(key);
    else openToasts.set(key, remaining);
  };
  const closeToasts = (shouldClose: (key: string) => boolean) => {
    for (const [key, toastIds] of openToasts) {
      if (!shouldClose(key)) continue;
      for (const toastId of toastIds) toastManager.close(toastId);
      openToasts.delete(key);
    }
  };
  const closeShown = () => {
    for (const notification of shown.values()) notification.close();
    shown.clear();
  };

  const present = async (
    environmentId: EnvironmentId,
    runId: string,
    run: WorkflowRunObservation,
    kind: WorkflowNotificationKind,
  ) => {
    const m = await getMessages();
    if (!watched.has(environmentId)) return;
    const { notificationMode: mode, inAppNotificationsEnabled } = getClientSettings();
    const key = runKeyOf(environmentId, runId);
    const finished = kind === "finished";
    const title = finished ? m(msg("Workflow finished")) : m(msg("Workflow needs you"));
    if (hasNotificationSound(mode)) {
      void playNotificationSound(finished ? "completion" : "input", () =>
        hasNotificationSound(getClientSettings().notificationMode),
      );
    }
    const looking = document.visibilityState === "visible" && document.hasFocus();
    if (looking) {
      if (!inAppNotificationsEnabled || openRunKey() === key) return;
      const toastId: ToastId = toastManager.add({
        onRemove: (): void => forgetToast(key, toastId),
        type: finished ? "success" : "warning",
        title,
        description: run.title,
        data: {
          hideCopyButton: true,
          leadingIcon: finished ? (
            <CircleCheckIcon aria-hidden className="size-4 text-success-foreground" />
          ) : (
            <MessageCircleQuestionIcon aria-hidden className="size-4 text-warning-foreground" />
          ),
        },
        actionProps: {
          children: m(msg("Open run")),
          onClick: () => {
            toastManager.close(toastId);
            openRun(environmentId, runId);
          },
        },
      });
      openToasts.set(key, [...(openToasts.get(key) ?? []), toastId]);
      return;
    }
    if (
      !hasDesktopNotifications(mode) ||
      typeof Notification === "undefined" ||
      Notification.permission !== "granted"
    )
      return;
    const windows = isWindowsPlatform(navigator.platform);
    // Hashed like a thread's tag, since Windows drops notifications with a long one.
    const tag = `workflow-${threadNotificationTag(environmentId, runId as ThreadId)}`;
    try {
      shown.get(key)?.close();
      const notification = new Notification(title, {
        body: run.title,
        // Windows closes a toast that reuses a tag as soon as it shows, so its click never fires.
        tag: windows ? `${tag}-${(notificationSequence += 1)}` : tag,
        silent: true,
        // Windows drops clicks after a toast moves into Notification Center.
        requireInteraction: finished && windows,
      });
      shown.set(key, notification);
      notification.addEventListener("click", () => {
        notification.close();
        shown.delete(key);
        window.focus();
        void window.desktopBridge?.revealWindow().catch(() => undefined);
        openRun(environmentId, runId);
      });
    } catch {
      // Some browsers expose Notification but reject desktop presentation.
    }
  };

  const watchEnvironment = (environmentId: EnvironmentId): WatchedEnvironment => {
    let previous: ReadonlyMap<string, WorkflowRunObservation> | null = null;
    let firstReadAtMs = 0;
    let seen: WorkflowRunsSnapshot | null = null;
    const unsubscribe = registry.subscribe(
      serverEnvironment.workflowsLive({ environmentId, input: {} }),
      (result) => {
        // While it reconnects the last list stays, so runs that changed meanwhile announce after.
        const snapshot = Option.getOrNull(AsyncResult.value(result));
        if (snapshot === null || snapshot === seen) return;
        seen = snapshot;
        const next = observeWorkflowRuns(snapshot);
        const prior = previous;
        previous = next;
        if (prior === null) {
          firstReadAtMs = Date.now();
          return;
        }
        for (const [runId, run] of next) {
          const kind = workflowNotificationKind(prior.get(runId), run, firstReadAtMs);
          if (kind !== null) void present(environmentId, runId, run, kind);
        }
      },
      { immediate: true },
    );
    return { unsubscribe };
  };

  const sync = () => {
    const { notificationMode, inAppNotificationsEnabled } = getClientSettings();
    const enabled = notificationMode !== "off" || inAppNotificationsEnabled;
    if (!enabled) closeToasts(() => true);
    const environmentIds = enabled ? registry.get(workflowEnvironmentIdsAtom) : [];
    const activeIds = new Set(environmentIds);
    for (const [environmentId, entry] of watched) {
      if (activeIds.has(environmentId)) continue;
      entry.unsubscribe();
      watched.delete(environmentId);
      closeToasts((key) => key.startsWith(`${environmentId}:`));
    }
    for (const environmentId of environmentIds) {
      if (!watched.has(environmentId)) watched.set(environmentId, watchEnvironment(environmentId));
    }
  };

  const unsubscribeSettings = subscribeClientSettings(sync);
  const unsubscribeEnvironments = registry.subscribe(workflowEnvironmentIdsAtom, sync);
  // Opening the run closes what announced it.
  const unsubscribeRoute = router.subscribe("onResolved", () => {
    const key = openRunKey();
    if (key !== null) closeToasts((candidate) => candidate === key);
  });
  window.addEventListener("focus", closeShown);
  sync();

  return () => {
    unsubscribeSettings();
    unsubscribeEnvironments();
    unsubscribeRoute();
    window.removeEventListener("focus", closeShown);
    for (const entry of watched.values()) entry.unsubscribe();
    watched.clear();
    closeToasts(() => true);
    closeShown();
  };
}
