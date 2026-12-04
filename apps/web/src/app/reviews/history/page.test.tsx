// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { PrReviewRunSummary } from "@/lib/api-client";

const listRecentReviewRuns = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api-client", () => ({ api: { listRecentReviewRuns } }));

import ReviewHistoryPage from "./page";

const NOW = new Date("2026-12-04T12:00:00Z");
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();

function run(overrides: Partial<PrReviewRunSummary>): PrReviewRunSummary {
  return {
    id: "run-1",
    prReviewId: "rev-1",
    prNumber: 7,
    prTitle: "fix: retry uploads",
    prUrl: "https://github.com/acme/web/pull/7",
    repoOwner: "acme",
    repoName: "web",
    kind: "initial",
    state: "completed",
    verdict: null,
    costUsd: null,
    errorMessage: null,
    createdAt: ago(60),
    startedAt: ago(60),
    completedAt: ago(52),
    lastActivityAt: ago(52),
    ...overrides,
  };
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  listRecentReviewRuns.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("Review history", () => {
  it("shows a finished run's type, result, duration and cost, linked to its review", async () => {
    listRecentReviewRuns.mockResolvedValue({
      runs: [run({ kind: "rereview", verdict: "request_changes", costUsd: "1.2345" })],
    });
    render(<ReviewHistoryPage />);
    const row = await screen.findByTestId("review-run");
    const title = within(row).getByRole("link", { name: "fix: retry uploads" });
    expect(title.getAttribute("href")).toBe("/reviews/rev-1");
    expect(within(row).getByRole("link", { name: "Open #7 on GitHub" }).getAttribute("href")).toBe(
      "https://github.com/acme/web/pull/7",
    );
    for (const text of [
      "#7",
      "acme/web",
      "Re-review",
      "Changes requested",
      "8m",
      "$1.23",
      "1h ago",
    ])
      expect(within(row).getByText(text)).toBeTruthy();
  });

  it("shows how long a running review has been going and its last activity", async () => {
    listRecentReviewRuns.mockResolvedValue({
      runs: [
        run({ state: "running", startedAt: ago(6), completedAt: null, lastActivityAt: ago(2) }),
      ],
    });
    render(<ReviewHistoryPage />);
    const row = await screen.findByTestId("review-run");
    expect(within(row).getByText("6m")).toBeTruthy();
    expect(within(row).getByText("Last activity 2m ago")).toBeTruthy();
  });

  it("leaves the duration out for a run that never started", async () => {
    listRecentReviewRuns.mockResolvedValue({
      runs: [run({ state: "failed", startedAt: null, errorMessage: "No pod" })],
    });
    render(<ReviewHistoryPage />);
    const row = await screen.findByTestId("review-run");
    expect(within(row).getByText("Failed")).toBeTruthy();
    expect(within(row).queryByText("8m")).toBeNull();
  });

  it("names a run by its PR number when the title is unknown", async () => {
    listRecentReviewRuns.mockResolvedValue({ runs: [run({ prTitle: null })] });
    render(<ReviewHistoryPage />);
    expect(await screen.findByRole("link", { name: "Pull request #7" })).toBeTruthy();
  });

  it("loads more when there may be older runs", async () => {
    listRecentReviewRuns.mockResolvedValue({
      runs: Array.from({ length: 50 }, (_, i) => run({ id: `run-${i}` })),
    });
    render(<ReviewHistoryPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Show more" }));
    expect(listRecentReviewRuns).toHaveBeenLastCalledWith({ limit: 100 });
  });

  it("says so when the list cannot be loaded", async () => {
    listRecentReviewRuns.mockRejectedValue(new Error("Server is down"));
    render(<ReviewHistoryPage />);
    expect((await screen.findByRole("alert")).textContent).toContain("Server is down");
  });
});
