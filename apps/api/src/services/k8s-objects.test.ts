import { beforeEach, describe, expect, it, vi } from "vitest";

const objects = { create: vi.fn(), delete: vi.fn(), read: vi.fn(), patch: vi.fn() };
const core = { listNamespacedPersistentVolumeClaim: vi.fn() };

vi.mock("@kubernetes/client-node", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@kubernetes/client-node")>();
  return {
    ...actual,
    KubeConfig: class {
      loadFromDefault() {}
      makeApiClient() {
        return core;
      }
    },
    KubernetesObjectApi: { makeApiClient: () => objects },
  };
});

const { ApiException, PatchStrategy } = await import("@kubernetes/client-node");
const { addLabels, createIfMissing, createOrPatch, deleteIfExists, listPvcNames } =
  await import("./k8s-objects.js");

const configMap = {
  apiVersion: "v1",
  kind: "ConfigMap",
  metadata: { name: "envoy-config-p", namespace: "optio" },
};
const apiError = (code: number) => new ApiException(code, `HTTP ${code}`, {}, {});

beforeEach(() => {
  vi.resetAllMocks();
  objects.create.mockResolvedValue({});
  objects.delete.mockResolvedValue({});
  objects.read.mockRejectedValue(apiError(404));
  objects.patch.mockResolvedValue({});
});

describe("createOrPatch", () => {
  it("creates an object that does not exist", async () => {
    await createOrPatch(configMap);
    expect(objects.create).toHaveBeenCalledWith(configMap);
    expect(objects.patch).not.toHaveBeenCalled();
  });

  it("patches an object that already exists in place, never deleting it", async () => {
    objects.create.mockRejectedValueOnce(apiError(409));
    await createOrPatch(configMap);
    expect(objects.patch).toHaveBeenCalledWith(
      configMap,
      undefined,
      undefined,
      "optio",
      undefined,
      PatchStrategy.MergePatch,
    );
    expect(objects.delete).not.toHaveBeenCalled();
  });

  it("rethrows any other refusal", async () => {
    objects.create.mockRejectedValueOnce(apiError(403));
    await expect(createOrPatch(configMap)).rejects.toThrow("HTTP 403");
  });
});

describe("createIfMissing", () => {
  it("leaves an object that exists alone, even when a create would be refused", async () => {
    objects.read.mockResolvedValueOnce(configMap);
    objects.create.mockRejectedValueOnce(apiError(403));
    expect(await createIfMissing(configMap)).toBe(false);
    expect(objects.create).not.toHaveBeenCalled();
  });

  it("creates an object that does not exist", async () => {
    expect(await createIfMissing(configMap)).toBe(true);
    expect(objects.create).toHaveBeenCalledWith(configMap);
  });

  it("reports false when another caller created it first", async () => {
    objects.create.mockRejectedValueOnce(apiError(409));
    expect(await createIfMissing(configMap)).toBe(false);
  });

  it("rethrows a failed read", async () => {
    objects.read.mockRejectedValueOnce(apiError(403));
    await expect(createIfMissing(configMap)).rejects.toThrow("HTTP 403");
  });
});

describe("deleteIfExists", () => {
  it("treats an object that is already gone as deleted", async () => {
    objects.delete.mockRejectedValueOnce(apiError(404));
    await expect(deleteIfExists(configMap)).resolves.toBeUndefined();
  });

  it("rethrows any other refusal", async () => {
    objects.delete.mockRejectedValueOnce(apiError(403));
    await expect(deleteIfExists(configMap)).rejects.toThrow("HTTP 403");
  });
});

describe("listPvcNames", () => {
  it("lists the namespace's PVC names for a label selector", async () => {
    core.listNamespacedPersistentVolumeClaim.mockResolvedValue({
      items: [{ metadata: { name: "a" } }, { metadata: { name: "b" } }, { metadata: {} }],
    });
    expect(await listPvcNames("optio", "optio.type=cache-pvc")).toEqual(["a", "b"]);
    expect(core.listNamespacedPersistentVolumeClaim).toHaveBeenCalledWith({
      namespace: "optio",
      labelSelector: "optio.type=cache-pvc",
    });
  });
});

describe("addLabels", () => {
  it("merge-patches only the labels", async () => {
    await addLabels(
      {
        apiVersion: "v1",
        kind: "PersistentVolumeClaim",
        metadata: { name: "p", namespace: "ns", labels: { "optio.type": "home-pvc" } },
        spec: { resources: { requests: { storage: "5Gi" } } },
      } as Parameters<typeof addLabels>[0],
      { "optio.repo": "abc" },
    );
    expect(objects.patch).toHaveBeenCalledWith(
      {
        apiVersion: "v1",
        kind: "PersistentVolumeClaim",
        metadata: { name: "p", namespace: "ns", labels: { "optio.repo": "abc" } },
      },
      undefined,
      undefined,
      "optio",
      undefined,
      PatchStrategy.MergePatch,
    );
  });
});
