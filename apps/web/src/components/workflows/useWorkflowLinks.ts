import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthFilesystemReadScope,
  AuthPreviewOperateScope,
  EnvironmentId,
  ThreadId,
} from "@t3tools/contracts";
import { msg, useGT, useMessages } from "gt-react";
import { createContext, use, type KeyboardEvent, type MouseEvent } from "react";

import { recordVisitForThread } from "../../browserHistoryStore";
import { hasBrowserLinkRule } from "@t3tools/shared/preview";
import { resolveLinkTarget, useBrowserLinkPreferences } from "../../browser/browserLinkTarget";
import { isBrowserSettingsReadError, openUrlInPreview } from "../../browser/openFileInPreview";
import { usePreviewAvailable } from "../../browser/previewRuntime";
import { loopbackWebPort, useOpenInSystemBrowser } from "../../browser/useOpenInSystemBrowser";
import { contextMenuSourceOf, openContextMenuFromKeyboard } from "../../contextMenuSource";
import { isElectron } from "../../env";
import { writeTextToClipboard } from "../../hooks/useCopyToClipboard";
import { readLocalApi } from "../../localApi";
import { useQuietThreadShell } from "../../state/entities";
import { previewEnvironment } from "../../state/preview";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import type { MarkdownExtensions } from "../../markdown/wordsHast";
import type { ChatMarkdownLinkHost } from "../ChatMarkdown";
import { OffscreenThreadPanelContext } from "../chat/backgroundThread";
import {
  resolveExternalWebLinkHost,
  showExternalLinkContextMenu,
} from "../chat/externalLinkContextMenu";
import { reportMarkdownActionFailure } from "../chat/markdownActionFailure";
import { stackedThreadToast, toastManager } from "../ui/toast";
import type { WorkflowThreadTarget } from "./WorkflowRunFeed";
import { useWorkflowThreadOpen } from "./useWorkflowThreadOpen";

/** Where a run's links open: its items beside it, and web pages in the agent thread's browser. */
export interface WorkflowLinksHost {
  /** The thread a link opens beside when it names none: the latest agent's, or the asker's. */
  readonly runThread: WorkflowThreadTarget | null;
  /** Shows the item a link names beside the run; false when it names none the pane can show. */
  readonly openInPlace: (href: string, opener: HTMLElement | null) => boolean;
}

export const WorkflowLinksContext = createContext<WorkflowLinksHost | null>(null);

/** A run's Markdown: links to images, such as an agent's screenshots, show the image. */
const WORKFLOW_MARKDOWN: MarkdownExtensions = { imageLinks: true };

/**
 * How links in a run open. A plain click shows an item the pane can show beside the run, else
 * follows the "Open links in" setting; web pages open in the integrated browser of `thread`, or
 * the run's latest agent thread, which then shows beside the run.
 */
export function useWorkflowLinks(
  environmentId: EnvironmentId,
  thread?: WorkflowThreadTarget | null,
): {
  readonly markdown: ChatMarkdownLinkHost;
  /** The run's Markdown extensions: one shared value, or none where its images can't load. */
  readonly extensions: MarkdownExtensions | undefined;
  readonly anchor: (
    href: string,
    options?: { readonly inPlace?: boolean },
  ) => {
    readonly onClick: (event: MouseEvent<HTMLElement>) => void;
    readonly onAuxClick: (event: MouseEvent<HTMLElement>) => void;
    readonly onContextMenu: (event: MouseEvent<HTMLElement>) => void;
    readonly onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
  };
} {
  const gt = useGT();
  const m = useMessages();
  const host = use(WorkflowLinksContext);
  const offscreen = use(OffscreenThreadPanelContext);
  const target = thread ?? host?.runThread ?? null;
  const threadEnvironmentId =
    target?.environmentId == null ? environmentId : EnvironmentId.make(target.environmentId);
  const threadRef =
    target === null ? null : scopeThreadRef(threadEnvironmentId, ThreadId.make(target.threadId));
  // Only a thread this client opens on its own connection has a page to show the browser on.
  const direct = useWorkflowThreadOpen(environmentId, threadEnvironmentId).open === "direct";
  const canPreview = useEnvironmentScope(threadEnvironmentId, AuthPreviewOperateScope);
  const canReadFiles = useEnvironmentScope(threadEnvironmentId, AuthFilesystemReadScope);
  const previewAvailable = usePreviewAvailable(threadEnvironmentId);
  const shell = useQuietThreadShell(direct ? threadRef : null);
  const browserThreadRef =
    threadRef !== null && direct && canPreview && previewAvailable && shell !== null
      ? threadRef
      : null;
  const preference = useBrowserLinkPreferences();
  const openPreview = useAtomCommand(previewEnvironment.open, { reportFailure: false });
  const openInSystemBrowser = useOpenInSystemBrowser(direct ? threadEnvironmentId : environmentId);

  const openExternal = (href: string) =>
    openInSystemBrowser(href).catch((cause: unknown) => {
      reportMarkdownActionFailure({ operation: "open-link-external", target: href }, cause);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Unable to open in browser`,
          description: thrownErrorMessage(cause, m) ?? gt`An error occurred.`,
        }),
      );
    });
  const openInBrowser = async (href: string) => {
    if (browserThreadRef === null) return;
    const result = await openUrlInPreview({ threadRef: browserThreadRef, url: href, openPreview });
    if (result._tag === "Success") {
      recordVisitForThread(browserThreadRef, href);
      offscreen?.showBrowser(browserThreadRef);
      return;
    }
    if (isAtomCommandInterrupted(result)) return;
    reportMarkdownActionFailure({ operation: "open-link-in-preview", target: href }, result.cause);
    const error = squashAtomCommandFailure(result);
    if (isBrowserSettingsReadError(error)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Unable to open link in browser`,
          description: error.message,
        }),
      );
      return;
    }
    await openExternal(href);
  };

  const anchor = (href: string, options?: { readonly inPlace?: boolean }) => ({
    onClick: (event: MouseEvent<HTMLElement>) => {
      if (event.defaultPrevented) return;
      const plain =
        event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
      if (
        plain &&
        options?.inPlace !== false &&
        !hasBrowserLinkRule(href, preference) &&
        host?.openInPlace(href, event.currentTarget) === true
      ) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (
        resolveLinkTarget({
          url: href,
          event,
          preference,
          canOpenInApp: browserThreadRef !== null,
        }) === "app"
      ) {
        event.preventDefault();
        event.stopPropagation();
        void openInBrowser(href);
        return;
      }
      // As in chat: desktop Alt-clicks and localhost links, whose loopback may be another
      // machine's, open through the system browser's own route.
      if ((isElectron && event.altKey) || loopbackWebPort(href) !== null) {
        event.preventDefault();
        event.stopPropagation();
        void openExternal(href);
      }
    },
    onAuxClick: (event: MouseEvent<HTMLElement>) => {
      // A middle-click raises no click event.
      if (event.button !== 1 || loopbackWebPort(href) === null) return;
      event.preventDefault();
      void openExternal(href);
    },
    onContextMenu: (event: MouseEvent<HTMLElement>) => {
      if (resolveExternalWebLinkHost(href) === null) return;
      event.preventDefault();
      event.stopPropagation();
      const api = readLocalApi();
      if (!api) return;
      const source = contextMenuSourceOf(event);
      void showExternalLinkContextMenu({
        href,
        canOpenInPreview: browserThreadRef !== null,
        position: { x: event.clientX, y: event.clientY },
        showContextMenu: (items, position) => api.contextMenu.show(items, position, source),
        openInPreview: openInBrowser,
        openExternal,
        copyLink: (link) =>
          writeTextToClipboard(link, {
            target: "link",
            unavailableMessage: msg("Clipboard API is unavailable while copying link."),
            failureMessage: msg("Failed to copy link to the clipboard."),
          }),
        reportFailure: (operation, cause) =>
          reportMarkdownActionFailure({ operation, target: href }, cause),
      });
    },
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => openContextMenuFromKeyboard(event),
  });

  const mediaThreadRef = direct && canReadFiles ? threadRef : null;
  return {
    markdown: { openInPlace: host?.openInPlace, browserThreadRef, mediaThreadRef },
    // Only where the agent's files can load: else a link to one stays a link, not a broken image.
    extensions: mediaThreadRef ? WORKFLOW_MARKDOWN : undefined,
    anchor,
  };
}
