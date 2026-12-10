import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

vi.mock("@/hooks/use-page-title", () => ({ usePageTitle: vi.fn() }));
vi.mock("@/lib/api-client", () => ({ api: { getClusterOverview: vi.fn() } }));

import { api } from "@/lib/api-client";
import ClusterPage from "./page";

const overview = (metricsAvailable: boolean) => ({
  metricsAvailable,
  nodes: [{ name: "n1", ready: true }],
  pods: [],
  events: [],
  services: [],
  repoPods: [],
  summary: { totalNodes: 1, readyNodes: 1, totalPods: 0, runningPods: 0, agentPods: 0 },
});

describe("ClusterPage", () => {
  afterEach(() => cleanup());

  it("hints at metrics-server in the Nodes panel when it is missing", async () => {
    vi.mocked(api.getClusterOverview).mockResolvedValue(overview(false) as never);
    render(<ClusterPage />);
    expect(await screen.findByText(/metrics-server not detected/)).toBeInTheDocument();
  });

  it("drops the hint once metrics-server reports", async () => {
    vi.mocked(api.getClusterOverview).mockResolvedValue(overview(true) as never);
    render(<ClusterPage />);
    await screen.findByText("n1");
    expect(screen.queryByText(/metrics-server not detected/)).not.toBeInTheDocument();
  });
});
