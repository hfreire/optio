import { Suspense } from "react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getPrReview = vi.fn();
const listPrReviewRuns = vi.fn();
vi.mock("@/lib/api-client", () => ({
  api: {
    getPrReview: (...a: unknown[]) => getPrReview(...a),
    listPrReviewRuns: (...a: unknown[]) => listPrReviewRuns(...a),
    getPrStatus: async () => null,
    listPrReviewChat: async () => ({ messages: [] }),
  },
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/hooks/use-page-title", () => ({ usePageTitle: vi.fn() }));
vi.mock("@/hooks/use-pr-review-logs", () => ({ usePrReviewLogs: () => ({}) }));
vi.mock("@/components/log-viewer", () => ({ LogViewer: () => null }));
vi.mock("@/components/review-pipeline-timeline", () => ({ ReviewPipelineTimeline: () => null }));

import ReviewDetailPage from "./page";

const NOW = new Date("2026-12-04T10:00:00Z");
const ago = (min: number) => new Date(NOW.getTime() - min * 60_000).toISOString();

const review = (state: string) => ({
  id: "r1",
  prUrl: "https://github.com/acme/widgets/pull/7",
  prNumber: 7,
  repoOwner: "acme",
  repoName: "widgets",
  headSha: "abc1234",
  state,
  origin: "auto",
  createdAt: ago(30),
  updatedAt: ago(30),
});

async function open(state: string, runs: unknown[]) {
  getPrReview.mockResolvedValue({ review: review(state) });
  listPrReviewRuns.mockResolvedValue({ runs });
  const params = Promise.resolve({ id: "r1" });
  await act(async () => {
    render(
      <Suspense>
        <ReviewDetailPage params={params} />
      </Suspense>,
    );
  });
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("a running review", () => {
  it("says how long the latest run has been going and when it last did something", async () => {
    await open("reviewing", [
      { id: "b", startedAt: ago(6), lastActivityAt: ago(2) },
      { id: "a", startedAt: ago(500), lastActivityAt: ago(490) },
    ]);
    expect(screen.getByText(/Running for 6m/)).toBeTruthy();
    const time = screen.getByText("2m ago");
    expect(time.getAttribute("datetime")).toBe(ago(2));
    expect(time.getAttribute("title")).toBe(new Date(ago(2)).toLocaleString());
  });

  it("leaves out what the run hasn't recorded yet", async () => {
    await open("reviewing", [{ id: "a", startedAt: null, lastActivityAt: null }]);
    expect(screen.getByText(/Agent is reviewing the PR/)).toBeTruthy();
    expect(screen.queryByText(/Running for/)).toBeNull();
    expect(screen.queryByText(/last activity/i)).toBeNull();
  });

  it("shows neither while the review is queued", async () => {
    await open("queued", [{ id: "a", startedAt: ago(6), lastActivityAt: ago(2) }]);
    expect(screen.queryByText(/Running for/)).toBeNull();
    expect(screen.queryByText(/last activity/i)).toBeNull();
  });
});
