import { beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, string>();
const redis = {
  get: vi.fn(async (k: string) => store.get(k) ?? null),
  set: vi.fn(async (k: string, v: string) => {
    store.set(k, v);
    return "OK";
  }),
};
vi.mock("./event-bus.js", () => ({ getRedisClient: () => redis }));

const getOwnGitHubToken = vi.fn();
vi.mock("./github-token-service.js", () => ({
  getOwnGitHubToken: (...a: unknown[]) => getOwnGitHubToken(...a),
}));
const retrieveSecret = vi.fn();
vi.mock("./secret-service.js", () => ({
  retrieveSecret: (...a: unknown[]) => retrieveSecret(...a),
}));
vi.mock("../logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

let row: { reviewTeams: string[] | null } | undefined;
const updates: Array<Record<string, unknown>> = [];
vi.mock("../db/client.js", () => ({
  db: {
    select: () => ({ from: () => ({ where: async () => (row ? [row] : []) }) }),
    update: () => ({
      set: (v: Record<string, unknown>) => {
        updates.push(v);
        return { where: async () => undefined };
      },
    }),
  },
}));

const {
  ReviewTeamsError,
  listUserTeams,
  getReviewTeams,
  setReviewTeams,
  viewerTeams,
  parseReviewTeams,
  getReviewTeamsState,
} = await import("./review-teams-service.js");

const gh = (org: string, slug: string, name = slug) => ({
  slug,
  name,
  organization: { login: org },
});
const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);
const page = (teams: unknown[], status = 200) =>
  new Response(JSON.stringify(teams), { status, headers: { "content-type": "application/json" } });

beforeEach(() => {
  vi.clearAllMocks();
  fetchMock.mockReset();
  store.clear();
  updates.length = 0;
  row = { reviewTeams: null };
  getOwnGitHubToken.mockResolvedValue("ghu_own");
  retrieveSecret.mockRejectedValue(new Error("Secret not found: GITHUB_TOKEN (scope: user)"));
});

describe("listUserTeams", () => {
  it("lists the user's teams as org/slug with their own token", async () => {
    fetchMock.mockResolvedValueOnce(page([gh("FeverEnergy", "int", "Integrations")]));
    expect(await listUserTeams("u1")).toEqual([
      { slug: "feverenergy/int", name: "Integrations", org: "FeverEnergy" },
    ]);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain("https://api.github.com/user/teams?per_page=100&page=1");
    expect(init.headers.Authorization).toBe("Bearer ghu_own");
  });

  it("follows pages until one comes back short", async () => {
    const full = Array.from({ length: 100 }, (_, i) => gh("acme", `t${i}`));
    fetchMock.mockResolvedValueOnce(page(full)).mockResolvedValueOnce(page([gh("acme", "last")]));
    const teams = await listUserTeams("u1");
    expect(teams).toHaveLength(101);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1][0])).toContain("page=2");
  });

  it("caches per user for an hour", async () => {
    fetchMock.mockImplementation(async () => page([gh("acme", "int")]));
    await listUserTeams("u1");
    await listUserTeams("u1");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(redis.set).toHaveBeenCalledWith(
      expect.stringContaining("u1"),
      expect.any(String),
      "EX",
      3600,
    );
    await listUserTeams("u2");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("falls back to the user's private GITHUB_TOKEN without a GitHub sign-in", async () => {
    getOwnGitHubToken.mockResolvedValue(null);
    retrieveSecret.mockResolvedValue("ghp_private");
    fetchMock.mockResolvedValueOnce(page([gh("acme", "int")]));
    expect(await listUserTeams("u1")).toHaveLength(1);
    expect(retrieveSecret).toHaveBeenCalledWith("GITHUB_TOKEN", "user", undefined, "u1");
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe("Bearer ghp_private");
  });

  it("prefers the GitHub sign-in token over the private GITHUB_TOKEN", async () => {
    retrieveSecret.mockResolvedValue("ghp_private");
    fetchMock.mockResolvedValueOnce(page([]));
    await listUserTeams("u1");
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe("Bearer ghu_own");
  });

  it("refuses without a token of the user's own, never using a shared one", async () => {
    getOwnGitHubToken.mockResolvedValue(null);
    await expect(listUserTeams("u1")).rejects.toMatchObject({
      name: "ReviewTeamsError",
      reason: "no_own_token",
      message: expect.stringContaining("private GITHUB_TOKEN"),
    });
    expect(retrieveSecret).toHaveBeenCalledTimes(1);
    expect(retrieveSecret.mock.calls[0][1]).toBe("user");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports an unreadable private GITHUB_TOKEN as a GitHub error", async () => {
    getOwnGitHubToken.mockResolvedValue(null);
    retrieveSecret.mockRejectedValue(new Error("Unsupported state or unable to authenticate data"));
    await expect(listUserTeams("u1")).rejects.toMatchObject({ reason: "github_error" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports a failed token refresh as a GitHub error", async () => {
    getOwnGitHubToken.mockRejectedValue(new Error("refresh token revoked"));
    await expect(listUserTeams("u1")).rejects.toMatchObject({ reason: "github_error" });
  });

  it("reports a GitHub failure and does not cache it", async () => {
    fetchMock.mockImplementation(async () => page([], 403));
    await expect(listUserTeams("u1")).rejects.toMatchObject({ reason: "github_error" });
    await expect(listUserTeams("u1")).rejects.toBeInstanceOf(ReviewTeamsError);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(store.size).toBe(0);
  });
});

describe("review team setting", () => {
  it("defaults to none", async () => {
    expect(await getReviewTeams("u1")).toEqual([]);
  });

  it("saves lowercase, de-duplicated org/slug", async () => {
    expect(await setReviewTeams("u1", ["FeverEnergy/Int", "feverenergy/int", "acme/ops"])).toEqual([
      "feverenergy/int",
      "acme/ops",
    ]);
    expect(updates[0]).toMatchObject({ reviewTeams: ["feverenergy/int", "acme/ops"] });
  });

  it("stores null when cleared and rejects anything that is not org/slug", async () => {
    await setReviewTeams("u1", []);
    expect(updates[0]).toMatchObject({ reviewTeams: null });
    expect(() => parseReviewTeams(["int"])).toThrow(ReviewTeamsError);
    expect(() => parseReviewTeams(["a/b/c"])).toThrow(/org\/slug/);
  });
});

describe("viewerTeams", () => {
  it("is empty by default without asking GitHub", async () => {
    expect(await viewerTeams("u1")).toEqual([]);
    expect(getOwnGitHubToken).not.toHaveBeenCalled();
  });

  it("counts only ticked teams the user is still in", async () => {
    row = { reviewTeams: ["feverenergy/int", "feverenergy/left"] };
    fetchMock.mockResolvedValueOnce(page([gh("FeverEnergy", "int"), gh("FeverEnergy", "other")]));
    expect(await viewerTeams("u1")).toEqual(["feverenergy/int"]);
  });

  it("is empty when the teams cannot be listed", async () => {
    row = { reviewTeams: ["feverenergy/int"] };
    getOwnGitHubToken.mockResolvedValue(null);
    expect(await viewerTeams("u1")).toEqual([]);
  });

  it("is empty for nobody", async () => {
    expect(await viewerTeams(null)).toEqual([]);
  });
});

describe("getReviewTeamsState", () => {
  it("lists the teams with what is ticked", async () => {
    row = { reviewTeams: ["acme/int"] };
    fetchMock.mockImplementation(async () => page([gh("acme", "int", "Integrations")]));
    expect(await getReviewTeamsState("u1")).toEqual({
      teams: [{ slug: "acme/int", name: "Integrations", org: "acme" }],
      selected: ["acme/int"],
      unavailable: null,
    });
  });

  it("says why the teams can't be listed instead of throwing", async () => {
    getOwnGitHubToken.mockResolvedValue(null);
    expect(await getReviewTeamsState("u1")).toEqual({
      teams: [],
      selected: [],
      unavailable: { reason: "no_own_token", message: expect.stringContaining("GitHub") },
    });
  });
});
