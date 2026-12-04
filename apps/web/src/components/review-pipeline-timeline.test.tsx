import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReviewPipelineTimeline } from "./review-pipeline-timeline";

const NOW = new Date("2026-12-04T10:00:00Z");
const ago = (min: number) => new Date(NOW.getTime() - min * 60_000).toISOString();
const show = (state: string, runs: unknown[]) =>
  render(
    <ReviewPipelineTimeline
      review={{ state, createdAt: ago(3000), updatedAt: ago(1) }}
      runs={runs}
    />,
  );

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const first = { kind: "initial", state: "completed", startedAt: ago(1500), completedAt: ago(1492) };

describe("the reviewing stage's duration", () => {
  it("is the latest run's, not the time since the first run", () => {
    show("ready", [
      { kind: "rereview", state: "completed", startedAt: ago(20), completedAt: ago(13) },
      first,
    ]);
    expect(screen.getByText("7m")).toBeTruthy();
  });

  it("ignores chat turns", () => {
    show("ready", [
      { kind: "chat", state: "completed", startedAt: ago(3), completedAt: ago(2) },
      first,
    ]);
    expect(screen.getByText("8m")).toBeTruthy();
  });
});
