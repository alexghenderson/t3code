import {
  USAGE_CONTRACT_VERSION,
  type EnvironmentId,
  type UsageAccessRequest,
  type UsageBucket,
  type UsageProviderKind,
  type UsageSummary,
} from "@t3tools/contracts";
import {
  collectLimitAccounts,
  collectLimitPools,
  displayLimitWindows,
  type LimitPresentations,
  nextPoolReset,
  usageLimitDisplayPercent,
} from "@t3tools/shared/usageLimits";
import { cursorUsageWindowDetails, formatResetsIn } from "@t3tools/shared/usageLimitsCopy";
import { mergeUsage, type EnvironmentUsage, type MergedUsage } from "@t3tools/shared/usageMerge";
import type { M } from "gt-i18n";
import { toServerClock } from "../clock.ts";
import { withoutUsageProviders } from "./usage.ts";
import { usageLoadingState } from "./usageProgress.ts";

/** One environment's answer for a usage window, as a usage page lists it. */
export interface EnvironmentUsageStatus {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly pinned: boolean;
  readonly isPending: boolean;
  readonly canReadDiagnostics: boolean;
  /** Agents still waiting for a usage access answer that this session may save. */
  readonly accessRequests: readonly UsageAccessRequest[];
  readonly isConnected: boolean;
  readonly error: string | null;
  readonly summary: UsageSummary | null;
}

/** Adds up the environments that answered; `keepBucket` narrows each answer first. */
export function mergeAnsweredUsage(
  environments: readonly EnvironmentUsageStatus[],
  keepBucket?: (bucket: UsageBucket) => boolean,
): MergedUsage {
  const answered: EnvironmentUsage[] = environments.flatMap(({ environmentId, label, summary }) =>
    summary === null
      ? []
      : [
          {
            environmentId,
            label,
            summary:
              keepBucket === undefined
                ? summary
                : { ...summary, buckets: summary.buckets.filter(keepBucket) },
          },
        ],
  );
  return mergeUsage(answered, USAGE_CONTRACT_VERSION);
}

const NO_HIDDEN_PROVIDERS: ReadonlySet<UsageProviderKind> = new Set();

export function usageStatusLimits(
  presentations: LimitPresentations,
  environments: readonly EnvironmentUsageStatus[],
  now: number,
  resolve: M,
) {
  const readable = new Set(
    environments
      .filter((env) => env.isConnected && env.canReadDiagnostics)
      .map((env) => env.environmentId),
  );
  const selected = new Map([...presentations].filter(([id]) => readable.has(id)));
  const pools = collectLimitPools(collectLimitAccounts(selected), now);
  return new Map(
    pools.map((pool) => {
      const windows = displayLimitWindows(pool).map((window) => {
        const details =
          pool.driver === "cursor" ? cursorUsageWindowDetails(window.id, pool, resolve) : undefined;
        const reset = nextPoolReset(window, now);
        return {
          key: `${window.kind}:${window.id}`,
          label: details?.label ?? window.label,
          used: usageLimitDisplayPercent(window.remainingPercent, true),
          remaining: window.remainingPercent,
          countdown: reset ? formatResetsIn(reset.member.window, now, resolve, "refill") : null,
          refill: reset && window.members.length > 1 ? reset.restoresPercent : null,
          pace: reset ? window.pace : null,
          paceRatio: reset ? window.paceRatio : null,
        };
      });
      return [pool.driver, windows.sort((left, right) => right.used - left.used)] as const;
    }),
  );
}

export interface UsageSample {
  readonly scope: string;
  readonly readAt: number;
  readonly tokens: number;
  readonly tokensPerMinute: number | null;
}

/** Only compare settled reads of the same day, machines and filters. */
export function nextUsageSample(
  previous: UsageSample | null,
  environments: readonly EnvironmentUsageStatus[],
  tokens: number,
  readAt: number,
): UsageSample {
  const scope = JSON.stringify(
    environments.map(({ environmentId, summary }) => [
      environmentId,
      summary?.sinceDay,
      summary?.timeZone,
      summary?.modelFilter,
    ]),
  );
  const baseline = previous?.scope === scope ? previous : null;
  if (baseline?.readAt === readAt && baseline.tokens === tokens) return baseline;
  const elapsed = baseline ? readAt - baseline.readAt : 0;
  const tokensPerMinute =
    baseline && elapsed >= 10_000 && elapsed <= 5 * 60_000 && tokens >= baseline.tokens
      ? ((tokens - baseline.tokens) * 60_000) / elapsed
      : null;
  return { scope, readAt, tokens, tokensPerMinute };
}

/** A missing or failed read is not evidence of zero usage. */
export function usageTotalsStatus(
  environments: readonly EnvironmentUsageStatus[],
  merged: MergedUsage,
) {
  const loading = usageLoadingState(environments).partial;
  const needsAccess = environments.some((env) => env.accessRequests.length > 0);
  const incomplete =
    needsAccess ||
    merged.contractMismatches.length > 0 ||
    environments.some(
      (env) =>
        env.error !== null ||
        env.summary === null ||
        env.summary.sources.some(
          (source) => source.status === "failed" || source.status === "partial",
        ),
    );
  const showTotals = merged.records > 0 || (environments.length > 0 && !loading && !incomplete);
  const readAt = Math.min(
    ...environments.flatMap(({ environmentId, summary }) =>
      summary ? [Date.parse(summary.readAt) - toServerClock(environmentId, 0)] : [],
    ),
  );
  return {
    loading,
    needsAccess,
    incomplete,
    showTotals,
    readAt: Number.isFinite(readAt) ? readAt : null,
  };
}

/** The selected environments (all for `null`) and their merged usage without hidden providers. */
export function selectEnvironmentUsage(
  environments: readonly EnvironmentUsageStatus[],
  selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null,
  hiddenProviders: ReadonlySet<UsageProviderKind> = NO_HIDDEN_PROVIDERS,
) {
  const selectedEnvironments =
    selectedEnvironmentIds === null
      ? environments
      : environments.filter((environment) => selectedEnvironmentIds.has(environment.environmentId));
  return {
    environments,
    selectedEnvironmentIds,
    hiddenProviders,
    selectedEnvironments,
    merged: mergeAnsweredUsage(withoutUsageProviders(selectedEnvironments, hiddenProviders)),
  };
}
