import type { ContextMenuSource, EnvironmentId } from "@t3tools/contracts";
import { workflowRunContextRecord } from "@t3tools/shared/composerContextReferences";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { msg, useMessages } from "gt-react";

import { type ComposerThreadTarget, useComposerDraftStore } from "../../composerDraftStore";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { startDeferredChangeRequestLinkOpen } from "../../lib/openPullRequestLink";
import { readLocalApi } from "../../localApi";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { serverEnvironment } from "../../state/server";
import { environmentThreadDetails } from "../../state/threads";
import { useAtomQueryRunner } from "../../state/use-atom-query-runner";
import { resolveThreadRouteTarget } from "../../threadRoutes";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { workflowDefinitionFileFor } from "../workflows/WorkflowDefinitionEditor.logic";
import { useWorkflowRunCommands } from "../workflows/useWorkflowRunCommands";
import { buildWorkflowRunMenuItems, type SidebarWorkflowRun } from "./sidebarWorkflows.logic";

/**
 * The composer on screen when it is on `environmentId`: a thread's, or a draft's not sent yet.
 * A run on another machine is one its agent cannot read, as a drop on the composer says.
 */
function composerOn(
  routeParams: Record<string, string | undefined>,
  environmentId: EnvironmentId,
): ComposerThreadTarget | null {
  const target = resolveThreadRouteTarget(routeParams);
  if (target === null) return null;
  if (target.kind === "server") {
    return target.threadRef.environmentId === environmentId ? target.threadRef : null;
  }
  const session = useComposerDraftStore.getState().getDraftSession(target.draftId);
  if (!session || session.promotedTo) return null;
  return session.environmentId === environmentId ? target.draftId : null;
}

/** Whether the composer's thread waits on an answer to its agent's question, which takes no run. */
function asksQuestion(composer: ComposerThreadTarget): boolean {
  if (typeof composer === "string") return false;
  const requests = appAtomRegistry.get(environmentThreadDetails.pendingRequestsAtom(composer));
  return (requests?.userInputs.length ?? 0) > 0;
}

/** A sidebar run's right-click menu, read as it opens. */
export function useSidebarWorkflowRunMenu(): (
  entry: SidebarWorkflowRun,
  position: { readonly x: number; readonly y: number },
  source: ContextMenuSource,
) => void {
  const m = useMessages();
  const router = useRouter();
  const navigate = useNavigate();
  const readDefinitions = useAtomQueryRunner(serverEnvironment.workflowDefinition, {
    reportFailure: false,
  });
  const commands = useWorkflowRunCommands();
  const { copyToClipboard } = useCopyToClipboard<void>({
    onError: (error) =>
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: m(msg("Failed to copy")),
          description: error.message,
        }),
      ),
  });

  const openDefinition = async (environmentId: EnvironmentId, entry: SidebarWorkflowRun) => {
    const { run } = entry.node;
    // A slow lookup does not take the person back once they have moved on or opened another link.
    const stillWanted = startDeferredChangeRequestLinkOpen();
    const files = await readDefinitions({ environmentId, input: {} });
    if (!stillWanted()) return;
    const file =
      files._tag === "Success"
        ? workflowDefinitionFileFor(files.value.files, run.workflow, run.version)
        : undefined;
    // Without the file, the list of them, where the person can pick it.
    void navigate({
      to: "/workflows",
      search: {
        env: environmentId,
        run: run.runId,
        definitions: true,
        ...(file === undefined ? {} : { file: file.name }),
      },
    });
  };

  return (entry, position, source) => {
    const api = readLocalApi();
    if (!api) return;
    const { environmentId } = entry;
    const { run } = entry.node;
    const composer = composerOn(router.state.matches.at(-1)?.params ?? {}, environmentId);
    const items = buildWorkflowRunMenuItems(
      {
        run,
        canAddToChat: composer !== null,
        canResume: appAtomRegistry.get(
          serverEnvironment.resumeWorkflowRun.permissionAtom(environmentId),
        ),
        canCancel: appAtomRegistry.get(
          serverEnvironment.cancelWorkflowRun.permissionAtom(environmentId),
        ),
      },
      m,
    );
    void api.contextMenu
      .show(items, position, source)
      .then(async (picked) => {
        switch (picked) {
          case "add-to-chat":
            if (composer === null) return;
            // As a drop on the composer says: the answer to a question takes no run.
            if (asksQuestion(composer)) {
              toastManager.add(
                stackedThreadToast({
                  type: "error",
                  title: m(msg("Workflow runs can't go in an answer")),
                }),
              );
              return;
            }
            useComposerDraftStore
              .getState()
              .addWorkflowRunContexts(composer, [workflowRunContextRecord(environmentId, run)], {
                insertAtCaret: false,
              });
            return;
          case "open-definition":
            return openDefinition(environmentId, entry);
          case "copy-run-id":
            return copyToClipboard(run.runId);
          case "copy-workflow-name":
            return copyToClipboard(run.workflow);
          case "resume":
            return commands.resume(environmentId, run);
          case "stop":
            return commands.cancel(environmentId, run);
          default:
            return;
        }
      })
      .catch((error: unknown) => console.error(error));
  };
}
