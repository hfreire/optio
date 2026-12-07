// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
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
    launchReason: null,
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

describe("Pull request history", () => {
  it("shows a finished run's type, result, duration and cost, linked to its review", async () => {
    listRecentReviewRuns.mockResolvedValue({
      repos: [],
      runs: [
        run({
          kind: "rereview",
          launchReason: "new_commits",
          verdict: "request_changes",
          costUsd: "1.2345",
        }),
      ],
    });
    render(<ReviewHistoryPage />);
    const row = await screen.findByTestId("review-run");
    const title = within(row).getByRole("link", { name: "fix: retry uploads" });
    expect(title.getAttribute("href")).toBe("/reviews/rev-1");
    expect(
      within(row).getByRole("link", { name: "Open pull request #7" }).getAttribute("href"),
    ).toBe("https://github.com/acme/web/pull/7");
    for (const text of [
      "#7",
      "acme/web",
      "Re-review",
      "New commits",
      "Changes requested",
      "8m",
      "$1.23",
      "1h ago",
    ])
      expect(within(row).getByText(text)).toBeTruthy();
  });

  it("shows how long a running review has been going and its last activity", async () => {
    listRecentReviewRuns.mockResolvedValue({
      repos: [],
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
      repos: [],
      runs: [run({ state: "failed", startedAt: null, errorMessage: "No pod" })],
    });
    render(<ReviewHistoryPage />);
    const row = await screen.findByTestId("review-run");
    expect(within(row).getByText("Failed")).toBeTruthy();
    expect(within(row).queryByText("8m")).toBeNull();
  });

  it("names a run by its PR number when the title is unknown", async () => {
    listRecentReviewRuns.mockResolvedValue({ repos: [], runs: [run({ prTitle: null })] });
    render(<ReviewHistoryPage />);
    expect(await screen.findByRole("link", { name: "Pull request #7" })).toBeTruthy();
  });

  it("links to a PR whose URL was saved without a scheme", async () => {
    listRecentReviewRuns.mockResolvedValue({
      repos: [],
      runs: [run({ prUrl: "github.com/acme/web/pull/7" })],
    });
    render(<ReviewHistoryPage />);
    const link = await screen.findByRole("link", { name: "Open pull request #7" });
    expect(link.getAttribute("href")).toBe("https://github.com/acme/web/pull/7");
  });

  it("loads more when there may be older runs", async () => {
    listRecentReviewRuns.mockResolvedValue({
      repos: [],
      runs: Array.from({ length: 50 }, (_, i) => run({ id: `run-${i}` })),
    });
    render(<ReviewHistoryPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Show more" }));
    expect(listRecentReviewRuns).toHaveBeenLastCalledWith({ limit: 100 });
  });

  it("narrows to one repo, starting again from the newest runs", async () => {
    const repos = ["api", "web"].map((name) => ({
      repoUrl: `https://github.com/acme/${name}`,
      fullName: `acme/${name}`,
    }));
    listRecentReviewRuns.mockImplementation(async ({ repoUrl }: { repoUrl?: string }) => ({
      repos,
      runs: repoUrl
        ? [run({ id: "api", prTitle: "feat: add search", repoName: "api" })]
        : Array.from({ length: 50 }, (_, i) => run({ id: `run-${i}` })),
    }));
    render(<ReviewHistoryPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Show more" }));
    fireEvent.click(screen.getByText("acme/api", { selector: "button, button *" }));
    expect(await screen.findByRole("link", { name: "feat: add search" })).toBeTruthy();
    expect(screen.getAllByTestId("review-run")).toHaveLength(1);
    expect(listRecentReviewRuns).toHaveBeenLastCalledWith({
      limit: 50,
      repoUrl: "https://github.com/acme/api",
    });
  });

  it("searches all past reviews, starting again from the newest", async () => {
    listRecentReviewRuns.mockImplementation(async ({ search }: { search?: string }) => ({
      repos: [],
      runs: search ? [] : Array.from({ length: 50 }, (_, i) => run({ id: `run-${i}` })),
    }));
    render(<ReviewHistoryPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Show more" }));
    fireEvent.change(screen.getByLabelText("Filter pull requests"), {
      target: { value: "#843 " },
    });
    expect(await screen.findByText("No reviews match.", {}, { timeout: 4000 })).toBeTruthy();
    expect(listRecentReviewRuns).toHaveBeenLastCalledWith({ limit: 50, search: "#843" });
  });

  it("copies a PR's title", async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    listRecentReviewRuns.mockResolvedValue({ repos: [], runs: [run({})] });
    render(<ReviewHistoryPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Copy title" }));
    expect(writeText).toHaveBeenCalledWith("fix: retry uploads");
    expect(await screen.findByRole("button", { name: "Copied" })).toBeTruthy();
    vi.unstubAllGlobals();
  });

  it("reloads the list when Refresh is clicked", async () => {
    listRecentReviewRuns.mockResolvedValueOnce({ repos: [], runs: [run({})] });
    render(<ReviewHistoryPage />);
    await screen.findByTestId("review-run");
    listRecentReviewRuns.mockResolvedValueOnce({
      repos: [],
      runs: [run({ id: "run-2", prTitle: "feat: dark mode" })],
    });
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(await screen.findByText("feat: dark mode")).toBeTruthy();
    expect(listRecentReviewRuns).toHaveBeenCalledTimes(2);
  });

  it("shows a response that arrives after the next poll has started", async () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date", "setInterval", "clearInterval"] });
    let answerFirst: (value: unknown) => void = () => {};
    listRecentReviewRuns
      .mockReturnValueOnce(new Promise((resolve) => (answerFirst = resolve)))
      .mockReturnValue(new Promise(() => {}));
    render(<ReviewHistoryPage />);
    act(() => vi.advanceTimersByTime(15_000));
    expect(listRecentReviewRuns).toHaveBeenCalledTimes(2);
    await act(async () => answerFirst({ repos: [], runs: [run({})] }));
    expect(screen.getByTestId("review-run")).toBeTruthy();
  });

  it("keeps a newer answer when an older request answers late", async () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date", "setInterval", "clearInterval"] });
    let answerFirst: (value: unknown) => void = () => {};
    listRecentReviewRuns
      .mockReturnValueOnce(new Promise((resolve) => (answerFirst = resolve)))
      .mockResolvedValueOnce({ repos: [], runs: [run({ prTitle: "fresh" })] });
    render(<ReviewHistoryPage />);
    await act(async () => vi.advanceTimersByTime(15_000));
    expect(screen.getByText("fresh")).toBeTruthy();
    await act(async () => answerFirst({ repos: [], runs: [run({ prTitle: "stale" })] }));
    expect(screen.queryByText("stale")).toBeNull();
    expect(screen.getByText("fresh")).toBeTruthy();
  });

  it("ignores a late failure from an older request", async () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date", "setInterval", "clearInterval"] });
    let failFirst: (reason: Error) => void = () => {};
    listRecentReviewRuns
      .mockReturnValueOnce(new Promise((_, reject) => (failFirst = reject)))
      .mockResolvedValueOnce({ repos: [], runs: [run({ prTitle: "fresh" })] });
    render(<ReviewHistoryPage />);
    await act(async () => vi.advanceTimersByTime(15_000));
    await act(async () => failFirst(new Error("Server is down")));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("fresh")).toBeTruthy();
  });

  it("ignores a refresh that answers after the repo filter changed", async () => {
    const repos = ["api", "web"].map((name) => ({
      repoUrl: `https://github.com/acme/${name}`,
      fullName: `acme/${name}`,
    }));
    let answerRefresh: (value: unknown) => void = () => {};
    let answerFilter: (value: unknown) => void = () => {};
    listRecentReviewRuns
      .mockResolvedValueOnce({ repos, runs: [run({})] })
      .mockReturnValueOnce(new Promise((resolve) => (answerRefresh = resolve)))
      .mockReturnValueOnce(new Promise((resolve) => (answerFilter = resolve)));
    render(<ReviewHistoryPage />);
    await screen.findByTestId("review-run");
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    fireEvent.click(screen.getByText("acme/api", { selector: "button, button *" }));
    await act(async () => answerRefresh({ repos, runs: [run({ prTitle: "stale" })] }));
    expect(screen.queryByText("stale")).toBeNull();
    await act(async () =>
      answerFilter({
        repos,
        runs: [run({ id: "api", prTitle: "feat: add search", repoName: "api" })],
      }),
    );
    expect(screen.getAllByTestId("review-run")).toHaveLength(1);
    expect(screen.getByRole("link", { name: "feat: add search" })).toBeTruthy();
  });

  it("says so when the list cannot be loaded", async () => {
    listRecentReviewRuns.mockRejectedValue(new Error("Server is down"));
    render(<ReviewHistoryPage />);
    expect((await screen.findByRole("alert")).textContent).toContain("Server is down");
  });
});
