/** Each review run stores why it started. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "../db/client.js";
import { prReviewRuns, prReviews, repos } from "../db/schema.js";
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
    },
    ri: { platform: "github", host: "github.com", owner: "o", repo: "why", apiBaseUrl: "x" },
  })),
}));

const { buildWorldSnapshot } = await import("./reconcile-snapshot.js");
const { executeAction } = await import("./reconcile-executor.js");
const { launchPrReview, reReview } = await import("./pr-review-service.js");
const { fireTrigger } = await import("./trigger-dispatch.js");
const { createControllerReview } = await import("./controller-reviews.js");

const repoUrl = "https://github.com/o/why";
const prUrl = `${repoUrl}/pull/1`;

async function reconcilerLaunch(id: string, trigger: string) {
  const snapshot = await buildWorldSnapshot({ kind: "pr-review", id });
  if (!snapshot) throw new Error("no snapshot");
  await executeAction(
    { kind: "launchReviewRun", runKind: "rereview", trigger, reason: "r" },
    snapshot,
  );
}

let id: string;
beforeEach(async () => {
  await db.delete(prReviews);
  await db.delete(repos);
  await insertRepo({ repoUrl });
  const [review] = await db
    .insert(prReviews)
    .values({
      prUrl,
      prNumber: 1,
      repoOwner: "o",
      repoName: "why",
      repoUrl,
      headSha: "old",
      state: "submitted",
      origin: "auto",
    })
    .returning();
  id = review.id;
});

const controller = {
  actor: { userId: null, workspaceId: null, isAdmin: true },
  access: "manage" as const,
  name: "agent",
};

describe("launchReason", () => {
  it.each([
    ["a sweep", "new_commits", () => launchPrReview({ prUrl, launchReason: "new_commits" })],
    ["the Re-review button", "requested", () => reReview(id)],
    [
      "an Optio trigger",
      "trigger",
      () => fireTrigger({ id: "t", targetType: "pr_review", targetId: id }, { source: "schedule" }),
    ],
    ["a controller launch", "controller", () => createControllerReview(controller, prUrl)],
    ["a controller re-review", "controller", () => reconcilerLaunch(id, "user_rereview")],
    ["finished CI", "ci_finished", () => reconcilerLaunch(id, "ci_resolved")],
    ["a push to a draft", "new_commits", () => reconcilerLaunch(id, "auto_rereview_new_commits")],
    ["a push to a stale draft", "new_commits", () => reconcilerLaunch(id, "auto_rereview_stale")],
    [
      "a push after posting",
      "new_commits",
      () => reconcilerLaunch(id, "auto_rereview_after_submit"),
    ],
    ["a recovered launch", undefined, () => reconcilerLaunch(id, "launch_initial_review")],
  ])("of %s is %s", async (_how, launchReason, start) => {
    await start();
    const [run] = await db.select().from(prReviewRuns).where(eq(prReviewRuns.prReviewId, id));
    expect(run.metadata?.launchReason).toBe(launchReason);
  });
});
