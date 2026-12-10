import { describe, it, expect } from "vitest";
import * as dashboardExports from "./index.js";

describe("removed dashboard panels", () => {
  it("should not export FailureInsights", () => {
    expect("FailureInsights" in dashboardExports).toBe(false);
  });

  it("should not export PerformanceSummary", () => {
    expect("PerformanceSummary" in dashboardExports).toBe(false);
  });

  it("leaves pods, events and cluster stats to the Cluster page", () => {
    expect("PodsList" in dashboardExports).toBe(false);
    expect("ClusterSummary" in dashboardExports).toBe(false);
  });
});
