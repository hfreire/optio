import Link from "next/link";
import { MessageSquareCode } from "lucide-react";
import { PrReviewState, type PrReviewDigest, type PrReviewDigestItem } from "@optio/shared";
import { cn, formatRelativeTime } from "@/lib/utils";

const IN_FLIGHT_TONE: Partial<Record<PrReviewState, { dot: string; label: string }>> = {
  [PrReviewState.QUEUED]: { dot: "bg-text-muted/50", label: "queued" },
  [PrReviewState.WAITING_CI]: { dot: "bg-text-muted/50", label: "waiting for CI" },
  [PrReviewState.REVIEWING]: { dot: "bg-primary animate-pulse", label: "reviewing" },
};

function weekLine({ posted, autoPosted, medianRunMinutes }: PrReviewDigest["week"]): string {
  const parts = [`${posted} posted this week`];
  if (autoPosted > 0) parts.push(`${autoPosted} auto-posted`);
  if (medianRunMinutes != null) parts.push(`median ${medianRunMinutes} min a review`);
  return parts.join(" · ");
}

function Row({
  review,
  href,
  dot,
  label,
  at,
}: {
  review: PrReviewDigestItem;
  href: string;
  dot: string;
  label: string;
  at: string;
}) {
  const external = href.startsWith("https://");
  return (
    <Link
      href={href}
      {...(external && { target: "_blank", rel: "noreferrer" })}
      className="flex items-center gap-3 px-3 py-2 hover:bg-bg-hover/60 transition-colors min-w-0"
    >
      <span className="text-xs font-medium font-mono shrink-0">
        {review.repo}#{review.prNumber}
      </span>
      <span className="flex items-center gap-1 text-[10px] text-text-muted min-w-0 flex-1">
        <span className={cn("w-1.5 h-1.5 rounded-full shrink-0", dot)} />
        <span className="truncate">{label}</span>
      </span>
      <span className="text-[10px] text-text-muted tabular-nums shrink-0">
        {formatRelativeTime(at)}
      </span>
    </Link>
  );
}

/**
 * The overview's PR review panel: reviews running now, those posted in the
 * last day, and the week in one line. Drafts waiting on you go to Needs you.
 */
export function PrReviewsPanel({ digest }: { digest: PrReviewDigest | null }) {
  if (!digest) return null;
  const { inFlight, recent, week } = digest;
  return (
    <div className="min-w-0 overflow-hidden">
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-sm font-medium text-text-heading flex items-center gap-1.5">
          <MessageSquareCode className="w-3.5 h-3.5 text-text-muted" />
          PR reviews
        </h2>
        <Link href="/reviews" className="text-xs text-primary hover:underline">
          All &rarr;
        </Link>
      </div>
      <div className="rounded-xl border border-border/50 bg-bg-card divide-y divide-border/40 overflow-hidden">
        {inFlight.length === 0 && recent.length === 0 && (
          <div className="px-3 py-2.5 text-xs text-text-muted">
            No review running or posted today
          </div>
        )}
        {inFlight.map((r) => {
          const tone = IN_FLIGHT_TONE[r.state] ?? { dot: "bg-text-muted/50", label: r.state };
          return (
            <Row
              key={r.id}
              review={r}
              href={`/reviews/${r.id}`}
              dot={tone.dot}
              label={tone.label}
              at={r.updatedAt}
            />
          );
        })}
        {recent.map((r) => (
          <Row
            key={r.id}
            review={r}
            href={r.prUrl.startsWith("https://") ? r.prUrl : `/reviews/${r.id}`}
            dot="bg-success"
            label={[r.autoSubmitted ? "auto-posted" : "posted", r.verdict?.replace(/_/g, " ")]
              .filter(Boolean)
              .join(": ")}
            at={r.submittedAt ?? r.updatedAt}
          />
        ))}
        <div className="px-3 py-2 text-[10px] text-text-muted">{weekLine(week)}</div>
      </div>
    </div>
  );
}
