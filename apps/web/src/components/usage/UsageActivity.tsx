import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import { connectionStatusTitle } from "@t3tools/client-runtime/connection";
import {
  formatCompactRelativeElapsed,
  formatRelativeTimeSentence,
  updatedAgo,
} from "@t3tools/client-runtime/relative-time";
import { activeThreadSummary } from "@t3tools/client-runtime/state/thread-status";
import { msg, useGT, useMessages } from "gt-react";
import { BotIcon, ClockIcon, HourglassIcon, RefreshCwIcon } from "lucide-react";

import { cn } from "../../lib/utils";
import { useConnectedEnvironmentIds } from "../../state/environments";
import { environmentPresentations } from "../../state/presentation";
import { environmentThreadShells } from "../../state/threads";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

export function AgentActivity() {
  const gt = useGT();
  const m = useMessages();
  const threads = useAtomValue(environmentThreadShells.navigationThreadShellsAtom);
  const connected = useConnectedEnvironmentIds();
  const { running, waiting, subagents } = activeThreadSummary(threads, new Set(connected));
  const runningLabel = gt`${{ count: running.length }} running`;
  const waitingLabel = gt`${{ count: waiting.length }} waiting`;
  const subagentLabel = m(msg("Running subagents"));
  return (
    <SharedTooltipTrigger
      label={
        <span className="flex flex-col gap-1">
          <span>
            {gt`Threads`} · {runningLabel} · {waitingLabel}
          </span>
          {subagents > 0 ? (
            <span>
              {subagentLabel}: {subagents}
            </span>
          ) : null}
          {[...waiting, ...running].slice(0, 6).map((thread) => (
            <span
              key={`${thread.environmentId}:${thread.id}`}
              className="flex items-center gap-1.5"
            >
              {waiting.includes(thread) ? (
                <HourglassIcon className="size-3 shrink-0" />
              ) : (
                <BotIcon className="size-3 shrink-0" />
              )}
              <span className="truncate">{thread.title}</span>
            </span>
          ))}
        </span>
      }
      render={
        <span
          tabIndex={0}
          className="flex shrink-0 items-center gap-2 border-l border-border px-2.5 focus-visible:outline-2 focus-visible:outline-ring"
        >
          <span className="flex items-center gap-1">
            <BotIcon aria-hidden className="size-3.5" />
            <span className="hidden xl:inline">{runningLabel}</span>
            <span className="xl:hidden" aria-label={runningLabel}>
              {running.length}
            </span>
            {subagents > 0 ? (
              <span aria-label={`${subagentLabel}: ${subagents}`}>+{subagents}</span>
            ) : null}
          </span>
          <span
            className={cn(
              "flex items-center gap-1",
              waiting.length > 0 && "text-warning-foreground",
            )}
          >
            <HourglassIcon aria-hidden className="size-3" />
            <span className="hidden xl:inline">{waitingLabel}</span>
            <span className="xl:hidden" aria-label={waitingLabel}>
              {waiting.length}
            </span>
          </span>
        </span>
      }
    />
  );
}

export function ConnectionHealth({
  now,
  readAt,
  loading,
}: {
  readonly now: number;
  readonly readAt: number | null;
  readonly loading: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const environments = [...presentations];
  const connected = environments.filter(([, env]) => env.connection.phase === "connected").length;
  const total = environments.length;
  const summary = gt`${{ connected }} of ${{ total }} connected`;
  return (
    <SharedTooltipTrigger
      align="end"
      label={
        <span className="flex flex-col gap-1">
          <span>{summary}</span>
          {environments.map(([id, { entry, connection }]) => (
            <span key={id}>
              {entry.target.label} · {connectionStatusTitle(connection, m)}
            </span>
          ))}
          {readAt !== null ? (
            <span>
              {gt`Usage`} ·{" "}
              {formatRelativeTimeSentence(new Date(readAt).toISOString(), updatedAgo, m, now)}
            </span>
          ) : null}
          {loading ? <span>{gt`Updating…`}</span> : null}
        </span>
      }
      render={
        <Link
          to="/settings/connections"
          className="ms-auto flex h-full shrink-0 items-center gap-2 border-l border-border px-2.5 hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
        >
          <span className="flex items-center gap-1.5" aria-label={summary}>
            <span
              aria-hidden
              className={cn(
                "size-1.5 rounded-full",
                total === 0
                  ? "bg-muted-foreground"
                  : connected === total
                    ? "bg-success-foreground"
                    : connected
                      ? "bg-warning-foreground"
                      : "bg-destructive-foreground",
              )}
            />
            {connected}/{total}
          </span>
          {loading ? (
            <RefreshCwIcon className="size-3" aria-label={gt`Updating…`} />
          ) : readAt !== null ? (
            <span className="flex items-center gap-1">
              <ClockIcon className="size-3" aria-hidden />
              {formatCompactRelativeElapsed(Math.max(0, now - readAt), m)}
            </span>
          ) : null}
        </Link>
      }
    />
  );
}
