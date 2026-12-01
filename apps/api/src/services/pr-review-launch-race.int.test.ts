/**
 * The reconciler and the PR sweep can both react to one push. A reconciler
 * launch decided on a review that changed since must not start a second run.
 */
import { describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "../db/client.js";
import { prReviewRuns, prReviews } from "../db/schema.js";

vi.mock("./git-token-service.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./git-token-service.js")>()),
  getGitPlatformForRepo: vi.fn(async () => ({
    platform: { type: "github", listReviewThreads: vi.fn(async () => []) },
    ri: { platform: "github", host: "github.com", owner: "o", repo: "r", apiBaseUrl: "x" },
  })),
}));

const { buildWorldSnapshot } = await import("./reconcile-snapshot.js");
const { executeAction } = await import("./reconcile-executor.js");
const { enqueueReviewRun } = await import("./pr-review-service.js");
const { insertRepo } = await import("../test-utils/integration/fixtures.js");

const prContext = {
  headSha: "new",
  prTitle: "t",
  prBody: "",
  existingReviews: "",
  prComments: "",
  inlineComments: "",
};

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

describe("two launchers enqueueing a run for one review at once", () => {
  it("starts one run and hands the other launcher the same run", async () => {
    const repoUrl = "https://github.com/o/launch-race-2";
    await insertRepo({ repoUrl });
    const [review] = await db
      .insert(prReviews)
      .values({
        prUrl: `${repoUrl}/pull/2`,
        prNumber: 2,
        repoOwner: "o",
        repoName: "launch-race-2",
        repoUrl,
        headSha: "new",
        state: "queued",
        origin: "auto",
      })
      .returning();

    const [a, b] = await Promise.all([
      enqueueReviewRun(review.id, "initial", { prContext }),
      enqueueReviewRun(review.id, "rereview", { prContext }),
    ]);

    expect(a.id).toBe(b.id);
    expect(
      await db.select().from(prReviewRuns).where(eq(prReviewRuns.prReviewId, review.id)),
    ).toHaveLength(1);
  });
});
