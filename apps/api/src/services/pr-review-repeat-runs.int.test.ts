/** Repeat reviews of one PR: the repo's filters apply, and each run is labelled as a repeat. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "../db/client.js";
import { prReviewRuns, prReviews, repos } from "../db/schema.js";
import { insertRepo } from "../test-utils/integration/fixtures.js";

const getPullRequest = vi.fn();
vi.mock("./git-token-service.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./git-token-service.js")>()),
  getGitPlatformForRepo: vi.fn(async () => ({
    platform: {
      type: "github",
      getPullRequest,
      getCIChecks: vi.fn(async () => []),
      getReviews: vi.fn(async () => []),
      listReviewThreads: vi.fn(async () => ({ viewerLogin: "optio-bot", threads: [] })),
    },
    ri: { platform: "github", host: "github.com", owner: "o", repo: "repeat", apiBaseUrl: "x" },
  })),
}));

const { buildWorldSnapshot } = await import("./reconcile-snapshot.js");
const { enqueueReviewRun } = await import("./pr-review-service.js");

const repoUrl = "https://github.com/o/repeat";
const prContext = {
  headSha: "new",
  prTitle: "t",
  prBody: "",
  existingReviews: "",
  prComments: "",
  inlineComments: "",
};

async function insertReview(state: "stale" | "queued" = "stale") {
  const [review] = await db
    .insert(prReviews)
    .values({
      prUrl: `${repoUrl}/pull/1`,
      prNumber: 1,
      repoOwner: "o",
      repoName: "repeat",
      repoUrl,
      headSha: "old",
      state,
      origin: "auto",
    })
    .returning();
  return review;
}

beforeEach(async () => {
  await db.delete(prReviews);
  await db.delete(repos);
  await insertRepo({
    repoUrl,
    externalReviewFilters: { excludeAuthors: ["renovate[bot]"] },
  });
});

describe("autoReviewAllowed", () => {
  it.each([
    ["renovate[bot]", false],
    ["alice", true],
  ])("for a PR by %s is %s", async (author, allowed) => {
    getPullRequest.mockResolvedValue({
      number: 1,
      state: "open",
      merged: false,
      draft: false,
      headSha: "new",
      author,
      labels: [],
    });
    const review = await insertReview();
    const snapshot = await buildWorldSnapshot({ kind: "pr-review", id: review.id });
    expect(snapshot?.run.spec).toMatchObject({ autoReviewAllowed: allowed });
  });

  it("is false while the PR can't be read", async () => {
    getPullRequest.mockRejectedValue(new Error("down"));
    const review = await insertReview();
    const snapshot = await buildWorldSnapshot({ kind: "pr-review", id: review.id });
    expect(snapshot?.run.spec).toMatchObject({ autoReviewAllowed: false });
  });
});

describe("run kind", () => {
  it.each([
    ["completed", "rereview"],
    ["failed", "initial"],
  ] as const)("after a %s review is %s", async (state, kind) => {
    const review = await insertReview("queued");
    await db.insert(prReviewRuns).values({ prReviewId: review.id, kind: "initial", state });
    const run = await enqueueReviewRun(review.id, "initial", { prContext });
    expect(run.kind).toBe(kind);
  });

  it("stays initial after only a chat turn", async () => {
    const review = await insertReview("queued");
    await db
      .insert(prReviewRuns)
      .values({ prReviewId: review.id, kind: "chat", state: "completed" });
    const run = await enqueueReviewRun(review.id, "initial", { prContext });
    expect(run.kind).toBe("initial");
  });
});
