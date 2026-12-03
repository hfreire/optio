import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../db/client.js", () => ({
  db: {
    select: vi.fn(),
    insert: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  },
}));

vi.mock("../db/schema.js", () => ({
  repoSharedDirectories: {
    id: "repo_shared_directories.id",
    repoId: "repo_shared_directories.repo_id",
    workspaceId: "repo_shared_directories.workspace_id",
    name: "repo_shared_directories.name",
    sizeGi: "repo_shared_directories.size_gi",
    scope: "repo_shared_directories.scope",
    mountLocation: "repo_shared_directories.mount_location",
    mountSubPath: "repo_shared_directories.mount_sub_path",
    createdAt: "repo_shared_directories.created_at",
  },
  repos: {
    id: "repos.id",
    repoUrl: "repos.repo_url",
  },
  agentPods: {
    id: "agent_pods.id",
    pool: "agent_pods.pool",
    poolKey: "agent_pods.pool_key",
    state: "agent_pods.state",
    cachePvcName: "agent_pods.cache_pvc_name",
    cachePvcState: "agent_pods.cache_pvc_state",
  },
}));

vi.mock("../logger.js", () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

const k8sObjects = vi.hoisted(() => ({
  createIfMissing: vi.fn(async () => true),
  deleteIfExists: vi.fn(async () => undefined),
  listPvcNames: vi.fn(async () => [] as string[]),
  addLabels: vi.fn(async () => undefined),
}));
vi.mock("./k8s-objects.js", () => k8sObjects);

const podPool = vi.hoisted(() => ({ listPods: vi.fn(async () => [] as unknown[]) }));
vi.mock("./agent-pod-pool.js", () => podPool);

const runtime = vi.hoisted(() => ({ exec: vi.fn() }));
vi.mock("./container-service.js", () => ({ getRuntime: () => runtime }));

import { PassThrough, Readable } from "node:stream";
import { db } from "../db/client.js";
import { logger } from "../logger.js";
import { repoLabel } from "./pod-isolation.js";
import {
  POD_COMMAND_TIMEOUT_MS,
  PodCommandError,
  cleanupCachePvcsForRepo,
  cleanupHomePvcsForRepo,
  clearSharedDirectory,
  ensureCachePvcForPod,
  getSharedDirectoryUsage,
  listSharedDirectories,
  createSharedDirectory,
  deleteSharedDirectory,
  getSharedDirectory,
  updateSharedDirectory,
  getMountPath,
  validateSharedDirectoryInput,
} from "./shared-directory-service.js";

describe("shared-directory-service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("listSharedDirectories", () => {
    it("lists all shared directories for a repo", async () => {
      const dirs = [
        {
          id: "sd-1",
          repoId: "r-1",
          name: "npm-cache",
          mountLocation: "home",
          mountSubPath: ".npm",
          sizeGi: 10,
        },
      ];
      (db.select as any) = vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue(dirs),
        }),
      });

      const result = await listSharedDirectories("r-1");
      expect(result).toHaveLength(1);
      expect(result[0].name).toBe("npm-cache");
    });

    it("returns empty array when no directories exist", async () => {
      (db.select as any) = vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue([]),
        }),
      });

      const result = await listSharedDirectories("r-1");
      expect(result).toHaveLength(0);
    });
  });

  describe("getSharedDirectory", () => {
    it("returns directory when found", async () => {
      const dir = { id: "sd-1", name: "npm-cache" };
      (db.select as any) = vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue([dir]),
        }),
      });

      const result = await getSharedDirectory("sd-1");
      expect(result).toMatchObject(dir);
    });

    it("returns null when not found", async () => {
      (db.select as any) = vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue([]),
        }),
      });

      const result = await getSharedDirectory("nonexistent");
      expect(result).toBeNull();
    });
  });

  describe("createSharedDirectory", () => {
    it("creates a shared directory", async () => {
      const input = {
        repoId: "r-1",
        name: "npm-cache",
        mountLocation: "home" as const,
        mountSubPath: ".npm",
        sizeGi: 10,
      };
      const created = { id: "sd-1", ...input, scope: "per-pod" };

      (db.select as any) = vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue([]),
        }),
      });

      (db.insert as any) = vi.fn().mockReturnValue({
        values: vi.fn().mockReturnValue({
          returning: vi.fn().mockResolvedValue([created]),
        }),
      });

      const result = await createSharedDirectory(input);
      expect(result).toMatchObject({ id: "sd-1", name: "npm-cache" });
    });

    it("validates total size cap", async () => {
      // Existing dirs take up 195Gi total
      const existingDirs = [
        { id: "sd-1", repoId: "r-1", sizeGi: 100 },
        { id: "sd-2", repoId: "r-1", sizeGi: 95 },
      ];
      (db.select as any) = vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue(existingDirs),
        }),
      });

      await expect(
        createSharedDirectory({
          repoId: "r-1",
          name: "big-cache",
          mountLocation: "home",
          mountSubPath: ".big",
          sizeGi: 10,
        }),
      ).rejects.toThrow("total cache size");
    });
  });

  describe("deleteSharedDirectory", () => {
    it("deletes a shared directory", async () => {
      (db.delete as any) = vi.fn().mockReturnValue({
        where: vi.fn().mockResolvedValue(undefined),
      });

      await deleteSharedDirectory("sd-1");
      expect(db.delete).toHaveBeenCalled();
    });
  });

  describe("updateSharedDirectory", () => {
    it("updates directory fields", async () => {
      const updated = { id: "sd-1", description: "Updated description" };
      (db.update as any) = vi.fn().mockReturnValue({
        set: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            returning: vi.fn().mockResolvedValue([updated]),
          }),
        }),
      });

      const result = await updateSharedDirectory("sd-1", {
        description: "Updated description",
      });
      expect(result).toMatchObject({ description: "Updated description" });
    });

    it("returns null when not found", async () => {
      (db.update as any) = vi.fn().mockReturnValue({
        set: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            returning: vi.fn().mockResolvedValue([]),
          }),
        }),
      });

      const result = await updateSharedDirectory("nonexistent", {
        description: "test",
      });
      expect(result).toBeNull();
    });
  });

  describe("getMountPath", () => {
    it("generates workspace mount path", () => {
      expect(getMountPath("workspace", ".optio-cache/node-modules")).toBe(
        "/workspace/.optio-cache/node-modules",
      );
    });

    it("generates home mount path", () => {
      expect(getMountPath("home", ".npm")).toBe("/home/agent/.npm");
    });

    it("handles nested home paths", () => {
      expect(getMountPath("home", ".cache/huggingface")).toBe("/home/agent/.cache/huggingface");
    });
  });

  describe("validateSharedDirectoryInput", () => {
    it("accepts valid input", () => {
      const result = validateSharedDirectoryInput({
        name: "npm-cache",
        mountLocation: "home",
        mountSubPath: ".npm",
        sizeGi: 10,
      });
      expect(result).toBeNull();
    });

    it("rejects invalid name format", () => {
      const result = validateSharedDirectoryInput({
        name: "INVALID_NAME!",
        mountLocation: "home",
        mountSubPath: ".npm",
        sizeGi: 10,
      });
      expect(result).toContain("name");
    });

    it("rejects path traversal in mountSubPath", () => {
      const result = validateSharedDirectoryInput({
        name: "sneaky",
        mountLocation: "home",
        mountSubPath: "../etc/passwd",
        sizeGi: 10,
      });
      expect(result).toContain("path traversal");
    });

    it("rejects absolute mountSubPath", () => {
      const result = validateSharedDirectoryInput({
        name: "sneaky",
        mountLocation: "home",
        mountSubPath: "/etc/passwd",
        sizeGi: 10,
      });
      expect(result).toContain("must not start with /");
    });

    it("rejects size over max", () => {
      const result = validateSharedDirectoryInput({
        name: "big",
        mountLocation: "home",
        mountSubPath: ".big",
        sizeGi: 200,
      });
      expect(result).toContain("100");
    });

    it("rejects size under 1", () => {
      const result = validateSharedDirectoryInput({
        name: "tiny",
        mountLocation: "home",
        mountSubPath: ".tiny",
        sizeGi: 0,
      });
      expect(result).toContain("1");
    });

    it("rejects per-repo scope in v1", () => {
      const result = validateSharedDirectoryInput({
        name: "cache",
        mountLocation: "home",
        mountSubPath: ".cache",
        sizeGi: 10,
        scope: "per-repo",
      });
      expect(result).toContain("per-pod");
    });

    it("rejects invalid mount location", () => {
      const result = validateSharedDirectoryInput({
        name: "cache",
        mountLocation: "invalid",
        mountSubPath: ".cache",
        sizeGi: 10,
      });
      expect(result).toContain("mount location");
    });
  });
});

const REPO = "https://github.com/o/r";
const dir = {
  id: "d1",
  name: "npm",
  sizeGi: 2,
  workspaceId: null,
  mountLocation: "home",
  mountSubPath: ".npm",
} as never;
const readyPod = { podName: "optio-repo-r-0", podId: "uid-1", state: "ready", workspaceId: null };

const exited = (code: number) => `\noptio-exit:${code}\n`;

function execPrints(stdout: string) {
  const close = vi.fn();
  runtime.exec.mockResolvedValueOnce({ stdout: Readable.from([stdout]), close });
  return close;
}

describe("shared directory cluster operations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.OPTIO_NAMESPACE = "optio";
  });

  it("creates a cache PVC sized for all shared directories", async () => {
    const result = await ensureCachePvcForPod(
      REPO,
      0,
      [dir, { ...(dir as object), name: "pip" } as never],
      undefined,
      "ws-1",
    );
    expect(k8sObjects.createIfMissing).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "PersistentVolumeClaim",
        metadata: expect.objectContaining({
          name: result!.pvcName,
          labels: {
            "managed-by": "optio",
            "optio.type": "cache-pvc",
            "optio.repo": repoLabel(REPO, "ws-1"),
          },
        }),
        spec: expect.objectContaining({ resources: { requests: { storage: "4Gi" } } }),
      }),
    );
  });

  it("returns null when the cache PVC cannot be created", async () => {
    k8sObjects.createIfMissing.mockRejectedValueOnce(new Error("forbidden"));
    expect(await ensureCachePvcForPod(REPO, 0, [dir])).toBeNull();
  });

  it("labels an existing cache PVC with its repo", async () => {
    k8sObjects.createIfMissing.mockResolvedValueOnce(false);
    k8sObjects.addLabels.mockRejectedValueOnce(new Error("forbidden"));

    const result = await ensureCachePvcForPod(REPO, 0, [dir], undefined, "ws-1");

    expect(result).not.toBeNull();
    expect(k8sObjects.addLabels).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: expect.objectContaining({ name: result!.pvcName }) }),
      { "optio.repo": repoLabel(REPO, "ws-1") },
    );
  });

  it("clears a directory without putting its path in a shell script", async () => {
    podPool.listPods.mockResolvedValueOnce([readyPod]);
    const close = execPrints(exited(0));
    vi.mocked(db.update).mockReturnValue({
      set: () => ({ where: vi.fn().mockResolvedValue(undefined) }),
    } as never);

    await clearSharedDirectory(dir, REPO);

    const [handle, cmd] = runtime.exec.mock.calls[0];
    expect(handle).toEqual({ id: "uid-1", name: "optio-repo-r-0" });
    expect(cmd.slice(0, 2)).toEqual(["sh", "-c"]);
    expect(cmd[2]).not.toContain(".npm");
    expect(cmd.at(-1)).toBe(getMountPath("home", ".npm"));
    expect(close).toHaveBeenCalled();
    expect(vi.mocked(logger.info)).toHaveBeenCalledWith(
      expect.anything(),
      "Cleared shared directory",
    );
  });

  it("reports a clear that never ran in the pod as failed", async () => {
    podPool.listPods.mockResolvedValueOnce([readyPod]);
    execPrints("");
    vi.mocked(db.update).mockReturnValue({
      set: () => ({ where: vi.fn().mockResolvedValue(undefined) }),
    } as never);

    await clearSharedDirectory(dir, REPO);

    expect(vi.mocked(logger.info)).not.toHaveBeenCalled();
    expect(vi.mocked(logger.warn)).toHaveBeenCalledWith(
      expect.objectContaining({ err: expect.any(PodCommandError) }),
      "Failed to clear shared directory in pod",
    );
  });

  it("gives up on a command whose connection never ends", async () => {
    vi.useFakeTimers();
    try {
      podPool.listPods.mockResolvedValueOnce([readyPod]);
      const stdout = new PassThrough();
      runtime.exec.mockResolvedValueOnce({ stdout, close: () => stdout.end() });

      const usage = getSharedDirectoryUsage(dir, REPO);
      await vi.advanceTimersByTimeAsync(POD_COMMAND_TIMEOUT_MS);

      expect(await usage).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("reads a directory's disk usage", async () => {
    podPool.listPods.mockResolvedValueOnce([readyPod]);
    execPrints(`1.2G\t/home/agent/.npm\n${exited(0)}`);
    expect(await getSharedDirectoryUsage(dir, REPO)).toBe("1.2G");
    const cmd = runtime.exec.mock.calls[0][1];
    expect(cmd[2]).not.toContain(".npm");
    expect(cmd.at(-1)).toBe(getMountPath("home", ".npm"));
  });

  it("reports no usage when du fails", async () => {
    podPool.listPods.mockResolvedValueOnce([readyPod]);
    execPrints(`1.2G\t/home/agent/.npm\n${exited(1)}`);
    expect(await getSharedDirectoryUsage(dir, REPO)).toBeNull();
  });

  it.each([
    [cleanupCachePvcsForRepo, "optio.type=cache-pvc"],
    [cleanupHomePvcsForRepo, "optio.type in (home-pvc,workspace-pvc)"],
  ])("deletes the PVCs labelled with the repo", async (cleanup, typeSelector) => {
    k8sObjects.listPvcNames.mockResolvedValueOnce([
      "home-optio-repo-abc-0",
      "workspace-optio-repo-abc-0",
    ]);

    await cleanup(REPO, "ws-1");

    expect(k8sObjects.listPvcNames).toHaveBeenCalledWith(
      "optio",
      `optio.repo=${repoLabel(REPO, "ws-1")},${typeSelector}`,
    );
    for (const name of ["home-optio-repo-abc-0", "workspace-optio-repo-abc-0"]) {
      expect(k8sObjects.deleteIfExists).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "PersistentVolumeClaim",
          metadata: { name, namespace: "optio" },
        }),
      );
    }
  });
});
