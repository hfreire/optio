import { describe, it, expect, vi, beforeEach } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildRouteTestApp } from "../test-utils/build-route-test-app.js";

// ─── Mocks ───

const mockListMcpServers = vi.fn();
const mockGetMcpServer = vi.fn();
const mockCreateMcpServer = vi.fn();
const mockUpdateMcpServer = vi.fn();
const mockDeleteMcpServer = vi.fn();
const mockGetMcpServersForTask = vi.fn();

vi.mock("../services/mcp-server-service.js", () => ({
  listMcpServers: (...args: unknown[]) => mockListMcpServers(...args),
  getMcpServer: (...args: unknown[]) => mockGetMcpServer(...args),
  createMcpServer: (...args: unknown[]) => mockCreateMcpServer(...args),
  updateMcpServer: (...args: unknown[]) => mockUpdateMcpServer(...args),
  deleteMcpServer: (...args: unknown[]) => mockDeleteMcpServer(...args),
  getMcpServersForTask: (...args: unknown[]) => mockGetMcpServersForTask(...args),
}));

const mockGetRepo = vi.fn();
vi.mock("../services/repo-service.js", () => ({
  getRepo: (...args: unknown[]) => mockGetRepo(...args),
}));

const mockLogAction = vi.fn().mockResolvedValue(undefined);
vi.mock("../services/optio-action-service.js", () => ({
  logAction: (...args: unknown[]) => mockLogAction(...args),
}));

import { mcpServerRoutes } from "./mcp-servers.js";

// ─── Helpers ───

async function buildTestApp(): Promise<FastifyInstance> {
  return buildRouteTestApp(mcpServerRoutes);
}

describe("GET /api/mcp-servers", () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    vi.clearAllMocks();
    app = await buildTestApp();
  });

  it("lists MCP servers", async () => {
    mockListMcpServers.mockResolvedValue([{ id: "mcp-1", name: "puppeteer" }]);

    const res = await app.inject({ method: "GET", url: "/api/mcp-servers" });

    expect(res.statusCode).toBe(200);
    expect(res.json().servers).toHaveLength(1);
    expect(mockListMcpServers).toHaveBeenCalledWith(undefined, "ws-1", {
      userId: "user-1",
      workspaceId: "ws-1",
      isAdmin: true,
    });
  });
});

describe("GET /api/mcp-servers/:id", () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    vi.clearAllMocks();
    app = await buildTestApp();
  });

  it("returns 404 for MCP server from another workspace", async () => {
    mockGetMcpServer.mockResolvedValue({ id: "mcp-1", workspaceId: "ws-other" });

    const res = await app.inject({ method: "GET", url: "/api/mcp-servers/mcp-1" });

    expect(res.statusCode).toBe(404);
  });

  it("returns MCP server from own workspace", async () => {
    mockGetMcpServer.mockResolvedValue({ id: "mcp-1", workspaceId: "ws-1", name: "test" });

    const res = await app.inject({ method: "GET", url: "/api/mcp-servers/mcp-1" });

    expect(res.statusCode).toBe(200);
  });
});

describe("POST /api/mcp-servers", () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    vi.clearAllMocks();
    app = await buildTestApp();
  });

  it("creates an MCP server", async () => {
    mockCreateMcpServer.mockResolvedValue({ id: "mcp-1", name: "puppeteer" });

    const res = await app.inject({
      method: "POST",
      url: "/api/mcp-servers",
      payload: { name: "puppeteer", command: "npx @anthropic-ai/mcp-puppeteer" },
    });

    expect(res.statusCode).toBe(201);
    expect(mockCreateMcpServer).toHaveBeenCalledWith(
      expect.objectContaining({ name: "puppeteer", command: "npx @anthropic-ai/mcp-puppeteer" }),
      "ws-1",
    );
  });

  it("rejects missing command (Zod throws)", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/mcp-servers",
      payload: { name: "puppeteer" },
    });

    expect(res.statusCode).toBe(400);
  });

  it("creates an HTTP MCP server", async () => {
    mockCreateMcpServer.mockResolvedValue({ id: "mcp-2", name: "remote" });

    const res = await app.inject({
      method: "POST",
      url: "/api/mcp-servers",
      payload: {
        name: "remote",
        url: "http://mcp-hindsight-handoff-remote-proxy.ai:8080/mcp",
        headers: { Authorization: "Bearer ${{TOKEN}}" },
      },
    });

    expect(res.statusCode).toBe(201);
    expect(mockCreateMcpServer).toHaveBeenCalledWith(
      expect.objectContaining({
        url: "http://mcp-hindsight-handoff-remote-proxy.ai:8080/mcp",
        headers: { Authorization: "Bearer ${{TOKEN}}" },
      }),
      "ws-1",
    );
  });

  it.each([
    ["both command and url", { command: "npx", url: "http://x/mcp" }],
    ["a non-http url", { url: "ftp://x/mcp" }],
    ["a malformed url", { url: "not a url" }],
    ["stdio fields on an HTTP server", { url: "http://x/mcp", args: ["a"] }],
    ["headers on a stdio server", { command: "npx", headers: { A: "b" } }],
  ])("rejects %s", async (_label, extra) => {
    const res = await app.inject({
      method: "POST",
      url: "/api/mcp-servers",
      payload: { name: "bad", ...extra },
    });

    expect(res.statusCode).toBe(400);
    expect(mockCreateMcpServer).not.toHaveBeenCalled();
  });
});

describe("PATCH /api/mcp-servers/:id", () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    vi.clearAllMocks();
    app = await buildTestApp();
  });

  it("updates an MCP server", async () => {
    mockGetMcpServer.mockResolvedValue({ id: "mcp-1", workspaceId: "ws-1" });
    mockUpdateMcpServer.mockResolvedValue({ id: "mcp-1", enabled: false });

    const res = await app.inject({
      method: "PATCH",
      url: "/api/mcp-servers/mcp-1",
      payload: { enabled: false },
    });

    expect(res.statusCode).toBe(200);
  });

  it("updates an HTTP server's url and headers", async () => {
    mockGetMcpServer.mockResolvedValue({ id: "mcp-2", workspaceId: "ws-1", url: "http://a/mcp" });
    mockUpdateMcpServer.mockResolvedValue({ id: "mcp-2" });

    const res = await app.inject({
      method: "PATCH",
      url: "/api/mcp-servers/mcp-2",
      payload: { url: "https://b/mcp", headers: { A: "b" } },
    });

    expect(res.statusCode).toBe(200);
    expect(mockUpdateMcpServer).toHaveBeenCalledWith("mcp-2", {
      url: "https://b/mcp",
      headers: { A: "b" },
    });
  });

  it("logs header and env names, never their values", async () => {
    mockGetMcpServer.mockResolvedValue({ id: "mcp-2", workspaceId: "ws-1", url: "http://a/mcp" });
    mockUpdateMcpServer.mockResolvedValue({ id: "mcp-2" });

    await app.inject({
      method: "PATCH",
      url: "/api/mcp-servers/mcp-2",
      payload: { headers: { Authorization: "Bearer s3cret" } },
    });

    const { params } = mockLogAction.mock.calls[0][0];
    expect(JSON.stringify(params)).not.toContain("s3cret");
    expect(params).toMatchObject({ mcpServerId: "mcp-2", headers: ["Authorization"] });
  });

  it.each([
    [
      "a url on a stdio server",
      { id: "m", workspaceId: "ws-1", command: "npx" },
      { url: "http://x/mcp" },
    ],
    [
      "a command on an HTTP server",
      { id: "m", workspaceId: "ws-1", url: "http://a/mcp" },
      { command: "npx" },
    ],
    ["a non-http url", { id: "m", workspaceId: "ws-1", url: "http://a/mcp" }, { url: "file:///x" }],
  ])("rejects %s", async (_label, existing, payload) => {
    mockGetMcpServer.mockResolvedValue(existing);

    const res = await app.inject({ method: "PATCH", url: "/api/mcp-servers/m", payload });

    expect(res.statusCode).toBe(400);
    expect(mockUpdateMcpServer).not.toHaveBeenCalled();
  });

  it("returns 404 for MCP server from another workspace", async () => {
    mockGetMcpServer.mockResolvedValue({ id: "mcp-1", workspaceId: "ws-other" });

    const res = await app.inject({
      method: "PATCH",
      url: "/api/mcp-servers/mcp-1",
      payload: { enabled: false },
    });

    expect(res.statusCode).toBe(404);
  });

  it("returns 404 for nonexistent server", async () => {
    mockGetMcpServer.mockResolvedValue(null);

    const res = await app.inject({
      method: "PATCH",
      url: "/api/mcp-servers/nonexistent",
      payload: { enabled: false },
    });

    expect(res.statusCode).toBe(404);
  });
});

describe("DELETE /api/mcp-servers/:id", () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    vi.clearAllMocks();
    app = await buildTestApp();
  });

  it("deletes an MCP server", async () => {
    mockGetMcpServer.mockResolvedValue({ id: "mcp-1", workspaceId: "ws-1" });
    mockDeleteMcpServer.mockResolvedValue(undefined);

    const res = await app.inject({ method: "DELETE", url: "/api/mcp-servers/mcp-1" });

    expect(res.statusCode).toBe(204);
  });

  it("returns 404 for nonexistent server", async () => {
    mockGetMcpServer.mockResolvedValue(null);

    const res = await app.inject({ method: "DELETE", url: "/api/mcp-servers/nonexistent" });

    expect(res.statusCode).toBe(404);
  });
});

describe("GET /api/repos/:id/mcp-servers", () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    vi.clearAllMocks();
    app = await buildTestApp();
  });

  it("returns MCP servers for a repo", async () => {
    mockGetRepo.mockResolvedValue({ id: "repo-1", repoUrl: "https://github.com/org/repo" });
    mockGetMcpServersForTask.mockResolvedValue([{ id: "mcp-1" }]);

    const res = await app.inject({ method: "GET", url: "/api/repos/repo-1/mcp-servers" });

    expect(res.statusCode).toBe(200);
    expect(res.json().servers).toHaveLength(1);
    expect(mockGetMcpServersForTask).toHaveBeenCalledWith(
      "https://github.com/org/repo",
      "ws-1",
      "user-1",
    );
  });

  it("returns 404 for nonexistent repo", async () => {
    mockGetRepo.mockResolvedValue(null);

    const res = await app.inject({ method: "GET", url: "/api/repos/nonexistent/mcp-servers" });

    expect(res.statusCode).toBe(404);
  });
});
