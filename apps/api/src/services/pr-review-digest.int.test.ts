/**
 * The Overview's review digest against the real database: one row per PR
 * (the one a launch would build on), sorted into needs-you, in flight and
 * recently posted, scoped to the caller's workspace.
 */
import { describe, expect, it } from "vitest";
import { db } from "../db/client.js";
import { prReviewRuns, prReviews } from "../db/schema.js";
import { insertWorkspace } from "../test-utils/integration/fixtures.js";
import { getPrReviewDigest } from "./pr-review-digest.js";

const HOUR = 3_600_000;
let prSeq = 1000;

async function review(
  workspaceId: string,
  state: (typeof prReviews.$inferInsert)["state"],
  ago: number,
  extra: Partial<typeof prReviews.$inferInsert> = {},
) {
  const n = prSeq++;
  const [row] = await db
    .insert(prReviews)
    .values({
      workspaceId,
      prUrl: `https://github.com/o/r/pull/${n}`,
      prNumber: n,
      repoOwner: "o",
      repoName: "r",
      repoUrl: "https://github.com/o/r",
      headSha: "abc",
      state,
      updatedAt: new Date(Date.now() - ago),
      ...extra,
    })
    .returning();
  return row;
}

describe("getPrReviewDigest", () => {
  it("sorts a workspace's reviews into needs-you, in flight and recently posted", async () => {
    const ws = await insertWorkspace();
    const other = await insertWorkspace();
    const oldDraft = await review(ws.id, "ready", 30 * 24 * HOUR);
    const draft = await review(ws.id, "ready", 30 * HOUR, {
      verdict: "request_changes",
      fileComments: [
        { path: "a.ts", body: "x" },
        { path: "b.ts", body: "y" },
      ],
    });
    const stale = await review(ws.id, "stale", 2 * HOUR);
    const failed = await review(ws.id, "failed", 1 * HOUR, { errorMessage: "pod gone" });
    await review(ws.id, "failed", 10 * 24 * HOUR);
    const reviewing = await review(ws.id, "reviewing", 3 * HOUR);
    const queued = await review(ws.id, "queued", 1 * HOUR);
    const posted = await review(ws.id, "submitted", 2 * HOUR, {
      submittedAt: new Date(Date.now() - 2 * HOUR),
      autoSubmitted: true,
    });
    await review(ws.id, "submitted", 3 * 24 * HOUR, {
      submittedAt: new Date(Date.now() - 3 * 24 * HOUR),
    });
    const redrafted = await review(ws.id, "ready", 30 * 60_000, {
      submittedAt: new Date(Date.now() - 5 * HOUR),
    });
    await review(ws.id, "cancelled", 1 * HOUR);
    await review(other.id, "ready", 1 * HOUR);

    const digest = await getPrReviewDigest(ws.id);

    expect(digest.needsYou.map((r) => r.id)).toEqual([
      oldDraft.id,
      draft.id,
      stale.id,
      failed.id,
      redrafted.id,
    ]);
    expect(digest.needsYou[1]).toMatchObject({
      repo: "o/r",
      prNumber: draft.prNumber,
      verdict: "request_changes",
      commentCount: 2,
    });
    expect(digest.needsYou[3].errorMessage).toBe("pod gone");
    expect(digest.inFlight.map((r) => r.id)).toEqual([queued.id, reviewing.id]);
    expect(digest.recent.map((r) => r.id)).toEqual([posted.id]);
    expect(digest.recent[0].autoSubmitted).toBe(true);
    expect(digest.week).toMatchObject({ posted: 3, autoPosted: 1 });
  });

  it("lists a PR once, as the review a launch would build on", async () => {
    const ws = await insertWorkspace();
    const failed = await review(ws.id, "failed", 1 * HOUR);
    const [retry] = await db
      .insert(prReviews)
      .values({
        workspaceId: ws.id,
        prUrl: failed.prUrl,
        prNumber: failed.prNumber,
        repoOwner: "o",
        repoName: "r",
        repoUrl: "https://github.com/o/r",
        headSha: "def",
        state: "reviewing",
        updatedAt: new Date(Date.now() - 2 * HOUR),
      })
      .returning();

    const digest = await getPrReviewDigest(ws.id);

    expect(digest.needsYou).toEqual([]);
    expect(digest.inFlight.map((r) => r.id)).toEqual([retry.id]);
  });

  it("gives the median minutes a review run took this week", async () => {
    const ws = await insertWorkspace();
    const r = await review(ws.id, "submitted", 1 * HOUR, { submittedAt: new Date() });
    const now = Date.now();
    for (const [kind, minutes] of [
      ["initial", 4],
      ["rereview", 10],
      ["initial", 6],
      ["chat", 60],
    ] as const) {
      await db.insert(prReviewRuns).values({
        prReviewId: r.id,
        kind,
        state: "completed",
        startedAt: new Date(now - minutes * 60_000 - HOUR),
        completedAt: new Date(now - HOUR),
      });
    }

    expect((await getPrReviewDigest(ws.id)).week.medianRunMinutes).toBe(6);
    expect((await getPrReviewDigest((await insertWorkspace()).id)).week.medianRunMinutes).toBe(
      null,
    );
  });
});
