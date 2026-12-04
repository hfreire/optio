import { describe, expect, it } from "vitest";
import { repoLabel } from "./pod-isolation.js";

describe("repoLabel", () => {
  it("is the same for every spelling of a repo URL", () => {
    expect(repoLabel("git@github.com:Org/Repo.git", "ws")).toBe(
      repoLabel("https://github.com/org/repo", "ws"),
    );
  });

  it("differs between repos", () => {
    expect(repoLabel("https://github.com/org/a", "ws")).not.toBe(
      repoLabel("https://github.com/org/b", "ws"),
    );
  });

  it("differs between workspaces that register the same repo", () => {
    const url = "https://github.com/org/repo";
    expect(repoLabel(url, "ws-a")).not.toBe(repoLabel(url, "ws-b"));
    expect(repoLabel(url, null)).not.toBe(repoLabel(url, "ws-a"));
  });

  it("is a valid label value", () => {
    expect(repoLabel("https://github.com/org/repo", null)).toMatch(/^[a-f0-9]{1,63}$/);
  });
});
