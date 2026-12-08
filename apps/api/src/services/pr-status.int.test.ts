/** `getPrStatus` against a stubbed platform. */
import { describe, expect, it, vi } from "vitest";

const platform = {
  getPullRequest: vi.fn(),
  getCIChecks: vi.fn(async () => [{ status: "completed", conclusion: "success" }]),
  getReviews: vi.fn(async () => [{ state: "APPROVED" }]),
};

vi.mock("./git-token-service.js", () => ({
  getGitPlatformForRepo: vi.fn(async () => ({ platform, ri: {} })),
}));

const { getPrStatus } = await import("./pr-review-service.js");

describe("getPrStatus", () => {
  it("reads the reviews while the pull request is still being read", async () => {
    let release!: (v: {
      headSha: string;
      mergeable: boolean;
      merged: boolean;
      state: string;
    }) => void;
    platform.getPullRequest.mockReturnValueOnce(new Promise((r) => (release = r)));

    const status = getPrStatus("https://github.com/acme/app/pull/7");
    await vi.waitFor(() => expect(platform.getReviews).toHaveBeenCalledTimes(1));
    release({ headSha: "h1", mergeable: true, merged: false, state: "open" });

    expect(await status).toEqual({
      checksStatus: "passing",
      reviewStatus: "approved",
      mergeable: true,
      prState: "open",
      headSha: "h1",
    });
    expect(platform.getCIChecks).toHaveBeenCalledWith({}, "h1");
  });
});
