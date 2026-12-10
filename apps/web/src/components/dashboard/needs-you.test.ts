import { describe, expect, it } from "vitest";
import { PrReviewState, type PrReviewDigestItem } from "@optio/shared";
import { collectNeedsYou } from "./needs-you";

const review = (over: Partial<PrReviewDigestItem>): PrReviewDigestItem => ({
  id: "rev-1",
  prUrl: "https://github.com/o/r/pull/7",
  prNumber: 7,
  repo: "o/r",
  state: PrReviewState.READY,
  verdict: null,
  origin: "manual",
  autoSubmitted: false,
  commentCount: 0,
  errorMessage: null,
  updatedAt: "2026-12-10T10:00:00.000Z",
  submittedAt: null,
  ...over,
});

describe("collectNeedsYou with reviews", () => {
  it("says what each review is waiting on you for", () => {
    const items = collectNeedsYou(
      [],
      [],
      [
        review({ id: "a", verdict: "request_changes", commentCount: 3 }),
        review({ id: "b", verdict: "approve", commentCount: 1 }),
        review({ id: "c", state: PrReviewState.STALE }),
        review({ id: "d", state: PrReviewState.FAILED, errorMessage: "pod gone" }),
        review({ id: "e", state: PrReviewState.FAILED }),
      ],
    );
    expect(items.map((i) => [i.kind, i.href, i.title, i.reason])).toEqual([
      ["review", "/reviews/a", "o/r#7", "Draft ready to submit: request changes, 3 comments"],
      ["review", "/reviews/b", "o/r#7", "Draft ready to submit: approve, 1 comment"],
      ["review", "/reviews/c", "o/r#7", "New commits since the draft"],
      ["review", "/reviews/d", "o/r#7", "Review failed: pod gone"],
      ["review", "/reviews/e", "o/r#7", "Review failed"],
    ]);
  });

  it("sorts reviews in with everything else, oldest first", () => {
    const items = collectNeedsYou(
      [],
      [{ id: "t1", title: "Task", updatedAt: "2026-12-10T11:00:00.000Z" }],
      [review({ id: "r1", updatedAt: "2026-12-10T09:00:00.000Z" })],
    );
    expect(items.map((i) => i.key)).toEqual(["review-r1", "task-t1"]);
  });
});
