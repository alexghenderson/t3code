import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import {
  nextUsageSample,
  type UsageSample,
  usageStatusLimits,
  usageTotalsStatus,
} from "@t3tools/client-runtime/state/usage-selection";
import {
  formatCount,
  formatPercent,
  formatTokens,
  formatUsageCost,
  formatUsd,
  projectedDailyCost,
} from "@t3tools/shared/usageFormat";
import { msg, useGT, useLocale, useMessages } from "gt-react";
import { ChartNoAxesColumnIcon, CircleAlertIcon } from "lucide-react";
import { useState } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { useClientSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { environmentPresentations } from "../../state/presentation";
import { useTodayUsage } from "../../state/usage";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { AgentActivity, ConnectionHealth } from "./UsageActivity";
import { cacheHitRate } from "./usageBreakdown";
import { PROVIDER_ORDER, PROVIDER_PRESENTATION } from "./usageProviders";

const paceLabels = {
  ahead: msg("Ahead of pace"),
  on: msg("On pace"),
  under: msg("Under pace"),
};
const paceArrows = { ahead: "↑", on: "→", under: "↓" };

export function UsageStatusBar() {
  const gt = useGT();
  const locale = useLocale();
  const m = useMessages();
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const { merged, selectedEnvironments } = useTodayUsage();
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const limits = usageStatusLimits(presentations, selectedEnvironments, now, m);
  const { loading, needsAccess, incomplete, showTotals, readAt } = usageTotalsStatus(
    selectedEnvironments,
    merged,
  );
  const [lastSample, setLastSample] = useState<UsageSample | null>(null);
  const sample =
    incomplete || readAt === null
      ? null
      : loading
        ? lastSample
        : nextUsageSample(lastSample, selectedEnvironments, merged.totalTokens, readAt);
  if (sample !== lastSample) setLastSample(sample);
  const fresh = sample !== null && now - sample.readAt < 5 * 60_000;
  const rate = fresh ? sample.tokensPerMinute : null;
  const projection =
    fresh && merged.costQuality.unpricedShare === 0
      ? projectedDailyCost(merged.costUsd, sample.readAt)
      : null;
  const hitRate = cacheHitRate(merged);
  const tokens = (used: string) => gt`${{ used }} tokens`;
  const cost = (usd: number, unpriced: number) => formatUsageCost(usd, unpriced, locale);
  const totalCost = cost(merged.costUsd, merged.costQuality.unpricedShare);
  const details = (count: number, amount: string) =>
    `${tokens(formatCount(count, locale))} · ${gt`API estimate`}: ${amount}`;
  const usedLabel = (label: string, used: number) => gt`${{ label }}: ${{ used }}% used`;
  const warning = gt`Usage may be incomplete`;

  return (
    <footer
      aria-label={gt`Usage`}
      aria-busy={loading}
      className="fixed inset-x-0 bottom-0 flex h-(--usage-bar-height) items-center overflow-x-auto overscroll-x-contain border-t border-border bg-sidebar pb-safe text-xs whitespace-nowrap text-muted-foreground tabular-nums [scrollbar-width:none]"
    >
      <SharedTooltipTrigger
        label={
          <span className="flex flex-col gap-1 tabular-nums">
            <span>{gt`Open usage`}</span>
            {showTotals ? <span>{details(merged.totalTokens, totalCost)}</span> : null}
            {rate !== null ? (
              <span>{gt`${{ rate: formatTokens(rate, locale) }} tokens/min`}</span>
            ) : null}
            {hitRate !== null ? (
              <span>
                {gt`Cache hit`}: {formatPercent(hitRate, undefined, locale)}
              </span>
            ) : null}
            {projection !== null ? (
              <span>
                {gt`Projected daily cost`}: {formatUsd(projection, locale)}
              </span>
            ) : null}
            {incomplete ? <span>{warning}</span> : null}
          </span>
        }
        render={
          <Link
            to="/usage"
            className="flex h-full shrink-0 items-center gap-1.5 px-3 text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
          >
            <ChartNoAxesColumnIcon aria-hidden className="size-3.5" />
            <span className="font-medium">{gt`Today`}</span>
            {showTotals ? (
              <>
                <span>{tokens(formatTokens(merged.totalTokens, locale))}</span>
                <span className="text-muted-foreground">·</span>
                <span className="font-medium">{totalCost}</span>
                {incomplete ? (
                  <CircleAlertIcon
                    aria-label={warning}
                    className="size-3.5 text-warning-foreground"
                  />
                ) : null}
              </>
            ) : loading ? (
              gt`Loading…`
            ) : needsAccess ? (
              gt`Usage access`
            ) : (
              gt`Unavailable`
            )}
          </Link>
        }
      />
      <AgentActivity />
      <div className="flex h-full shrink-0 items-center md:min-w-0 md:flex-1 md:overflow-x-auto md:overscroll-x-contain [scrollbar-width:none]">
        {PROVIDER_ORDER.map((provider) => {
          const { label, driverKind } = PROVIDER_PRESENTATION[provider];
          const totals = merged.providers.find((entry) => entry.provider === provider);
          const windows = limits.get(driverKind);
          const primary = windows?.[0];
          const usage =
            totals && (totals.totalTokens > 0 || totals.costUsd > 0)
              ? { count: totals.totalTokens, amount: cost(totals.costUsd, totals.unpricedShare) }
              : null;
          if (!usage && !primary) return null;
          return (
            <SharedTooltipTrigger
              key={provider}
              label={
                <span className="flex flex-col gap-1">
                  <span>{usage ? `${label} · ${details(usage.count, usage.amount)}` : label}</span>
                  {windows?.map((window) => {
                    const pace = window.pace ? m(paceLabels[window.pace]) : null;
                    const ratio = window.paceRatio?.toLocaleString(locale, {
                      maximumFractionDigits: 1,
                    });
                    return (
                      <span key={window.key} className="flex flex-col">
                        <span>
                          {usedLabel(window.label, window.used)} {window.countdown}{" "}
                          {window.refill !== null ? `+${window.refill}%` : null}
                        </span>
                        {pace ? (
                          <span>
                            {pace}
                            {ratio ? ` · ${ratio}×` : null}
                          </span>
                        ) : null}
                      </span>
                    );
                  })}
                </span>
              }
              render={
                <span
                  tabIndex={0}
                  className="flex shrink-0 items-center gap-1 border-l border-border px-2 focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <ProviderInstanceIcon
                    driverKind={driverKind}
                    displayName={label}
                    iconClassName="size-3.5"
                  />
                  <span className="font-medium text-foreground">{label}</span>
                  {usage ? (
                    <>
                      <span>{formatTokens(usage.count, locale)}</span>
                      <span>·</span>
                      <span>{usage.amount}</span>
                      {primary ? <span>·</span> : null}
                    </>
                  ) : null}
                  {primary ? (
                    <span
                      className={cn(
                        "text-2xs",
                        primary.used > 90
                          ? "text-destructive-foreground"
                          : primary.used >= 70
                            ? "text-warning-foreground"
                            : "text-success-foreground",
                      )}
                    >
                      {showUsed
                        ? usedLabel(primary.label, primary.used)
                        : gt`${{ label: primary.label }}: ${{ remaining: primary.remaining }}% left`}
                      {primary.pace ? (
                        <span aria-label={m(paceLabels[primary.pace])}>
                          {" "}
                          {paceArrows[primary.pace]}
                        </span>
                      ) : null}
                    </span>
                  ) : null}
                  {primary?.countdown ? (
                    <span className="text-2xs">{primary.countdown}</span>
                  ) : null}
                </span>
              }
            />
          );
        })}
      </div>
      <ConnectionHealth now={now} readAt={readAt} loading={loading} />
    </footer>
  );
}
