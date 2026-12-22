import { Link } from "@tanstack/react-router";
import { usageTotalsStatus } from "@t3tools/client-runtime/state/usage-selection";
import { formatCount, formatTokens, formatUsageCost } from "@t3tools/shared/usageFormat";
import { useGT, useLocale } from "gt-react";
import { ChartNoAxesColumnIcon, CircleAlertIcon } from "lucide-react";

import { useTodayUsage } from "../../state/usage";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { PROVIDER_PRESENTATION, providersWithUsage } from "./usageProviders";

export function UsageStatusBar() {
  const gt = useGT();
  const locale = useLocale();
  const { merged, selectedEnvironments } = useTodayUsage();
  const { loading, needsAccess, incomplete, showTotals } = usageTotalsStatus(
    selectedEnvironments,
    merged,
  );
  const tokens = (used: string) => gt`${{ used }} tokens`;
  const cost = (usd: number, unpriced: number) => formatUsageCost(usd, unpriced, locale);
  const totalCost = cost(merged.costUsd, merged.costQuality.unpricedShare);
  const details = (count: number, amount: string) =>
    `${tokens(formatCount(count, locale))} · ${gt`API estimate`}: ${amount}`;
  const warning = gt`Usage may be incomplete`;

  return (
    <footer
      aria-label={gt`Usage`}
      aria-busy={loading}
      className="fixed inset-x-0 bottom-0 flex h-(--usage-bar-height) items-center overflow-x-auto overscroll-x-contain border-t border-border bg-sidebar pb-safe text-xs whitespace-nowrap text-muted-foreground tabular-nums [scrollbar-width:none]"
    >
      <SharedTooltipTrigger
        label={[
          gt`Open usage`,
          showTotals && details(merged.totalTokens, totalCost),
          incomplete && warning,
        ]
          .filter(Boolean)
          .join(" · ")}
        render={
          <Link
            to="/usage"
            className="sticky left-0 z-10 flex h-full shrink-0 items-center gap-1.5 bg-sidebar px-3 text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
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
      {providersWithUsage(merged.providers).map((provider) => {
        const totals = merged.providers.find((entry) => entry.provider === provider)!;
        const { label, driverKind } = PROVIDER_PRESENTATION[provider];
        const amount = cost(totals.costUsd, totals.unpricedShare);
        return (
          <SharedTooltipTrigger
            key={provider}
            label={`${label} · ${details(totals.totalTokens, amount)}`}
            render={
              <span className="flex shrink-0 items-center gap-1.5 border-l border-border px-3">
                <ProviderInstanceIcon
                  driverKind={driverKind}
                  displayName={label}
                  iconClassName="size-3.5"
                />
                <span className="font-medium text-foreground">{label}</span>
                <span>{formatTokens(totals.totalTokens, locale)}</span>
                <span>·</span>
                <span>{amount}</span>
              </span>
            }
          />
        );
      })}
    </footer>
  );
}
