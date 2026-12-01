/**
 * The reconciler and the PR sweep can both react to one push. A reconciler
 * launch decided on a review that changed since must not start a second run.
 */
import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "../db/client.js";
import { prReviewRuns, prReviews } from "../db/schema.js";
import { buildWorldSnapshot } from "./reconcile-snapshot.js";
import { executeAction } from "./reconcile-executor.js";
import { insertRepo } from "../test-utils/integration/fixtures.js";

describe("reconciler review launch racing a relaunch", () => {
  it("does not launch from a snapshot of a review that changed since", async () => {
    const repoUrl = "https://github.com/o/launch-race";
    await insertRepo({ repoUrl });
    const [review] = await db
      .insert(prReviews)
      .values({
        prUrl: `${repoUrl}/pull/1`,
        prNumber: 1,
        repoOwner: "o",
        repoName: "launch-race",
        repoUrl,
        headSha: "old",
        state: "submitted",
        origin: "auto",
      })
      .returning();
    const snapshot = await buildWorldSnapshot({ kind: "pr-review", id: review.id });
    if (!snapshot) throw new Error("no snapshot");

    await db
      .update(prReviews)
      .set({ state: "queued", headSha: "new", updatedAt: new Date(Date.now() + 1000) })
      .where(eq(prReviews.id, review.id));

    const outcome = await executeAction(
      {
        kind: "launchReviewRun",
        runKind: "rereview",
        trigger: "auto_rereview_after_submit",
        reason: "r",
      },
      snapshot,
    );

    expect(outcome.status).toBe("stale");
    expect(
      await db.select().from(prReviewRuns).where(eq(prReviewRuns.prReviewId, review.id)),
    ).toHaveLength(0);
  });
});
