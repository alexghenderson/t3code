import { T, useGT, useMessages } from "gt-react";
import { CheckIcon, CopyIcon } from "lucide-react";
import { useRef } from "react";

import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { showAnchoredCopyErrorToast } from "../ui/anchoredCopyToast";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

/** A run header's copy button: the run's id, to name it to an agent or a command, or its workflow's name. */
export function WorkflowRunCopyMenu({
  runId,
  workflow,
}: {
  readonly runId: string;
  /** Null while the run itself has not loaded. */
  readonly workflow: string | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const trigger = useRef<HTMLButtonElement>(null);
  const { copyToClipboard, isCopied } = useCopyToClipboard<void>({
    timeout: 1200,
    onError: (error) => showAnchoredCopyErrorToast(trigger, error, m),
  });
  const label = isCopied ? gt`Copied` : gt({ context: "submenu of things to copy" })`Copy`;
  return (
    <Menu>
      <SharedTooltipTrigger
        render={
          <MenuTrigger
            render={
              <Button
                ref={trigger}
                type="button"
                size="icon-xs"
                variant="ghost-muted"
                aria-label={label}
              />
            }
          />
        }
        label={label}
      >
        {isCopied ? <CheckIcon className="size-3" /> : <CopyIcon className="size-3" />}
      </SharedTooltipTrigger>
      <MenuPopup align="end">
        <MenuItem onClick={() => copyToClipboard(runId)}>
          <T>Copy run ID</T>
        </MenuItem>
        {workflow === null ? null : (
          <MenuItem onClick={() => copyToClipboard(workflow)}>
            <T>Copy workflow name</T>
          </MenuItem>
        )}
      </MenuPopup>
    </Menu>
  );
}
