/**
 * E2E: every kind of Claude Code run on a subscription token is sent through
 * the configured gateway, and a repo with its own base URL is left alone. The
 * fake runtime keeps each run's start script, which holds the run's env.
 */
import { randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Queue } from "bullmq";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getBullMQOptions } from "../src/services/redis-config.js";
import { storeSecret } from "../src/services/secret-service.js";
import { startApiServer, waitFor, type ApiServerHandle } from "../src/test-utils/e2e/api-server.js";

const GATEWAY = "http://gateway.test:4000";
const HEADERS = "x-litellm-api-key: Bearer sk-e2e";
const REPO = "https://github.com/e2e-org/gateway";
const OWN_URL_REPO = "https://github.com/e2e-org/own-base-url";

const runtimeDir = mkdtempSync(join(tmpdir(), "optio-e2e-gateway-"));
const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
let server: ApiServerHandle;
let reviews: Queue;
let socket: WebSocket | undefined;

async function post<T>(path: string, body: object): Promise<T> {
  const res = await fetch(`${server.baseUrl}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  expect(res.status, `${path}: ${text}`).toBeLessThan(300);
  return JSON.parse(text) as T;
}

/** The start script of the run whose prompt holds `marker`. */
function scriptOf(marker: string): Promise<string> {
  return waitFor(
    async () => {
      for (const run of readdirSync(join(runtimeDir, "runs"))) {
        try {
          const raw = readFileSync(join(runtimeDir, "runs", run, "tape.json"), "utf8");
          const tape = JSON.parse(raw) as { script: string; initialPrompt: string | null };
          if (tape.initialPrompt?.includes(marker)) return tape.script;
        } catch {
          // the run is still being written
        }
      }
      return null;
    },
    { timeoutMs: 60_000, label: `a run for ${marker}` },
  ).catch((err: unknown) => {
    throw new Error(`${String(err)}\n${server.logs().split("\n").slice(-40).join("\n")}`);
  });
}

async function startReview(repoUrl: string, marker: string): Promise<void> {
  const [repo] = await sql<Array<{ workspace_id: string | null }>>`
    SELECT workspace_id FROM repos WHERE repo_url = ${repoUrl}`;
  const [review] = await sql<Array<{ id: string }>>`
    INSERT INTO pr_reviews (pr_url, pr_number, repo_owner, repo_name, repo_url, head_sha, state, workspace_id)
    VALUES (${`${repoUrl}/pull/${marker}`}, 1, 'e2e-org', ${repoUrl.split("/").pop()!}, ${repoUrl}, 'deadbeef', 'reviewing', ${repo.workspace_id})
    RETURNING id`;
  const [run] = await sql<Array<{ id: string }>>`
    INSERT INTO pr_review_runs (pr_review_id, kind, state, prompt, metadata)
    VALUES (${review.id}, 'initial', 'queued', ${`Review ${marker}`}, '{}'::jsonb)
    RETURNING id`;
  await reviews.add("process-pr-review-run", { runId: run.id }, { jobId: run.id });
}

async function startTask(repoUrl: string, marker: string): Promise<void> {
  await post("/api/tasks", {
    title: marker,
    prompt: marker,
    repoUrl,
    agentType: "claude-code",
  });
}

beforeAll(async () => {
  server = await startApiServer({
    env: {
      OPTIO_FAKE_RUNTIME_DIR: runtimeDir,
      OPTIO_PR_WATCH_INTERVAL: "600000",
      OPTIO_TOKEN_VALIDATION_INTERVAL: "600000",
      OPTIO_CLAUDE_SUBSCRIPTION_BASE_URL: GATEWAY,
      OPTIO_CLAUDE_SUBSCRIPTION_HEADERS: HEADERS,
    },
  });
  reviews = new Queue("pr-review-runs", getBullMQOptions());
  // Not through the API: it would check the token against Anthropic.
  for (const [name, value] of [
    ["CLAUDE_AUTH_MODE", "oauth-token"],
    ["CLAUDE_CODE_OAUTH_TOKEN", "e2e-dummy-oauth"],
    ["GITHUB_TOKEN", "e2e-dummy-github"],
  ])
    await storeSecret(name, value);
  for (const repoUrl of [REPO, OWN_URL_REPO])
    await post("/api/repos", {
      repoUrl,
      fullName: repoUrl.replace("https://github.com/", ""),
      defaultBranch: "main",
    });
  const [repo] = await sql<Array<{ workspace_id: string | null }>>`
    SELECT workspace_id FROM repos WHERE repo_url = ${OWN_URL_REPO}`;
  // With auth disabled a task has no workspace; a review has its repo's.
  for (const workspaceId of [null, repo.workspace_id])
    await storeSecret("ANTHROPIC_BASE_URL", "http://own-gateway.test", OWN_URL_REPO, workspaceId);
}, 150_000);

afterAll(async () => {
  socket?.close();
  await reviews?.close();
  await server?.stop();
  await sql.end();
  rmSync(runtimeDir, { recursive: true, force: true });
});

const starters: Array<[string, (marker: string) => Promise<void>]> = [
  ["Repo Task", (marker) => startTask(REPO, marker)],
  ["PR review", (marker) => startReview(REPO, marker)],
  [
    "Job",
    async (marker) => {
      const { workflow } = await post<{ workflow: { id: string } }>("/api/jobs", {
        name: marker,
        promptTemplate: marker,
        agentRuntime: "claude-code",
      });
      await post(`/api/jobs/${workflow.id}/runs`, {});
    },
  ],
  [
    "persistent agent",
    async (marker) => {
      await post("/api/persistent-agents", {
        slug: marker,
        name: marker,
        initialPrompt: marker,
        agentRuntime: "claude-code",
      });
    },
  ],
  [
    "session chat",
    async (marker) => {
      let ready = false;
      socket = new WebSocket(`${server.baseUrl.replace("http", "ws")}/ws/optio/chat`);
      socket.addEventListener("message", (event) => {
        ready ||= (JSON.parse(String(event.data)) as { type: string }).type === "status";
      });
      await waitFor(async () => ready || null, { label: "chat ready" });
      socket.send(JSON.stringify({ type: "message", content: marker, requestId: randomUUID() }));
    },
  ],
];

describe("Claude subscription gateway", () => {
  it.each(starters)(
    "sends a %s through the gateway",
    async (kind, start) => {
      const marker = `via-gateway-${kind.toLowerCase().replace(/ /g, "-")}`;
      await start(marker);
      const script = await scriptOf(marker);
      expect(script).toContain(`export ANTHROPIC_BASE_URL='${GATEWAY}'`);
      expect(script).toContain(`export ANTHROPIC_CUSTOM_HEADERS='${HEADERS}'`);
    },
    90_000,
  );

  it.each([
    ["Repo Task", startTask],
    ["PR review", startReview],
  ])(
    "leaves a %s alone when its repo has its own base URL",
    async (kind, start) => {
      const marker = `own-url-${kind.toLowerCase().replace(/ /g, "-")}`;
      await start(OWN_URL_REPO, marker);
      expect(await scriptOf(marker)).not.toContain(GATEWAY);
    },
    90_000,
  );

  it.each(starters)(
    "sends a %s through a gateway that holds the token",
    async (kind, start) => {
      await storeSecret("CLAUDE_AUTH_MODE", "api-key");
      await storeSecret("ANTHROPIC_API_KEY", "held-by-gateway");
      const marker = `held-token-${kind.toLowerCase().replace(/ /g, "-")}`;
      await start(marker);
      const script = await scriptOf(marker);
      expect(script).toContain(`export ANTHROPIC_BASE_URL='${GATEWAY}'`);
      expect(script).toContain(`export ANTHROPIC_CUSTOM_HEADERS='${HEADERS}'`);
      expect(script).not.toContain("e2e-dummy-oauth");
    },
    90_000,
  );
});
