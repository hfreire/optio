import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { ClusterHealth, clusterProblems } from "./cluster-health";

const NOW = Date.parse("2026-12-10T12:00:00.000Z");
const minutesAgo = (m: number) => new Date(NOW - m * 60_000).toISOString();

const healthy = {
  summary: { totalNodes: 2, readyNodes: 2 },
  pods: [
    { phase: "Running", status: "Running" },
    { phase: "Succeeded", status: "Completed" },
    { phase: "Pending", status: "ContainerCreating" },
    { phase: "Failed", status: "Error" },
    { phase: "Failed", status: "Evicted" },
  ],
  repoPods: [{ state: "ready" }, { state: "provisioning" }],
  events: [
    { type: "Normal", lastTimestamp: minutesAgo(1) },
    { type: "Warning", lastTimestamp: minutesAgo(30) },
  ],
};

describe("clusterProblems", () => {
  it("finds none in a healthy cluster", () => {
    expect(clusterProblems(healthy, NOW)).toEqual([]);
    expect(clusterProblems(null, NOW)).toEqual([]);
  });

  it("names unready nodes, failing pods, repo pods in error and fresh warnings", () => {
    expect(
      clusterProblems(
        {
          summary: { totalNodes: 3, readyNodes: 2 },
          pods: [
            { status: "Running" },
            { status: "CrashLoopBackOff" },
            { status: "ImagePullBackOff" },
            { phase: "Running", status: "Error" },
          ],
          repoPods: [{ state: "error" }, { state: "ready" }],
          events: [
            { type: "Warning", lastTimestamp: minutesAgo(2) },
            { type: "Warning", lastTimestamp: minutesAgo(30) },
          ],
        },
        NOW,
      ),
    ).toEqual([
      "1 node not ready",
      "3 pods failing",
      "1 repo pod needs recovery",
      "1 warning event",
    ]);
  });
});

describe("ClusterHealth", () => {
  afterEach(() => cleanup());

  it("renders nothing while the cluster is healthy", () => {
    const { container } = render(<ClusterHealth cluster={healthy} now={NOW} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("links the problems to the Cluster page", () => {
    render(
      <ClusterHealth cluster={{ ...healthy, pods: [{ status: "CrashLoopBackOff" }] }} now={NOW} />,
    );
    expect(screen.getByRole("link", { name: /Cluster: 1 pod failing/ })).toHaveAttribute(
      "href",
      "/cluster",
    );
  });
});
