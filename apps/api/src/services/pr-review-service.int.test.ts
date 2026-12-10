/**
 * The review row a launch builds on, against the real database: an active
 * review is picked over a historical cancelled duplicate of the same PR URL
 * whatever their order; with no active one, the newest.
 */
import { describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { db } from "../db/client.js";
import { prReviewRuns, prReviews } from "../db/schema.js";
import {
  findReviewByUrl,
  getPrStatus,
  listRecentReviewRuns,
  listReviewedRepos,
  mergePr,
  parseReviewOutput,
} from "./pr-review-service.js";
import { insertRepo, insertWorkspace } from "../test-utils/integration/fixtures.js";

async function insertReview(prUrl: string, state: string, updatedAt: Date) {
  const [row] = await db
    .insert(prReviews)
    .values({
      prUrl,
      prNumber: 7,
      repoOwner: "o",
      repoName: "r",
      repoUrl: "https://github.com/o/r",
      headSha: "abc",
      state: state as never,
      updatedAt,
    })
    .returning();
  return row;
}

describe("findReviewByUrl", () => {
  it("prefers the active review over a newer cancelled duplicate", async () => {
    const url = "https://github.com/o/r/pull/7";
    const older = new Date(Date.now() - 3_600_000);
    const newer = new Date();
    const active = await insertReview(url, "reviewing", older);
    await insertReview(url, "cancelled", newer);
    expect((await findReviewByUrl(url))?.id).toBe(active.id);
  });

  it("prefers the active review over an older cancelled duplicate", async () => {
    const url = "https://github.com/o/r/pull/8";
    await insertReview(url, "cancelled", new Date(Date.now() - 3_600_000));
    const active = await insertReview(url, "ready", new Date());
    expect((await findReviewByUrl(url))?.id).toBe(active.id);
  });

  it("with no active review, picks the most recently updated", async () => {
    const url = "https://github.com/o/r/pull/9";
    await insertReview(url, "cancelled", new Date(Date.now() - 3_600_000));
    const newest = await insertReview(url, "submitted", new Date());
    expect((await findReviewByUrl(url))?.id).toBe(newest.id);
    expect(await findReviewByUrl("https://github.com/o/r/pull/404")).toBeUndefined();
  });

  it("the unique index keeps a second active review out", async () => {
    const url = "https://github.com/o/r/pull/10";
    await insertReview(url, "queued", new Date());
    await expect(insertReview(url, "reviewing", new Date())).rejects.toSatisfy((err: unknown) => {
      const cause = (err as { cause?: { message?: string } }).cause;
      return /pr_reviews_active_pr_url_key/.test(cause?.message ?? (err as Error).message);
    });
    await db.execute(sql`DELETE FROM "pr_reviews" WHERE "pr_url" = ${url}`);
  });
});

describe("listRecentReviewRuns", () => {
  async function insertRun(
    prReviewId: string,
    kind: string,
    state: "queued" | "running" | "completed" | "failed",
    minutesAgo: number,
  ) {
    const [row] = await db
      .insert(prReviewRuns)
      .values({ prReviewId, kind, state, createdAt: new Date(Date.now() - minutesAgo * 60_000) })
      .returning();
    return row.id;
  }

  async function reviewIn(workspaceId: string, prUrl: string) {
    const review = await insertReview(prUrl, "ready", new Date());
    await db.update(prReviews).set({ workspaceId }).where(eq(prReviews.id, review.id));
    return review.id;
  }

  it("puts unfinished runs first, then the newest, within the workspace and limit", async () => {
    const own = await insertWorkspace();
    const other = await insertWorkspace();
    const a = await reviewIn(own.id, "https://github.com/o/r/pull/20");
    const b = await reviewIn(own.id, "https://github.com/o/r/pull/21");
    const foreign = await reviewIn(other.id, "https://github.com/o/r/pull/22");
    const old = await insertRun(a, "initial", "completed", 60);
    const running = await insertRun(b, "initial", "running", 30);
    const queued = await insertRun(b, "rereview", "queued", 40);
    const recent = await insertRun(a, "rereview", "failed", 10);
    await insertRun(a, "chat", "completed", 5);
    await insertRun(foreign, "initial", "running", 1);

    const runs = await listRecentReviewRuns({ workspaceId: own.id, limit: 10 });
    expect(runs.map((r) => r.id)).toEqual([running, queued, recent, old]);
    expect(runs[0]).toMatchObject({ prReviewId: b, repoOwner: "o", repoName: "r", prNumber: 7 });

    const limited = await listRecentReviewRuns({ workspaceId: own.id, limit: 2 });
    expect(limited.map((r) => r.id)).toEqual([running, queued]);
  });

  it("narrows to one repo, and lists the workspace's reviewed repos", async () => {
    const own = await insertWorkspace();
    const other = await insertWorkspace();
    const a = await reviewIn(own.id, "https://github.com/o/r/pull/25");
    const b = await reviewIn(own.id, "https://github.com/o/b/pull/26");
    const chatOnly = await reviewIn(own.id, "https://github.com/o/c/pull/27");
    const foreign = await reviewIn(other.id, "https://github.com/o/d/pull/28");
    for (const [id, name] of [
      [b, "b"],
      [chatOnly, "c"],
      [foreign, "d"],
    ])
      await db
        .update(prReviews)
        .set({ repoName: name, repoUrl: `https://github.com/o/${name}` })
        .where(eq(prReviews.id, id));
    const otherCase = await reviewIn(own.id, "https://github.com/O/R/pull/29");
    await db
      .update(prReviews)
      .set({ repoOwner: "O", repoName: "R" })
      .where(eq(prReviews.id, otherCase));
    await insertRun(otherCase, "initial", "completed", 20);
    await insertRun(a, "initial", "completed", 10);
    await insertRun(a, "rereview", "completed", 5);
    const inB = await insertRun(b, "initial", "completed", 60);
    await insertRun(chatOnly, "chat", "completed", 5);
    await insertRun(foreign, "initial", "completed", 5);

    const runs = await listRecentReviewRuns({
      workspaceId: own.id,
      repoUrl: "https://github.com/o/b",
      limit: 1,
    });
    expect(runs.map((r) => r.id)).toEqual([inB]);
    expect((await listReviewedRepos(own.id)).map((r) => r.repoUrl)).toEqual([
      "https://github.com/o/b",
      "https://github.com/o/r",
    ]);
  });

  it("searches by title, number, repo or author", async () => {
    const own = await insertWorkspace();
    const a = await reviewIn(own.id, "https://github.com/o/r/pull/24");
    const b = await reviewIn(own.id, "https://github.com/o/r/pull/843");
    await db
      .update(prReviews)
      .set({ prNumber: 843, repoOwner: "acme", repoName: "web" })
      .where(eq(prReviews.id, b));
    const upload = await insertRun(a, "initial", "completed", 60);
    const bump = await insertRun(b, "initial", "completed", 90);
    const untitled = await insertRun(b, "rereview", "completed", 120);
    for (const [id, metadata] of [
      [upload, { prTitle: "fix: Retry 50% of uploads", prAuthor: "alice" }],
      [bump, { prTitle: "chore: bump eslint", prAuthor: "renovate[bot]" }],
    ] as const)
      await db.update(prReviewRuns).set({ metadata }).where(eq(prReviewRuns.id, id));

    const search = async (text: string) =>
      (await listRecentReviewRuns({ workspaceId: own.id, search: text, limit: 10 })).map(
        (r) => r.id,
      );
    expect(await search("retry")).toEqual([upload]);
    expect(await search(" #843 ")).toEqual([bump, untitled]);
    expect(await search("ACME/web")).toEqual([bump, untitled]);
    expect(await search("renovate[bot]")).toEqual([bump]);
    expect(await search("0%")).toEqual([upload]);
    expect(await search("t%s")).toEqual([]);
    expect(await search("#")).toEqual([upload, bump, untitled]);
  });

  it("shows each run the verdict it drafted, and none on a run that drafted none", async () => {
    const own = await insertWorkspace();
    const review = await reviewIn(own.id, "https://github.com/o/r/pull/23");
    const first = await insertRun(review, "initial", "completed", 60);
    const second = await insertRun(review, "rereview", "completed", 30);
    await parseReviewOutput(first, JSON.stringify({ verdict: "request_changes", summary: "Bug." }));
    await parseReviewOutput(second, "no draft");

    const runs = await listRecentReviewRuns({ workspaceId: own.id, limit: 10 });
    expect(runs.map((r) => [r.id, r.verdict])).toEqual([
      [second, null],
      [first, "request_changes"],
    ]);
  });
});

describe("getPrStatus / mergePr with a caller's workspace", () => {
  it("refuses a PR whose repo isn't registered in the caller's workspace, before any platform call", async () => {
    const own = await insertWorkspace();
    const other = await insertWorkspace();
    const repo = await insertRepo({ workspaceId: other.id });
    // Another workspace's repo, and a repo nobody registered: the server
    // token must not read or merge either on this caller's behalf.
    for (const prUrl of [
      `${repo.repoUrl}/pull/7`,
      "https://github.com/someone-else/private/pull/1",
    ]) {
      await expect(getPrStatus(prUrl, { workspaceId: own.id })).rejects.toThrow(
        /not configured in this workspace/,
      );
      await expect(mergePr({ prUrl, mergeMethod: "squash", workspaceId: own.id })).rejects.toThrow(
        /not configured in this workspace/,
      );
    }
  });
});

describe("parseReviewOutput", () => {
  it("applies the draft file the agent wrote", async () => {
    const review = await insertReview("https://github.com/o/r/pull/11", "reviewing", new Date());
    const [run] = await db
      .insert(prReviewRuns)
      .values({ prReviewId: review.id, resultSummary: "Done." })
      .returning();
    const fileComments = [{ path: "src/a.ts", line: 3, body: "Off by one." }];
    await parseReviewOutput(
      run.id,
      JSON.stringify({ verdict: "request_changes", summary: "One bug.", fileComments }),
    );
    const [updated] = await db.select().from(prReviews).where(eq(prReviews.id, review.id));
    expect(updated).toMatchObject({
      state: "ready",
      verdict: "request_changes",
      summary: "One bug.",
      fileComments,
    });
  });

  const report = "Draft written to `.optio/review-draft.json`. Results are in /tmp/cross-review.x.";

  it("keeps an empty summary instead of posting the agent's report", async () => {
    const review = await insertReview("https://github.com/o/r/pull/12", "reviewing", new Date());
    const [run] = await db
      .insert(prReviewRuns)
      .values({ prReviewId: review.id, resultSummary: report })
      .returning();
    const fileComments = [{ path: "src/a.ts", line: 3, body: "Nit." }];
    await parseReviewOutput(
      run.id,
      JSON.stringify({ verdict: "comment", summary: "", fileComments }),
    );
    const [updated] = await db.select().from(prReviews).where(eq(prReviews.id, review.id));
    expect(updated).toMatchObject({ state: "ready", summary: "", fileComments });
  });

  it("fails the review when the agent wrote no draft", async () => {
    const review = await insertReview("https://github.com/o/r/pull/13", "reviewing", new Date());
    const [run] = await db
      .insert(prReviewRuns)
      .values({ prReviewId: review.id, resultSummary: report })
      .returning();
    await parseReviewOutput(run.id, "");
    const [updated] = await db.select().from(prReviews).where(eq(prReviews.id, review.id));
    expect(updated.state).toBe("failed");
    expect(updated.summary ?? "").not.toContain("review-draft");
    const [failedRun] = await db.select().from(prReviewRuns).where(eq(prReviewRuns.id, run.id));
    expect(failedRun).toMatchObject({
      state: "failed",
      errorMessage: "The agent wrote no review draft",
    });
  });

  it("clears an earlier summary when the new draft has none", async () => {
    const review = await insertReview("https://github.com/o/r/pull/14", "reviewing", new Date());
    await db
      .update(prReviews)
      .set({ summary: "Two bugs.", fileComments: [{ path: "a.ts", line: 1, body: "Bug." }] })
      .where(eq(prReviews.id, review.id));
    const [run] = await db
      .insert(prReviewRuns)
      .values({ prReviewId: review.id, kind: "rereview", resultSummary: report })
      .returning();
    await parseReviewOutput(run.id, JSON.stringify({ verdict: "approve" }));
    const [updated] = await db.select().from(prReviews).where(eq(prReviews.id, review.id));
    expect(updated).toMatchObject({
      state: "ready",
      verdict: "approve",
      summary: "",
      fileComments: [],
    });
  });
});
