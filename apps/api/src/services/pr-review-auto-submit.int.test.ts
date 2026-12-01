/**
 * An on_pr_post auto-submit that GitHub refuses, against the real database:
 * it must back off and eventually stop, never hammer GitHub.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import type { GitPlatform } from "@optio/shared";
import { db } from "../db/client.js";
import { prReviews } from "../db/schema.js";
import { GitHubApiError } from "./git-platform/github.js";

const platform = {
  type: "github",
  submitReview: vi.fn(async () => ({ url: "https://github.com/o/r/pull/1#review" })),
  getViewerLogin: vi.fn(async () => "optio-bot"),
  getPullRequest: vi.fn(async () => ({ author: "someone-else" })),
  listReviewThreads: vi.fn(async () => []),
} as unknown as GitPlatform;

vi.mock("./git-token-service.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./git-token-service.js")>()),
  getGitPlatformForRepo: vi.fn(async () => ({
    platform,
    ri: { platform: "github", host: "github.com", owner: "o", repo: "r", apiBaseUrl: "x" },
  })),
}));

const enqueueReconcile = vi.fn(async () => undefined);
vi.mock("./reconcile-queue.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./reconcile-queue.js")>()),
  enqueueReconcile,
}));

const { buildWorldSnapshot } = await import("./reconcile-snapshot.js");
const { executeAction } = await import("./reconcile-executor.js");
const { insertRepo } = await import("../test-utils/integration/fixtures.js");

let n = 9000;
async function autoReview(over: Partial<typeof prReviews.$inferInsert> = {}) {
  n += 1;
  const repoUrl = `https://github.com/o/auto-${n}`;
  await insertRepo({ repoUrl, externalReviewMode: "on_pr_post" });
  const [row] = await db
    .insert(prReviews)
    .values({
      prUrl: `${repoUrl}/pull/${n}`,
      prNumber: n,
      repoOwner: "o",
      repoName: `auto-${n}`,
      repoUrl,
      headSha: "abc",
      state: "ready",
      origin: "auto",
      verdict: "approve",
      summary: "Looks fine.",
      ...over,
    })
    .returning();
  return row;
}

async function submitOnce(id: string) {
  const snap = await buildWorldSnapshot({ kind: "pr-review", id });
  if (!snap) throw new Error("no snapshot");
  return executeAction({ kind: "submitReview", trigger: "auto", reason: "r" }, snap);
}

const rowOf = async (id: string) =>
  (await db.select().from(prReviews).where(eq(prReviews.id, id)))[0];

const autoSubmits = async (id: string) => {
  const snap = await buildWorldSnapshot({ kind: "pr-review", id });
  return snap?.run.kind === "pr-review" ? snap.run.spec.autoSubmitOnReady : undefined;
};

beforeEach(() => {
  vi.mocked(platform.submitReview).mockReset();
  vi.mocked(platform.submitReview).mockResolvedValue({ url: "u" });
  vi.mocked(platform.getPullRequest).mockResolvedValue({ author: "someone-else" } as never);
  enqueueReconcile.mockClear();
});

describe("auto-submit refused by GitHub", () => {
  it("persists a cooldown on a secondary rate limit", async () => {
    vi.mocked(platform.submitReview).mockRejectedValue(
      new GitHubApiError(403, "You have exceeded a secondary rate limit"),
    );
    const review = await autoReview();

    const outcome = await submitOnce(review.id);

    expect(outcome.status).toBe("applied");
    expect(outcome.reason).toContain("cooldown");
    expect((await rowOf(review.id)).reconcileBackoffUntil!.getTime()).toBeGreaterThan(Date.now());
  });

  it("backs off on any other refusal and stops auto-submitting after the limit", async () => {
    vi.mocked(platform.submitReview).mockRejectedValue(
      new GitHubApiError(422, '{"message":"Unprocessable Entity"}'),
    );
    const review = await autoReview();

    const first = await submitOnce(review.id);
    expect(first).toMatchObject({ status: "applied", reason: "auto_submit_backoff" });
    const after = await rowOf(review.id);
    expect(after.reconcileAttempts).toBe(1);
    expect(after.reconcileBackoffUntil!.getTime()).toBeGreaterThan(Date.now() + 20_000);
    expect(after.errorMessage).toContain("422");
    expect(enqueueReconcile).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ delayMs: 30_000 }),
    );

    for (let i = 1; i < 5; i++) {
      await db
        .update(prReviews)
        .set({ reconcileBackoffUntil: null })
        .where(eq(prReviews.id, review.id));
      await submitOnce(review.id);
    }
    expect((await rowOf(review.id)).reconcileAttempts).toBe(5);
    expect(await autoSubmits(review.id)).toBe(false);
    expect(platform.submitReview).toHaveBeenCalledTimes(5);
  });
});

describe("auto-submit on the reviewer's own PR", () => {
  it.each(["approve", "request_changes"])("posts a %s verdict as a comment", async (verdict) => {
    vi.mocked(platform.getPullRequest).mockResolvedValue({ author: "Optio-Bot[bot]" } as never);
    const review = await autoReview({ verdict });

    await submitOnce(review.id);

    expect(platform.submitReview).toHaveBeenCalledWith(
      expect.anything(),
      review.prNumber,
      expect.objectContaining({ event: "COMMENT", body: "Looks fine." }),
    );
  });

  it("keeps the verdict on someone else's PR", async () => {
    const review = await autoReview({ verdict: "approve" });

    await submitOnce(review.id);

    expect(platform.submitReview).toHaveBeenCalledWith(
      expect.anything(),
      review.prNumber,
      expect.objectContaining({ event: "APPROVE" }),
    );
  });
});

describe("auto-submit errors that are not a platform refusal", () => {
  it("does not burn an attempt when the submit claim is lost", async () => {
    vi.mocked(platform.submitReview).mockRejectedValue(
      new Error("Review is already being submitted"),
    );
    const review = await autoReview();

    const outcome = await submitOnce(review.id);

    expect(outcome.status).toBe("error");
    expect((await rowOf(review.id)).reconcileAttempts).toBe(0);
  });

  it("still submits when the own-PR check fails", async () => {
    vi.mocked(platform.getPullRequest).mockRejectedValue(new GitHubApiError(502, "bad gateway"));
    const review = await autoReview({ verdict: "approve" });

    await submitOnce(review.id);

    expect(platform.submitReview).toHaveBeenCalledWith(
      expect.anything(),
      review.prNumber,
      expect.objectContaining({ event: "APPROVE" }),
    );
  });
});

describe("a re-review after auto-submit gave up", () => {
  it("gives the new draft a fresh auto-submit budget", async () => {
    const { enqueueReviewRun } = await import("./pr-review-service.js");
    vi.mocked(platform.getPullRequest).mockResolvedValue({
      author: "someone-else",
      headSha: "def",
    } as never);
    const review = await autoReview({ reconcileAttempts: 5 });
    expect(await autoSubmits(review.id)).toBe(false);

    await enqueueReviewRun(review.id, "rereview", {
      prContext: {
        headSha: "def",
        prTitle: "t",
        prBody: "",
        existingReviews: "",
        prComments: "",
        inlineComments: "",
      },
    });

    expect((await rowOf(review.id)).reconcileAttempts).toBe(0);
    expect(await autoSubmits(review.id)).toBe(true);
  });
});
