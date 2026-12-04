/** The PR details a review run keeps, so past reviews can be listed and searched by them. */
import { expect, it, vi } from "vitest";
import { db } from "../db/client.js";
import { prReviews } from "../db/schema.js";
import { insertRepo } from "../test-utils/integration/fixtures.js";

vi.mock("./git-token-service.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./git-token-service.js")>()),
  getGitPlatformForRepo: vi.fn(async () => ({
    platform: {
      type: "github",
      getPullRequest: vi.fn(async () => ({
        title: "chore: bump eslint",
        body: "",
        headSha: "new",
        author: "renovate[bot]",
      })),
    },
    ri: { platform: "github", host: "github.com", owner: "o", repo: "kept", apiBaseUrl: "x" },
  })),
}));
vi.mock("./pr-conversation.js", () => ({ readPrConversation: vi.fn(async () => ({})) }));

const { enqueueReviewRun, listRecentReviewRuns } = await import("./pr-review-service.js");

it("keeps the PR's title and author", async () => {
  const repoUrl = "https://github.com/o/kept";
  await insertRepo({ repoUrl });
  const [review] = await db
    .insert(prReviews)
    .values({
      prUrl: `${repoUrl}/pull/1`,
      prNumber: 1,
      repoOwner: "o",
      repoName: "kept",
      repoUrl,
      headSha: "old",
      state: "queued",
    })
    .returning();

  const run = await enqueueReviewRun(review.id, "initial", {});
  expect(run.metadata).toMatchObject({ prTitle: "chore: bump eslint", prAuthor: "renovate[bot]" });
  const [listed] = await listRecentReviewRuns({ repoUrl, limit: 1 });
  expect(listed.prTitle).toBe("chore: bump eslint");
});
