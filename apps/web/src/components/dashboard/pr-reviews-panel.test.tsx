import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { PrReviewState, type PrReviewDigest, type PrReviewDigestItem } from "@optio/shared";
import { PrReviewsPanel } from "./pr-reviews-panel";

const review = (over: Partial<PrReviewDigestItem>): PrReviewDigestItem => ({
  id: "rev-1",
  prUrl: "https://github.com/o/r/pull/7",
  prNumber: 7,
  repo: "o/r",
  state: PrReviewState.REVIEWING,
  verdict: null,
  origin: "manual",
  autoSubmitted: false,
  commentCount: 0,
  errorMessage: null,
  updatedAt: new Date().toISOString(),
  submittedAt: null,
  ...over,
});

const digest = (over: Partial<PrReviewDigest>): PrReviewDigest => ({
  needsYou: [],
  inFlight: [],
  recent: [],
  week: { posted: 0, autoPosted: 0, medianRunMinutes: null },
  ...over,
});

describe("PrReviewsPanel", () => {
  afterEach(() => cleanup());

  it("lists reviews in flight and those posted lately, with the week's counts", () => {
    render(
      <PrReviewsPanel
        digest={digest({
          inFlight: [
            review({ id: "a", prNumber: 1 }),
            review({ id: "b", prNumber: 2, state: PrReviewState.WAITING_CI }),
          ],
          recent: [
            review({
              id: "c",
              prNumber: 3,
              state: PrReviewState.SUBMITTED,
              verdict: "approve",
              autoSubmitted: true,
              submittedAt: new Date().toISOString(),
            }),
            review({
              id: "d",
              prNumber: 4,
              prUrl: "github.com/o/r/pull/4",
              state: PrReviewState.SUBMITTED,
              submittedAt: new Date().toISOString(),
            }),
          ],
          week: { posted: 12, autoPosted: 3, medianRunMinutes: 9 },
        })}
      />,
    );
    expect(screen.getByRole("link", { name: /o\/r#1.*reviewing/ })).toHaveAttribute(
      "href",
      "/reviews/a",
    );
    expect(screen.getByRole("link", { name: /o\/r#2.*waiting for CI/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /o\/r#3.*auto-posted.*approve/ })).toHaveAttribute(
      "href",
      "https://github.com/o/r/pull/7",
    );
    expect(screen.getByRole("link", { name: /o\/r#4/ })).toHaveAttribute("href", "/reviews/d");
    expect(
      screen.getByText("12 posted this week · 3 auto-posted · median 9 min a review"),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /All/ })).toHaveAttribute("href", "/reviews");
  });

  it("says so when no review is running or was posted today", () => {
    render(
      <PrReviewsPanel
        digest={digest({ week: { posted: 2, autoPosted: 0, medianRunMinutes: null } })}
      />,
    );
    expect(screen.getByText("No review running or posted today")).toBeInTheDocument();
    expect(screen.getByText("2 posted this week")).toBeInTheDocument();
  });

  it("renders nothing without a digest", () => {
    const { container } = render(<PrReviewsPanel digest={null} />);
    expect(container).toBeEmptyDOMElement();
  });
});
