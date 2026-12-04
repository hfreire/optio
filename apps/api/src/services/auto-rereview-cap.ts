import { sql } from "drizzle-orm";
import { parseIntEnv } from "@optio/shared";
import { db } from "../db/client.js";
import { prReviewEvents } from "../db/schema.js";

export const AUTO_REREVIEW_TRIGGER = "auto_rereview";

/** How many times Optio re-reviews one PR by itself before it waits for a person. */
export function maxAutoRereviews(repo: { maxAutoResumes?: number | null } | null): number {
  return repo?.maxAutoResumes ?? parseIntEnv("OPTIO_MAX_AUTO_RESUMES", 10);
}

/** Re-reviews Optio started by itself since a person last acted on the review. */
export async function countAutoRereviews(prReviewId: string): Promise<number> {
  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(prReviewEvents)
    .where(
      sql`${prReviewEvents.prReviewId} = ${prReviewId}
        AND ${prReviewEvents.trigger} = ${AUTO_REREVIEW_TRIGGER}
        AND ${prReviewEvents.createdAt} > COALESCE(
          (SELECT MAX(e2.created_at) FROM pr_review_events e2
           WHERE e2.pr_review_id = ${prReviewId}
           AND e2.trigger IN ('user_submit', 'user_relaunch', 'user_cancel')),
          '1970-01-01'::timestamptz
        )`,
    );
  return Number(count);
}
