import { PrReviewState, type PrReviewDigest, type PrReviewDigestItem } from "@optio/shared";
import { and, eq, gt, inArray, notInArray, sql } from "drizzle-orm";
import { db } from "../db/client.js";
import { prReviewRuns, prReviews } from "../db/schema.js";
import { ACTIVE_PR_REVIEW_STATES, preferredReview } from "./pr-review-service.js";

const DAY_MS = 24 * 3_600_000;
const WEEK_MS = 7 * DAY_MS;
const MAX_SETTLED_ROWS = 500;
const LIMITS = { needsYou: 20, inFlight: 10, recent: 6 } as const;

const IN_FLIGHT: readonly PrReviewState[] = [
  PrReviewState.QUEUED,
  PrReviewState.WAITING_CI,
  PrReviewState.REVIEWING,
];

type Row = typeof prReviews.$inferSelect;

function item(r: Row): PrReviewDigestItem {
  return {
    id: r.id,
    prUrl: r.prUrl,
    prNumber: r.prNumber,
    repo: `${r.repoOwner}/${r.repoName}`,
    state: r.state as PrReviewState,
    verdict: r.verdict,
    origin: r.origin,
    autoSubmitted: r.autoSubmitted,
    commentCount: r.fileComments?.length ?? 0,
    errorMessage: r.errorMessage,
    updatedAt: r.updatedAt.toISOString(),
    submittedAt: r.submittedAt?.toISOString() ?? null,
  };
}

const time = (r: Row) => r.updatedAt.getTime();

/**
 * A workspace's reviews for the Overview (every workspace's when
 * `workspaceId` is null). Ready drafts show however old; stale and failed
 * ones for a week.
 */
export async function getPrReviewDigest(
  workspaceId: string | null,
  now = Date.now(),
): Promise<PrReviewDigest> {
  const weekAgo = new Date(now - WEEK_MS);
  const inWorkspace = workspaceId ? eq(prReviews.workspaceId, workspaceId) : undefined;
  // At most one active row per PR (pr_reviews_active_pr_url_key), so only
  // the settled ones need a cap.
  const [active, settled] = await Promise.all([
    db
      .select()
      .from(prReviews)
      .where(and(inWorkspace, inArray(prReviews.state, [...ACTIVE_PR_REVIEW_STATES]))),
    db
      .select()
      .from(prReviews)
      .where(
        and(
          inWorkspace,
          notInArray(prReviews.state, [...ACTIVE_PR_REVIEW_STATES]),
          gt(prReviews.updatedAt, weekAgo),
        ),
      )
      .orderBy(sql`${prReviews.updatedAt} DESC`)
      .limit(MAX_SETTLED_ROWS),
  ]);
  const rows = [...active, ...settled];

  const byPr = new Map<string, Row>();
  for (const r of rows) byPr.set(r.prUrl, preferredReview(byPr.get(r.prUrl), r));
  const current = [...byPr.values()];

  const needsYou = current
    .filter(
      (r) =>
        r.state === PrReviewState.READY ||
        r.state === PrReviewState.STALE ||
        r.state === PrReviewState.FAILED,
    )
    .sort((a, b) => time(a) - time(b));
  const inFlight = current
    .filter((r) => IN_FLIGHT.includes(r.state as PrReviewState))
    .sort((a, b) => time(b) - time(a));
  const dayAgo = now - DAY_MS;
  const submittedAt = (r: Row) => r.submittedAt?.getTime() ?? 0;
  const recent = current
    .filter((r) => r.state === PrReviewState.SUBMITTED && submittedAt(r) > dayAgo)
    .sort((a, b) => submittedAt(b) - submittedAt(a));

  const [posted] = await db
    .select({
      total: sql<number>`count(*)::int`,
      auto: sql<number>`count(*) FILTER (WHERE ${prReviews.autoSubmitted})::int`,
    })
    .from(prReviews)
    .where(and(inWorkspace, gt(prReviews.submittedAt, weekAgo)));

  const [median] = await db
    .select({
      minutes: sql<
        number | null
      >`percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM ${prReviewRuns.completedAt} - ${prReviewRuns.startedAt}) / 60)`,
    })
    .from(prReviewRuns)
    .innerJoin(prReviews, eq(prReviews.id, prReviewRuns.prReviewId))
    .where(
      and(
        inWorkspace,
        eq(prReviewRuns.state, "completed"),
        inArray(prReviewRuns.kind, ["initial", "rereview"]),
        gt(prReviewRuns.completedAt, weekAgo),
      ),
    );

  return {
    needsYou: needsYou.slice(0, LIMITS.needsYou).map(item),
    inFlight: inFlight.slice(0, LIMITS.inFlight).map(item),
    recent: recent.slice(0, LIMITS.recent).map(item),
    week: {
      posted: posted?.total ?? 0,
      autoPosted: posted?.auto ?? 0,
      medianRunMinutes: median?.minutes == null ? null : Math.round(Number(median.minutes)),
    },
  };
}
