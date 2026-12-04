/** The cap on automatic re-reviews counts what Optio started since a person last stepped in. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "../db/client.js";
import { prReviewEvents, prReviewRuns, prReviews, repos } from "../db/schema.js";
import { insertRepo } from "../test-utils/integration/fixtures.js";

const pullRequest = {
  number: 1,
  title: "t",
  body: "",
  state: "open",
  merged: false,
  draft: false,
  headSha: "new",
  author: "alice",
  labels: [],
};
vi.mock("./git-token-service.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./git-token-service.js")>()),
  getGitPlatformForRepo: vi.fn(async () => ({
    platform: {
      type: "github",
      getPullRequest: vi.fn(async () => pullRequest),
      getCIChecks: vi.fn(async () => []),
      getReviews: vi.fn(async () => []),
      getIssueComments: vi.fn(async () => []),
      getInlineComments: vi.fn(async () => []),
      listReviewThreads: vi.fn(async () => ({ viewerLogin: "optio-bot", threads: [] })),
      submitReview: vi.fn(async () => ({ url: "u", reviewId: 1 })),
    },
    ri: { platform: "github", host: "github.com", owner: "o", repo: "cap", apiBaseUrl: "x" },
  })),
}));

const { buildWorldSnapshot } = await import("./reconcile-snapshot.js");
const { executeAction } = await import("./reconcile-executor.js");
const { launchPrReview, parseReviewOutput, reReview, submitReview } =
  await import("./pr-review-service.js");
const { countAutoRereviews } = await import("./auto-rereview-cap.js");

const repoUrl = "https://github.com/o/cap";
const prUrl = `${repoUrl}/pull/1`;

async function reviewedPr(over: Partial<typeof prReviews.$inferInsert> = {}) {
  const [review] = await db
    .insert(prReviews)
    .values({
      prUrl,
      prNumber: 1,
      repoOwner: "o",
      repoName: "cap",
      repoUrl,
      headSha: "old",
      state: "submitted",
      origin: "auto",
      ...over,
    })
    .returning();
  await db
    .insert(prReviewRuns)
    .values({ prReviewId: review.id, kind: "initial", state: "completed" });
  return review;
}

async function earlierAutoRereview(prReviewId: string) {
  await db.insert(prReviewEvents).values({
    prReviewId,
    toState: "reviewing",
    trigger: "auto_rereview",
    createdAt: new Date(Date.now() - 60_000),
  });
}

async function reconcilerLaunch(id: string, trigger: string) {
  const snapshot = await buildWorldSnapshot({ kind: "pr-review", id });
  if (!snapshot) throw new Error("no snapshot");
  const outcome = await executeAction(
    { kind: "launchReviewRun", runKind: "rereview", trigger, reason: "r" },
    snapshot,
  );
  expect(outcome.status).toBe("applied");
}

beforeEach(async () => {
  await db.delete(prReviews);
  await db.delete(repos);
  await insertRepo({ repoUrl });
});

describe("countAutoRereviews", () => {
  it("counts a re-review the sweep started", async () => {
    const review = await reviewedPr();
    await launchPrReview({ prUrl, origin: "auto", seenVersion: review.updatedAt });
    expect(await countAutoRereviews(review.id)).toBe(1);
  });

  it("counts a re-review the reconciler started", async () => {
    const review = await reviewedPr();
    await reconcilerLaunch(review.id, "auto_rereview_after_submit");
    expect(await countAutoRereviews(review.id)).toBe(1);
  });

  it.each([
    ["launch", () => launchPrReview({ prUrl, origin: "manual" })],
    ["re-review", (id: string) => reReview(id)],
    ["control intent", (id: string) => reconcilerLaunch(id, "user_rereview")],
  ])("starts over when a person asks for a review by %s", async (_how, ask) => {
    const review = await reviewedPr();
    await earlierAutoRereview(review.id);
    await ask(review.id);
    expect(await countAutoRereviews(review.id)).toBe(0);
  });

  it("does not count a follow-up on review threads", async () => {
    const review = await reviewedPr({ headSha: "new", postedReviewIds: [1] });
    await launchPrReview({
      prUrl,
      origin: "auto",
      seenVersion: review.updatedAt,
      runKind: "threads-only",
    });
    expect(await countAutoRereviews(review.id)).toBe(0);
  });

  it.each([
    ["Optio", { unattended: true, automatic: true }, 1],
    ["a person", {}, 0],
    ["a person through the controller", { unattended: true }, 0],
  ])("after %s posts the review", async (_who, opts, left) => {
    const review = await reviewedPr({ state: "ready", verdict: "comment", summary: "s" });
    await earlierAutoRereview(review.id);
    await submitReview(review.id, undefined, opts);
    const [after] = await db.select().from(prReviews).where(eq(prReviews.id, review.id));
    expect(after.state).toBe("submitted");
    expect(await countAutoRereviews(review.id)).toBe(left);
  });

  it("keeps counting when Optio posts a finished draft", async () => {
    await db.update(repos).set({ externalReviewMode: "on_pr_post" });
    const review = await reviewedPr({ state: "reviewing" });
    await earlierAutoRereview(review.id);
    const [run] = await db
      .insert(prReviewRuns)
      .values({ prReviewId: review.id, kind: "rereview" })
      .returning();
    await parseReviewOutput(run.id, JSON.stringify({ verdict: "comment", summary: "s" }));
    const [after] = await db.select().from(prReviews).where(eq(prReviews.id, review.id));
    expect(after.state).toBe("submitted");
    expect(await countAutoRereviews(review.id)).toBe(1);
  });
});
