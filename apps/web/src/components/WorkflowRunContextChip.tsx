import type { WorkflowRunContextRecord } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { WorkflowIcon } from "lucide-react";

import { ContextChip, ContextChipLabel } from "./ContextChip";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";

/** Inline chip for an attached workflow run, in the composer and in sent messages. Opens the run. */
export function WorkflowRunContextChip(props: {
  record: Pick<
    WorkflowRunContextRecord,
    "environmentId" | "runId" | "workflow" | "workflowVersion" | "title"
  >;
  copyMarkdown?: string;
  unreadable?: boolean;
}) {
  const gt = useGT();
  const { environmentId, runId, workflow, workflowVersion: version, title } = props.record;
  return (
    <SharedTooltipTrigger
      render={
        <ContextChip
          kind="workflow-run"
          {...(props.unreadable ? { state: "invalid" as const } : {})}
          render={
            <Link
              to="/workflows"
              search={{ env: environmentId, run: runId, solo: true }}
              draggable={false}
            />
          }
          aria-label={gt`Workflow run, ${{ title }}`}
          data-markdown-copy={props.copyMarkdown}
          className="no-underline"
        >
          <WorkflowIcon />
          <ContextChipLabel>{title}</ContextChipLabel>
        </ContextChip>
      }
      label={
        props.unreadable
          ? gt`This run is on another machine, so this thread's agent can't read it.`
          : gt`Workflow ${{ workflow }}, version ${{ version }}`
      }
    />
  );
}
