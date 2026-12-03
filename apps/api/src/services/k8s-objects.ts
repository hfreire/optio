import {
  ApiException,
  CoreV1Api,
  KubeConfig,
  KubernetesObjectApi,
  PatchStrategy,
  type KubernetesObject,
} from "@kubernetes/client-node";

let clients: { objects: KubernetesObjectApi; core: CoreV1Api } | undefined;

function k8s() {
  if (!clients) {
    const kc = new KubeConfig();
    kc.loadFromDefault();
    clients = { objects: KubernetesObjectApi.makeApiClient(kc), core: kc.makeApiClient(CoreV1Api) };
  }
  return clients;
}

/** An object addressed by kind and name, as a read or delete needs it. */
export type NamedObject = KubernetesObject & {
  apiVersion: string;
  kind: string;
  metadata: { name: string; namespace: string };
};

const hasStatus = (err: unknown, code: number) => err instanceof ApiException && err.code === code;

/** Creates the object unless one by that name exists; reports whether it created it. */
export async function createIfMissing(obj: NamedObject): Promise<boolean> {
  // Read first: admission (e.g. an exhausted ResourceQuota) refuses a create
  // with 403 before the API server would answer 409 for an existing object.
  try {
    await k8s().objects.read(obj);
    return false;
  } catch (err) {
    if (!hasStatus(err, 404)) throw err;
  }
  try {
    await k8s().objects.create(obj);
    return true;
  } catch (err) {
    if (hasStatus(err, 409)) return false;
    throw err;
  }
}

/** Creates the object, or merge-patches the existing one in place. */
export async function createOrPatch(obj: KubernetesObject): Promise<void> {
  try {
    await k8s().objects.create(obj);
  } catch (err) {
    if (!hasStatus(err, 409)) throw err;
    await k8s().objects.patch(
      obj,
      undefined,
      undefined,
      "optio",
      undefined,
      PatchStrategy.MergePatch,
    );
  }
}

/** Deletes the object; one that is already gone counts as deleted. */
export async function deleteIfExists(obj: NamedObject): Promise<void> {
  try {
    await k8s().objects.delete(obj);
  } catch (err) {
    if (!hasStatus(err, 404)) throw err;
  }
}

/** Adds labels to the object, keeping the ones it has. */
export async function addLabels(obj: NamedObject, labels: Record<string, string>): Promise<void> {
  const { name, namespace } = obj.metadata;
  await k8s().objects.patch(
    { apiVersion: obj.apiVersion, kind: obj.kind, metadata: { name, namespace, labels } },
    undefined,
    undefined,
    "optio",
    undefined,
    PatchStrategy.MergePatch,
  );
}

/** Names of the namespace's PersistentVolumeClaims that match a label selector. */
export async function listPvcNames(namespace: string, labelSelector: string): Promise<string[]> {
  const list = await k8s().core.listNamespacedPersistentVolumeClaim({ namespace, labelSelector });
  return list.items.flatMap((pvc) => (pvc.metadata?.name ? [pvc.metadata.name] : []));
}
