import { describe, it, expect } from "vitest";
import { reconcilePrReview } from "./reconcile-pr-review.js";
import type { PrReviewRunSpec, PrReviewRunStatus, PrStatus, WorldSnapshot } from "./types.js";
import { PrReviewRunState, PrReviewState } from "../types/pr-review.js";

const NOW = new Date("2026-01-01T12:00:00Z");

function world(
  state: PrReviewState,
  spec: Partial<PrReviewRunSpec> = {},
  prHead: string | null = "new-sha",
  recentAutoResumeCount = 0,
): WorldSnapshot {
  const status: PrReviewRunStatus = {
    state,
    verdict: "comment",
    summary: "s",
    fileComments: null,
    submittedAt: null,
    errorMessage: null,
    controlIntent: null,
    latestRunKind: "initial",
    latestRunState: PrReviewRunState.COMPLETED,
    recentAutoRereviewCount: 0,
    reconcileBackoffUntil: null,
    reconcileAttempts: 0,
    updatedAt: new Date(NOW.getTime() - 1_000),
  };
  const pr: PrStatus = {
    url: "https://github.com/acme/repo/pull/3",
    number: 3,
    state: "open",
    merged: false,
    mergeable: true,
    checksStatus: "passing",
    reviewStatus: "none",
    latestReviewComments: null,
    headSha: prHead,
  };
  return {
    now: NOW,
    run: {
      kind: "pr-review",
      ref: { kind: "pr-review", id: "review-1" },
      spec: {
        prUrl: pr.url,
        prNumber: 3,
        repoOwner: "acme",
        repoName: "repo",
        repoUrl: "https://github.com/acme/repo",
        workspaceId: null,
        origin: "auto",
        userEngaged: false,
        autoSubmitted: false,
        headSha: "old-sha",
        autoSubmitOnReady: false,
        maxAutoRereviews: 3,
        autoReviewAllowed: true,
        waitForCi: true,
        ...spec,
      },
      status,
    },
    pod: null,
    pr,
    dependencies: [],
    blockingSubtasks: [],
    capacity: { global: { running: 0, max: 5 } },
    heartbeat: { lastActivityAt: null, isStale: false, silentForMs: 0 },
    settings: {
      stallThresholdMs: 300_000,
      autoMerge: false,
      cautiousMode: false,
      autoResume: false,
      reviewEnabled: false,
      reviewTrigger: null,
      offPeakOnly: false,
      offPeakActive: false,
      hasReviewSubtask: false,
      maxAutoResumes: 10,
      recentAutoResumeCount,
    },
    readErrors: [],
    execution: null,
  };
}

describe("reconcilePrReview — a submitted review when the PR moves on", () => {
  it("drafts a follow-up re-review for an auto review nobody is editing", () => {
    expect(reconcilePrReview(world(PrReviewState.SUBMITTED))).toMatchObject({
      kind: "launchReviewRun",
      runKind: "rereview",
      trigger: "auto_rereview_after_submit",
    });
  });

  it("only marks it stale when the person is engaged", () => {
    expect(reconcilePrReview(world(PrReviewState.SUBMITTED, { userEngaged: true }))).toMatchObject({
      kind: "transition",
      to: PrReviewState.STALE,
    });
  });

  it("only marks it stale for a manual review", () => {
    expect(reconcilePrReview(world(PrReviewState.SUBMITTED, { origin: "manual" }))).toMatchObject({
      kind: "transition",
      to: PrReviewState.STALE,
    });
  });

  it("only marks it stale once the auto re-review cap is reached", () => {
    expect(reconcilePrReview(world(PrReviewState.SUBMITTED, {}, "new-sha", 3))).toMatchObject({
      kind: "transition",
      to: PrReviewState.STALE,
    });
  });

  it("leaves it alone while the head is unchanged", () => {
    expect(reconcilePrReview(world(PrReviewState.SUBMITTED, {}, "old-sha"))).toMatchObject({
      kind: "noop",
    });
  });
});

describe("reconcilePrReview — ready and stale drafts keep their rules", () => {
  it("a ready auto draft is re-reviewed on a new head", () => {
    expect(reconcilePrReview(world(PrReviewState.READY))).toMatchObject({
      kind: "launchReviewRun",
      trigger: "auto_rereview_new_commits",
    });
  });

  it("a ready draft the person engaged with goes stale", () => {
    expect(reconcilePrReview(world(PrReviewState.READY, { userEngaged: true }))).toMatchObject({
      kind: "markStale",
    });
  });

  it("a stale engaged draft waits for the person", () => {
    expect(reconcilePrReview(world(PrReviewState.STALE, { userEngaged: true }))).toMatchObject({
      kind: "noop",
      reason: "stale_awaiting_user",
    });
  });
});

describe("reconcilePrReview — new commits whose checks are still running", () => {
  const pending = (state: PrReviewState, spec: Partial<PrReviewRunSpec> = {}): WorldSnapshot => {
    const snapshot = world(state, spec);
    return { ...snapshot, pr: snapshot.pr && { ...snapshot.pr, checksStatus: "pending" } };
  };

  it("leaves a submitted review as it is until they finish", () => {
    expect(reconcilePrReview(pending(PrReviewState.SUBMITTED))).toMatchObject({ kind: "noop" });
  });

  it("marks a ready draft stale so it isn't posted", () => {
    expect(
      reconcilePrReview(pending(PrReviewState.READY, { autoSubmitOnReady: true })),
    ).toMatchObject({ kind: "markStale" });
  });

  it("leaves a stale draft alone until they finish", () => {
    expect(reconcilePrReview(pending(PrReviewState.STALE))).toMatchObject({ kind: "noop" });
  });

  it.each([PrReviewState.SUBMITTED, PrReviewState.READY, PrReviewState.STALE])(
    "re-reviews a %s review right away when the repo doesn't wait for CI",
    (state) => {
      expect(reconcilePrReview(pending(state, { waitForCi: false }))).toMatchObject({
        kind: "launchReviewRun",
        runKind: "rereview",
      });
    },
  );
});

describe("reconcilePrReview — a first review while checks run", () => {
  it.each([
    [PrReviewState.QUEUED, true, "transition"],
    [PrReviewState.WAITING_CI, true, "noop"],
    [PrReviewState.QUEUED, false, "launchReviewRun"],
    [PrReviewState.WAITING_CI, false, "launchReviewRun"],
  ])("%s with waitForCi %s: %s", (state, waitForCi, kind) => {
    const snapshot = world(state, { waitForCi });
    const pr = snapshot.pr && { ...snapshot.pr, checksStatus: "pending" as const };
    expect(reconcilePrReview({ ...snapshot, pr })).toMatchObject({ kind });
  });
});

describe("reconcilePrReview — a PR the repo's review filters exclude", () => {
  const excluded = { autoReviewAllowed: false };

  it("marks a ready draft stale instead of re-reviewing it", () => {
    expect(reconcilePrReview(world(PrReviewState.READY, excluded))).toMatchObject({
      kind: "markStale",
    });
  });

  it("marks a submitted review stale instead of re-reviewing it", () => {
    expect(reconcilePrReview(world(PrReviewState.SUBMITTED, excluded))).toMatchObject({
      kind: "transition",
      to: PrReviewState.STALE,
    });
  });

  it.each([PrReviewState.STALE, PrReviewState.WAITING_CI])("leaves a %s review alone", (state) => {
    expect(reconcilePrReview(world(state, excluded))).toMatchObject({ kind: "noop" });
  });

  it.each([{ origin: "manual" as const }, { userEngaged: true }])(
    "still reviews once CI finishes when a person is involved: %o",
    (person) => {
      expect(
        reconcilePrReview(world(PrReviewState.WAITING_CI, { ...excluded, ...person })),
      ).toMatchObject({ kind: "launchReviewRun" });
    },
  );
});
