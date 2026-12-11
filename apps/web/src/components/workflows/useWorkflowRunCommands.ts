import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, WorkflowRun } from "@t3tools/contracts";
import { useGT } from "gt-react";

import { requestConfirmDialog } from "../../confirmDialog";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { stackedThreadToast, toastManager } from "../ui/toast";

export function reportWorkflowFailure(title: string, result: AtomCommandResult<unknown, unknown>) {
  if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
  toastManager.add(
    stackedThreadToast({
      type: "error",
      title,
      description: String(squashAtomCommandFailure(result)),
    }),
  );
}

/** Resuming and stopping a run, the same from the run itself and from the sidebar. */
export function useWorkflowRunCommands(): {
  readonly resume: (environmentId: EnvironmentId, run: Pick<WorkflowRun, "runId">) => Promise<void>;
  /** Asks first, since a stopped run cannot be resumed. */
  readonly cancel: (
    environmentId: EnvironmentId,
    run: Pick<WorkflowRun, "runId" | "title">,
  ) => Promise<void>;
} {
  const gt = useGT();
  const resume = useAtomCommand(serverEnvironment.resumeWorkflowRun, { label: "workflow resume" });
  const cancel = useAtomCommand(serverEnvironment.cancelWorkflowRun, { label: "workflow cancel" });
  return {
    resume: async (environmentId, run) => {
      const result = await resume({ environmentId, input: { runId: run.runId } });
      reportWorkflowFailure(gt`Could not resume the run`, result);
    },
    cancel: async (environmentId, run) => {
      const confirmed = await (requestConfirmDialog(
        gt`Cancel ${{ title: run.title }}? Its agents stop and the run cannot be resumed.`,
        { variant: "destructive" },
      ) ?? Promise.resolve(false));
      if (!confirmed) return;
      const result = await cancel({ environmentId, input: { runId: run.runId } });
      reportWorkflowFailure(gt`Could not cancel the run`, result);
    },
  };
}
