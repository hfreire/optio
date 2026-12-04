"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { GitPullRequest } from "lucide-react";
import { api, type PrReviewRunSummary } from "@/lib/api-client";
import { usePageTitle } from "@/hooks/use-page-title";
import { PageHeader } from "@/components/page-header";
import { PullRequestTabs } from "@/components/pr-inbox/tabs";
import { StateBadge } from "@/components/state-badge";
import { Button } from "@/components/ui/button";
import { Panel, PanelEmpty } from "@/components/ui/panel";
import { cn, formatDuration, formatRelativeTime } from "@/lib/utils";

const PAGE_SIZE = 50;
const MAX_RUNS = 500;
const POLL_MS = 15_000;

const KINDS: Record<string, string> = {
  initial: "First review",
  rereview: "Re-review",
  "threads-only": "Thread follow-up",
};

const VERDICTS: Record<string, { label: string; tone: string }> = {
  approve: { label: "Approved", tone: "text-success" },
  request_changes: { label: "Changes requested", tone: "text-warning" },
  comment: { label: "Commented", tone: "text-text-muted" },
};

export default function ReviewHistoryPage() {
  usePageTitle("Review history");
  const [runs, setRuns] = useState<PrReviewRunSummary[] | null>(null);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const res = await api.listRecentReviewRuns({ limit });
        if (!active) return;
        setRuns(res.runs);
        setError(null);
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : String(err));
      }
    };
    void load();
    const poll = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, POLL_MS);
    return () => {
      active = false;
      clearInterval(poll);
    };
  }, [limit]);

  return (
    <div className="page-column py-6">
      <PageHeader
        icon={GitPullRequest}
        title="Pull requests"
        description="Reviews Optio is running now, and the ones it has finished."
      />
      <PullRequestTabs active="history" />
      {error && (
        <p role="alert" className="mb-3 text-sm text-error">
          Couldn&apos;t load review history: {error}
        </p>
      )}
      {(runs || !error) && (
        <Panel title="Reviews">
          {!runs ? (
            <PanelEmpty>Loading reviews…</PanelEmpty>
          ) : runs.length === 0 ? (
            <PanelEmpty>Optio hasn&apos;t reviewed any pull requests yet.</PanelEmpty>
          ) : (
            <div className="divide-y divide-border/60">
              {runs.map((run) => (
                <RunRow key={run.id} run={run} />
              ))}
            </div>
          )}
        </Panel>
      )}
      {runs && runs.length >= limit && limit < MAX_RUNS && (
        <div className="mt-3 flex justify-center">
          <Button variant="secondary" size="sm" onClick={() => setLimit(limit + PAGE_SIZE)}>
            Show more
          </Button>
        </div>
      )}
    </div>
  );
}

function RunRow({ run }: { run: PrReviewRunSummary }) {
  const verdict = run.verdict ? VERDICTS[run.verdict] : undefined;
  const running = run.state === "running";
  const when = running && run.lastActivityAt ? run.lastActivityAt : run.createdAt;
  return (
    <Link
      href={`/reviews/${run.prReviewId}`}
      className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-4 py-3 text-xs text-text-muted hover:bg-bg-hover/50 sm:grid-cols-[minmax(0,1fr)_9rem_4.5rem_4rem_9rem]"
    >
      <span className="min-w-0">
        <span className="flex text-sm font-medium text-text">
          <span className="truncate">
            {run.repoOwner}/{run.repoName}
          </span>
          <span className="shrink-0 whitespace-pre"> #{run.prNumber}</span>
        </span>
        <span>{KINDS[run.kind] ?? run.kind}</span>
      </span>
      <span title={run.errorMessage ?? undefined}>
        {verdict ? (
          <span className={cn("font-medium", verdict.tone)}>{verdict.label}</span>
        ) : (
          <StateBadge state={run.state} />
        )}
      </span>
      <span className="tabular-nums sm:text-right" title="Duration">
        {run.startedAt && (running || run.completedAt)
          ? formatDuration(run.startedAt, run.completedAt ?? undefined)
          : null}
      </span>
      <span className="hidden tabular-nums text-right sm:block" title="Cost">
        {run.costUsd ? `$${Number(run.costUsd).toFixed(2)}` : null}
      </span>
      <time
        className="text-right"
        dateTime={when}
        title={new Date(when).toLocaleString()}
        suppressHydrationWarning
      >
        {when === run.createdAt
          ? formatRelativeTime(when)
          : `Last activity ${formatRelativeTime(when)}`}
      </time>
    </Link>
  );
}
