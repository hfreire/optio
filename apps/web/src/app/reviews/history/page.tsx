"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ExternalLink, GitPullRequest, RefreshCw } from "lucide-react";
import { api, type PrReviewRunSummary } from "@/lib/api-client";
import { usePageTitle } from "@/hooks/use-page-title";
import { CopyTitleButton } from "@/components/copy-title-button";
import { PageHeader } from "@/components/page-header";
import { RepoFilter } from "@/components/pr-browser";
import { OctCheck, OctCommentDiscussion, OctFileDiff } from "@/components/pr-inbox/octicons";
import { PullRequestTabs } from "@/components/pr-inbox/tabs";
import { StateBadge } from "@/components/state-badge";
import { Button } from "@/components/ui/button";
import { Panel, PanelEmpty } from "@/components/ui/panel";
import { SearchField } from "@/components/ui/search-field";
import { LAUNCH_REASONS } from "@/lib/review-launch-reasons";
import { cn, formatDuration, formatRelativeTime } from "@/lib/utils";

const PAGE_SIZE = 50;
const MAX_RUNS = 500;
const POLL_MS = 15_000;
const SEARCH_DELAY_MS = 250;

const KINDS: Record<string, string> = {
  initial: "First review",
  rereview: "Re-review",
  "threads-only": "Thread follow-up",
};

interface Verdict {
  label: string;
  icon: typeof OctCheck;
  tone: string;
}

const VERDICTS: Record<string, Verdict | undefined> = {
  approve: {
    label: "Approved",
    icon: OctCheck,
    tone: "border-success/30 bg-success/10 text-success",
  },
  request_changes: {
    label: "Changes requested",
    icon: OctFileDiff,
    tone: "border-warning/30 bg-warning/10 text-warning",
  },
  comment: {
    label: "Commented",
    icon: OctCommentDiscussion,
    tone: "border-border bg-bg text-text-muted",
  },
};

export default function ReviewHistoryPage() {
  usePageTitle("History");
  const [runs, setRuns] = useState<PrReviewRunSummary[] | null>(null);
  const [repos, setRepos] = useState<Array<{ id: string; fullName: string }>>([]);
  const [repoUrl, setRepoUrl] = useState("");
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const sent = useRef(0);
  const shown = useRef(0);

  useEffect(() => {
    const next = query.trim();
    if (next === search) return;
    const timer = setTimeout(() => {
      setSearch(next);
      setLimit(PAGE_SIZE);
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [query, search]);

  // Show an answer unless a newer one was shown or the filters changed since it was sent.
  const load = useCallback(async () => {
    const request = ++sent.current;
    const claimNewest = () => {
      if (request <= shown.current) return false;
      shown.current = request;
      return true;
    };
    try {
      const res = await api.listRecentReviewRuns({
        limit,
        repoUrl: repoUrl || undefined,
        search: search || undefined,
      });
      if (!claimNewest()) return;
      setRuns(res.runs);
      setRepos(res.repos.map((r) => ({ id: r.repoUrl, fullName: r.fullName })));
      setError(null);
    } catch (err) {
      if (claimNewest()) setError(err instanceof Error ? err.message : String(err));
    }
  }, [limit, repoUrl, search]);

  useEffect(() => {
    shown.current = sent.current;
    void load();
    const poll = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, POLL_MS);
    return () => clearInterval(poll);
  }, [load]);

  const refreshNow = () => {
    setRefreshing(true);
    void load().finally(() => setRefreshing(false));
  };

  const pickRepo = (next: string) => {
    if (next === repoUrl) return;
    setRepoUrl(next);
    setLimit(PAGE_SIZE);
    setRuns(null);
    setError(null);
  };

  return (
    <div className="page-column py-6">
      <PageHeader
        icon={GitPullRequest}
        title="Pull requests"
        description="Reviews Optio is running now, and the ones it has finished."
        actions={
          <Button
            variant="secondary"
            size="sm"
            onClick={refreshNow}
            disabled={refreshing}
            aria-label="Refresh"
          >
            <RefreshCw className={cn(refreshing && "animate-spin")} />
            <span className="hidden sm:inline">Refresh</span>
          </Button>
        }
      />
      <PullRequestTabs active="history" />
      <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:flex-wrap lg:items-center">
        {repos.length > 1 && <RepoFilter repos={repos} value={repoUrl} onChange={pickRepo} />}
        <SearchField
          value={query}
          onChange={setQuery}
          label="Filter pull requests"
          placeholder="Filter by title, #, repo, author…"
          size="sm"
          className="w-full lg:ml-auto lg:w-72"
        />
      </div>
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
            <PanelEmpty>
              {search || repoUrl
                ? "No reviews match."
                : "Optio hasn't reviewed any pull requests yet."}
            </PanelEmpty>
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
  const reason = run.launchReason ? LAUNCH_REASONS[run.launchReason] : undefined;
  const running = run.state === "running";
  const when = running && run.lastActivityAt ? run.lastActivityAt : run.createdAt;
  const prHref = /^https?:/.test(run.prUrl) ? run.prUrl : `https://${run.prUrl}`;
  return (
    <div
      data-testid="review-run"
      className="relative flex flex-col gap-2 px-4 py-3 text-xs text-text-muted transition-colors hover:bg-bg-hover/50 md:grid md:grid-cols-[minmax(0,1fr)_10rem_4.5rem_4rem_9rem_1.5rem] md:items-center md:gap-x-4"
    >
      <div className="min-w-0">
        <div className="flex min-w-0 items-baseline gap-2">
          <Link
            href={`/reviews/${run.prReviewId}`}
            title={run.prTitle ?? undefined}
            className="line-clamp-2 text-sm font-medium text-text-heading after:absolute after:inset-0 md:line-clamp-none md:truncate"
          >
            {run.prTitle ?? `Pull request #${run.prNumber}`}
          </Link>
          {run.prTitle && (
            <span className="shrink-0 tabular-nums text-text-muted/70">#{run.prNumber}</span>
          )}
          {run.prTitle && (
            <CopyTitleButton title={run.prTitle} className="relative z-10 -my-1 self-center" />
          )}
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-2">
          <span className="text-text">{KINDS[run.kind] ?? run.kind}</span>
          {reason && (
            <>
              <span aria-hidden className="text-text-muted/40">
                ·
              </span>
              <span>{reason}</span>
            </>
          )}
          <span aria-hidden className="text-text-muted/40">
            ·
          </span>
          <span className="font-mono text-[11px]">
            {run.repoOwner}/{run.repoName}
          </span>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 md:contents">
        <span
          title={run.errorMessage ?? undefined}
          className={cn(run.errorMessage && "relative z-10 md:justify-self-start")}
        >
          {verdict ? (
            <span
              className={cn(
                "inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border px-2 py-0.5 font-medium",
                verdict.tone,
              )}
            >
              <verdict.icon className="h-3.5 w-3.5 shrink-0" />
              {verdict.label}
            </span>
          ) : (
            <StateBadge state={run.state} />
          )}
        </span>
        <span className="tabular-nums md:text-right">
          {run.startedAt && (running || run.completedAt)
            ? formatDuration(run.startedAt, run.completedAt ?? undefined)
            : null}
        </span>
        <span className="tabular-nums md:text-right">
          {run.costUsd ? `$${Number(run.costUsd).toFixed(2)}` : null}
        </span>
        <time
          className="relative z-10 ml-auto text-right"
          dateTime={when}
          title={new Date(when).toLocaleString()}
          suppressHydrationWarning
        >
          {when === run.createdAt
            ? formatRelativeTime(when)
            : `Last activity ${formatRelativeTime(when)}`}
        </time>
        <a
          href={prHref}
          target="_blank"
          rel="noopener noreferrer"
          className="relative z-10 rounded p-1 text-text-muted/60 hover:bg-bg-hover hover:text-text"
          aria-label={`Open pull request #${run.prNumber}`}
          title="Open pull request"
        >
          <ExternalLink className="h-3.5 w-3.5" />
        </a>
      </div>
    </div>
  );
}
