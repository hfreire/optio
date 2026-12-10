import { eq } from "drizzle-orm";
import { db } from "../db/client.js";
import { users } from "../db/schema.js";
import { logger } from "../logger.js";
import { getRedisClient } from "./event-bus.js";
import { getOwnGitHubToken } from "./github-token-service.js";
import { retrieveSecret } from "./secret-service.js";

const TEAMS_CACHE_TTL_SECS = 60 * 60;
const PAGE_SIZE = 100;
const MAX_PAGES = 10;
const TEAM_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._-]*$/;

export type ReviewTeamsFailure = "no_own_token" | "github_error" | "invalid_team";

export class ReviewTeamsError extends Error {
  constructor(
    readonly reason: ReviewTeamsFailure,
    message: string,
  ) {
    super(message);
    this.name = "ReviewTeamsError";
  }
}

export interface GitHubTeam {
  /** `org/slug`, lowercase: what the setting and PR facts are compared by. */
  slug: string;
  name: string;
  org: string;
}

interface GitHubTeamResponse {
  slug: string;
  name: string;
  organization: { login: string };
}

const cacheKey = (userId: string) => `optio:github-teams:${userId}`;

async function readCache(userId: string): Promise<GitHubTeam[] | null> {
  try {
    const raw = await getRedisClient().get(cacheKey(userId));
    return raw ? (JSON.parse(raw) as GitHubTeam[]) : null;
  } catch (err) {
    logger.debug({ err }, "review teams: cache read failed");
    return null;
  }
}

async function writeCache(userId: string, teams: GitHubTeam[]): Promise<void> {
  try {
    await getRedisClient().set(cacheKey(userId), JSON.stringify(teams), "EX", TEAMS_CACHE_TTL_SECS);
  } catch (err) {
    logger.debug({ err }, "review teams: cache write failed");
  }
}

async function fetchTeams(token: string): Promise<GitHubTeam[]> {
  const teams: GitHubTeam[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const res = await fetch(
      `https://api.github.com/user/teams?per_page=${PAGE_SIZE}&page=${page}`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/vnd.github+json",
          "User-Agent": "Optio",
        },
      },
    );
    if (!res.ok) {
      throw new ReviewTeamsError("github_error", `GitHub refused the team list (${res.status})`);
    }
    const body = (await res.json()) as GitHubTeamResponse[];
    for (const t of body) {
      teams.push({
        slug: `${t.organization.login}/${t.slug}`.toLowerCase(),
        name: t.name,
        org: t.organization.login,
      });
    }
    if (body.length < PAGE_SIZE) break;
  }
  return teams;
}

async function privateGitHubToken(userId: string): Promise<string | null> {
  try {
    return await retrieveSecret("GITHUB_TOKEN", "user", undefined, userId);
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("Secret not found")) return null;
    logger.warn({ userId, err }, "Could not read the user's private GITHUB_TOKEN to list teams");
    throw new ReviewTeamsError("github_error", "Couldn't read your private GITHUB_TOKEN");
  }
}

/**
 * The user's GitHub teams, cached for an hour. Read only with a token of
 * their own (GitHub sign-in, else a private GITHUB_TOKEN): `/user/teams`
 * answers for the token's owner, so a shared token would list someone else's.
 */
export async function listUserTeams(userId: string): Promise<GitHubTeam[]> {
  const cached = await readCache(userId);
  if (cached) return cached;
  const signInToken = await getOwnGitHubToken(userId).catch((err: unknown) => {
    logger.warn({ userId, err }, "Could not refresh the user's GitHub token to list teams");
    throw new ReviewTeamsError(
      "github_error",
      "Couldn't refresh your GitHub sign-in to list teams",
    );
  });
  const token = signInToken ?? (await privateGitHubToken(userId));
  if (!token) {
    throw new ReviewTeamsError(
      "no_own_token",
      "Sign in with GitHub, or add a private GITHUB_TOKEN with read:org, to list your teams",
    );
  }
  let teams: GitHubTeam[];
  try {
    teams = await fetchTeams(token);
  } catch (err) {
    if (err instanceof ReviewTeamsError) throw err;
    throw new ReviewTeamsError("github_error", "Couldn't reach GitHub to list your teams");
  }
  await writeCache(userId, teams);
  return teams;
}

export function parseReviewTeams(input: string[]): string[] {
  const bad = input.find((t) => !TEAM_RE.test(t));
  if (bad !== undefined) {
    throw new ReviewTeamsError("invalid_team", `"${bad}" isn't a team in org/slug form`);
  }
  return [...new Set(input.map((t) => t.toLowerCase()))];
}

export async function getReviewTeams(userId: string): Promise<string[]> {
  const [u] = await db
    .select({ reviewTeams: users.reviewTeams })
    .from(users)
    .where(eq(users.id, userId));
  return u?.reviewTeams ?? [];
}

export async function setReviewTeams(userId: string, input: string[]): Promise<string[]> {
  const teams = parseReviewTeams(input);
  await db
    .update(users)
    .set({ reviewTeams: teams.length > 0 ? teams : null, updatedAt: new Date() })
    .where(eq(users.id, userId));
  return teams;
}

/** The ticked teams the user is still in; none when the list can't be read. */
export async function viewerTeams(userId: string | null): Promise<string[]> {
  if (!userId) return [];
  const selected = await getReviewTeams(userId);
  if (selected.length === 0) return [];
  try {
    const current = new Set((await listUserTeams(userId)).map((t) => t.slug));
    return selected.filter((t) => current.has(t));
  } catch (err) {
    if (!(err instanceof ReviewTeamsError)) throw err;
    return [];
  }
}

export interface ReviewTeamsState {
  teams: GitHubTeam[];
  selected: string[];
  unavailable: { reason: ReviewTeamsFailure; message: string } | null;
}

export async function getReviewTeamsState(userId: string): Promise<ReviewTeamsState> {
  const selected = await getReviewTeams(userId);
  try {
    return { teams: await listUserTeams(userId), selected, unavailable: null };
  } catch (err) {
    if (!(err instanceof ReviewTeamsError)) throw err;
    return {
      teams: [],
      selected,
      unavailable: { reason: err.reason, message: err.message },
    };
  }
}
