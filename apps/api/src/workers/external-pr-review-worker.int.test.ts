/**
 * The external-review sweep against the real database: an author's reply on a
 * thread Optio started, with no new push, launches a threads-only follow-up of
 * a submitted auto review, and only then.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import type { GitPlatform, PullRequest, ReviewThreadInfo } from "@optio/shared";
import { db } from "../db/client.js";
import { prReviewEvents, prReviewRuns, prReviews, repos } from "../db/schema.js";
import { insertRepo } from "../test-utils/integration/fixtures.js";

const launchPrReview = vi.fn(async () => ({ review: {}, run: {} }));
vi.mock("../services/pr-review-service.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/pr-review-service.js")>()),
  launchPrReview,
}));

let prs: PullRequest[] = [];
let threads: ReviewThreadInfo[] = [];
const platform = {
  type: "github",
  listOpenPullRequests: vi.fn(async () => prs),
  listReviewThreads: vi.fn(async () => ({ viewerLogin: "optio-bot", threads })),
  getCIChecks: vi.fn(async () => []),
} as unknown as GitPlatform;

vi.mock("../services/git-token-service.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/git-token-service.js")>()),
  getGitPlatformForRepo: vi.fn(async () => ({
    platform,
    ri: { platform: "github", host: "github.com", owner: "o", repo: "r", apiBaseUrl: "x" },
  })),
}));

const { sweepExternalPrs } = await import("./external-pr-review-worker.js");

const PR_URL = "https://github.com/o/r/pull/7";
const anHourAgo = () => new Date(Date.now() - 3_600_000);

function openPr(over: Partial<PullRequest> = {}): PullRequest {
  return {
    number: 7,
    title: "t",
    body: "",
    state: "open",
    merged: false,
    mergeable: true,
    draft: false,
    headSha: "abc",
    baseBranch: "main",
    url: PR_URL,
    author: "alice",
    assignees: [],
    labels: [],
    createdAt: anHourAgo().toISOString(),
    updatedAt: new Date().toISOString(),
    ...over,
  };
}

const repliedThread: ReviewThreadInfo = {
  threadId: "T1",
  firstCommentId: 10,
  firstCommentAuthor: "optio-bot",
  firstCommentReviewId: 900,
  lastCommentId: 12,
  lastCommentAuthor: "alice",
  isResolved: false,
};

async function submittedReview(over: Partial<typeof prReviews.$inferInsert> = {}) {
  const [row] = await db
    .insert(prReviews)
    .values({
      prUrl: PR_URL,
      prNumber: 7,
      repoOwner: "o",
      repoName: "r",
      repoUrl: "https://github.com/o/r",
      headSha: "abc",
      state: "submitted",
      origin: "auto",
      postedReviewIds: [900],
      updatedAt: anHourAgo(),
      ...over,
    })
    .returning();
  return row;
}

beforeEach(async () => {
  await db.delete(prReviews);
  await db.delete(repos);
  await insertRepo({
    repoUrl: "https://github.com/o/r",
    fullName: "o/r",
    externalReviewMode: "on_pr_post",
    reviewEnabled: true,
  });
  prs = [openPr()];
  threads = [repliedThread];
  launchPrReview.mockClear();
  vi.mocked(platform.listReviewThreads!).mockClear();
});

describe("thread follow-up trigger", () => {
  it("launches a threads-only run when the author replied without pushing", async () => {
    const review = await submittedReview();
    await sweepExternalPrs();
    expect(launchPrReview).toHaveBeenCalledWith(
      expect.objectContaining({
        prUrl: PR_URL,
        origin: "auto",
        runKind: "threads-only",
        seenVersion: review.updatedAt,
      }),
    );
  });

  it("ignores Optio's own reply", async () => {
    threads = [{ ...repliedThread, lastCommentAuthor: "optio-bot" }];
    await submittedReview();
    await sweepExternalPrs();
    expect(launchPrReview).not.toHaveBeenCalled();
  });

  it("ignores a resolved thread", async () => {
    threads = [{ ...repliedThread, isResolved: true }];
    await submittedReview();
    await sweepExternalPrs();
    expect(launchPrReview).not.toHaveBeenCalled();
  });

  it("ignores a reply at or below the thread's watermark", async () => {
    await submittedReview({ threadWatermarks: { T1: 12 } });
    await sweepExternalPrs();
    expect(launchPrReview).not.toHaveBeenCalled();
  });

  it("never replaces an unsubmitted draft", async () => {
    await submittedReview({ state: "ready" });
    await sweepExternalPrs();
    await db.delete(prReviews);
    await submittedReview({ state: "stale" });
    await sweepExternalPrs();
    expect(launchPrReview).not.toHaveBeenCalled();
    expect(platform.listReviewThreads).not.toHaveBeenCalled();
  });

  it("leaves a review the user engaged with alone", async () => {
    await submittedReview({ userEngaged: true });
    await sweepExternalPrs();
    expect(launchPrReview).not.toHaveBeenCalled();
  });

  it("leaves a manual review alone", async () => {
    await submittedReview({ origin: "manual" });
    await sweepExternalPrs();
    expect(launchPrReview).not.toHaveBeenCalled();
  });

  it("does not look up threads when the PR has not changed since the review", async () => {
    prs = [openPr({ updatedAt: new Date(Date.now() - 2 * 3_600_000).toISOString() })];
    await submittedReview();
    await sweepExternalPrs();
    expect(platform.listReviewThreads).not.toHaveBeenCalled();
    expect(launchPrReview).not.toHaveBeenCalled();
  });

  it("catches a reply posted while the last run was going", async () => {
    const review = await submittedReview({ updatedAt: new Date() });
    await db
      .insert(prReviewRuns)
      .values({ prReviewId: review.id, kind: "initial", createdAt: anHourAgo() });
    prs = [openPr({ updatedAt: new Date(Date.now() - 1_800_000).toISOString() })];
    await sweepExternalPrs();
    expect(launchPrReview).toHaveBeenCalledTimes(1);
  });

  it("stops after five follow-ups on one posted review", async () => {
    const review = await submittedReview();
    const at = (min: number) => new Date(Date.now() - 2 * 3_600_000 + min * 60_000);
    await db.insert(prReviewRuns).values([
      { prReviewId: review.id, kind: "initial", createdAt: at(0) },
      ...[1, 2, 3, 4, 5].map((m) => ({
        prReviewId: review.id,
        kind: "threads-only",
        createdAt: at(m),
      })),
    ]);
    await sweepExternalPrs();
    expect(launchPrReview).not.toHaveBeenCalled();
    await db.delete(prReviewRuns);
    await db.insert(prReviewRuns).values([
      { prReviewId: review.id, kind: "threads-only", createdAt: at(1) },
      { prReviewId: review.id, kind: "initial", createdAt: at(2) },
    ]);
    await sweepExternalPrs();
    expect(launchPrReview).toHaveBeenCalledTimes(1);
  });

  it("ignores an author reply on a held thread", async () => {
    await submittedReview({ heldThreads: [{ threadId: "T1", commentId: 10, reason: "unsure" }] });
    await sweepExternalPrs();
    expect(launchPrReview).not.toHaveBeenCalled();
  });

  it("releases a held thread once a person engages", async () => {
    const held = [
      { threadId: "T1", commentId: 10, reason: "unsure" as const },
      { threadId: "T2", commentId: 20, reason: "unsure" as const },
      { threadId: "Gone", commentId: 30, reason: "truncated" as const },
    ];
    const review = await submittedReview({ heldThreads: held });
    threads = [
      { ...repliedThread, lastCommentAuthor: "optio-bot" },
      { ...repliedThread, threadId: "T2", firstCommentId: 20, lastCommentId: 22 },
    ];
    await sweepExternalPrs();
    const [after] = await db.select().from(prReviews).where(eq(prReviews.id, review.id));
    expect(after.heldThreads).toEqual([held[1]]);
    expect(launchPrReview).not.toHaveBeenCalled();
  });

  it("a new push takes the normal re-review path", async () => {
    prs = [openPr({ headSha: "def" })];
    await submittedReview();
    await sweepExternalPrs();
    expect(launchPrReview).toHaveBeenCalledTimes(1);
    expect(launchPrReview.mock.calls[0]).toEqual([
      expect.not.objectContaining({ runKind: "threads-only" }),
    ]);
  });
});

it.each([
  ["a new PR", null, {}],
  ["a push to a reviewed PR", {}, { headSha: "def" }],
  ["a review waiting for CI", { state: "waiting_ci" }, {}],
  ["an engaged review waiting for CI", { state: "waiting_ci", userEngaged: true }, {}],
] as const)("%s isn't reviewed while its checks can't be read", async (_, review, pr) => {
  prs = [openPr(pr)];
  if (review) await submittedReview(review);
  vi.mocked(platform.getCIChecks).mockRejectedValueOnce(new Error("GitHub is down"));
  await sweepExternalPrs();
  expect(launchPrReview).not.toHaveBeenCalled();

  await sweepExternalPrs();
  expect(launchPrReview).toHaveBeenCalledTimes(1);
});

describe("a push to a reviewed PR while its checks run", () => {
  beforeEach(() => {
    prs = [openPr({ headSha: "def" })];
    vi.mocked(platform.getCIChecks).mockResolvedValueOnce([
      { name: "build", status: "in_progress", conclusion: null },
    ]);
  });
  afterEach(() => {
    vi.mocked(platform.getCIChecks).mockReset().mockResolvedValue([]);
  });

  it("is re-reviewed once they finish", async () => {
    await submittedReview();
    await sweepExternalPrs();
    expect(launchPrReview).not.toHaveBeenCalled();

    await sweepExternalPrs();
    expect(launchPrReview).toHaveBeenCalledWith(
      expect.objectContaining({ launchReason: "new_commits" }),
    );
  });

  it("is re-reviewed right away when the repo doesn't wait for CI", async () => {
    await db.update(repos).set({ externalReviewWaitForCi: false });
    await submittedReview();
    await sweepExternalPrs();
    expect(launchPrReview).toHaveBeenCalledTimes(1);
  });
});

describe("review filters on a PR Optio already reviewed", () => {
  beforeEach(async () => {
    threads = [];
    await db
      .update(repos)
      .set({ externalReviewFilters: { excludeAuthors: ["renovate[bot]"], skipDrafts: true } });
  });

  it("does not review a new push from an excluded author", async () => {
    prs = [openPr({ headSha: "def", author: "renovate[bot]" })];
    await submittedReview({ state: "stale" });
    await sweepExternalPrs();
    expect(launchPrReview).not.toHaveBeenCalled();
  });

  it("does not review an excluded author's PR once its CI finishes", async () => {
    prs = [openPr({ author: "renovate[bot]" })];
    await submittedReview({ state: "waiting_ci" });
    await sweepExternalPrs();
    expect(launchPrReview).not.toHaveBeenCalled();
  });

  it("still reviews a PR someone asked Optio to review once its CI finishes", async () => {
    prs = [openPr({ author: "renovate[bot]" })];
    await submittedReview({ state: "waiting_ci", origin: "manual" });
    await sweepExternalPrs();
    expect(launchPrReview).toHaveBeenCalledTimes(1);
  });

  it("waits for the new checks when commits arrive while it waits for CI", async () => {
    prs = [openPr({ headSha: "def" })];
    await submittedReview({ state: "waiting_ci" });
    vi.mocked(platform.getCIChecks).mockResolvedValueOnce([
      { name: "build", status: "in_progress", conclusion: null },
    ]);
    await sweepExternalPrs();
    expect(platform.getCIChecks).toHaveBeenLastCalledWith(expect.anything(), "def");
    expect(launchPrReview).not.toHaveBeenCalled();

    vi.mocked(platform.getCIChecks).mockResolvedValueOnce([
      { name: "build", status: "completed", conclusion: "success" },
    ]);
    await sweepExternalPrs();
    expect(launchPrReview).toHaveBeenCalledWith(
      expect.objectContaining({ launchReason: "ci_finished" }),
    );
  });

  it("still answers replies on a PR turned back into a draft", async () => {
    prs = [openPr({ draft: true })];
    threads = [repliedThread];
    await submittedReview();
    await sweepExternalPrs();
    expect(launchPrReview).toHaveBeenCalledWith(
      expect.objectContaining({ runKind: "threads-only" }),
    );
  });

  it("still reviews a new push from anyone else", async () => {
    prs = [openPr({ headSha: "def" })];
    await submittedReview({ state: "stale" });
    await sweepExternalPrs();
    expect(launchPrReview).toHaveBeenCalledTimes(1);
  });
});

describe("cap on automatic re-reviews", () => {
  it.each([
    [1, 1],
    [2, 0],
  ])("after %i of 2, a new push starts %i", async (used, launches) => {
    await db.update(repos).set({ maxAutoResumes: 2 });
    prs = [openPr({ headSha: "def" })];
    const review = await submittedReview({ state: "stale" });
    await db.insert(prReviewEvents).values(
      Array.from({ length: used }, () => ({
        prReviewId: review.id,
        toState: "reviewing" as const,
        trigger: "auto_rereview",
      })),
    );
    await sweepExternalPrs();
    expect(launchPrReview).toHaveBeenCalledTimes(launches);
  });
});

describe("why a review started", () => {
  const anyRow = { state: "submitted" } as const;
  it.each([
    ["new_pr", undefined, {}],
    ["new_commits", anyRow, { headSha: "def" }],
    ["thread_reply", anyRow, {}],
    ["ci_finished", { state: "waiting_ci" } as const, {}],
    ["ci_finished", { state: "waiting_ci", userEngaged: true } as const, {}],
  ])("is %s", async (launchReason, review, pr) => {
    prs = [openPr(pr)];
    if (review) await submittedReview(review);
    await sweepExternalPrs();
    expect(launchPrReview).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ launchReason }),
    );
  });
});
