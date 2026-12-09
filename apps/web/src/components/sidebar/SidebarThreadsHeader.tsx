import { useGT } from "gt-react";
import { ChevronDownIcon, MessagesSquareIcon } from "lucide-react";

import { cn } from "../../lib/utils";

/** The heading over every thread, matching the Workflows one above it. */
export function SidebarThreadsHeader(props: {
  expanded: boolean;
  onToggle: () => void;
  /** Threads that need the user, counted while collapsed. */
  waiting: number;
}) {
  const gt = useGT();
  return (
    <button
      type="button"
      data-testid="sidebar-threads-header"
      aria-expanded={props.expanded}
      onClick={props.onToggle}
      className="flex h-8 w-full shrink-0 cursor-pointer items-center gap-2.5 rounded-(--control-radius) px-(--sidebar-row-content-inset) text-left outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <MessagesSquareIcon aria-hidden className="size-4 shrink-0 text-sidebar-muted-foreground" />
      <span className="min-w-0 flex-1 truncate text-sm font-medium text-sidebar-foreground/90">
        {gt`Threads`}
      </span>
      {!props.expanded && props.waiting > 0 ? (
        <span className="flex shrink-0 items-center gap-1.5 text-xs tabular-nums text-sidebar-muted-foreground">
          <span aria-hidden className="size-1.5 rounded-full bg-warning" />
          <span aria-hidden>{props.waiting}</span>
          <span className="sr-only">
            {gt({
              context: "sidebar thread count, read after its name",
            })`, ${{ count: props.waiting }} need you`}
          </span>
        </span>
      ) : null}
      <ChevronDownIcon
        aria-hidden
        className={cn(
          "size-3 shrink-0 text-sidebar-muted-foreground transition-transform",
          !props.expanded && "-rotate-90",
        )}
      />
    </button>
  );
}
