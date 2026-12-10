import Link from "next/link";
import { AlertTriangle } from "lucide-react";

interface ClusterSnapshot {
  summary?: { totalNodes: number; readyNodes: number };
  pods?: Array<{ phase?: string; status?: string }>;
  repoPods?: Array<{ state?: string }>;
  events?: Array<{ type?: string; lastTimestamp?: string }>;
}

const FAILING_POD = /BackOff|Err|Fail|OOM|Unknown/;
// Finished pods linger as Job history or eviction leftovers long after the
// workload recovered.
const FINISHED = new Set(["Succeeded", "Failed"]);
// Warnings older than this have usually resolved themselves (a pod that
// couldn't schedule for a minute); the Cluster page keeps the full list.
const WARNING_WINDOW_MS = 10 * 60_000;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** What is wrong with the cluster right now, in words; empty when nothing is. */
export function clusterProblems(cluster: ClusterSnapshot | null, now = Date.now()): string[] {
  if (!cluster) return [];
  const problems: string[] = [];
  const { totalNodes = 0, readyNodes = 0 } = cluster.summary ?? {};
  if (readyNodes < totalNodes) {
    problems.push(plural(totalNodes - readyNodes, "node not ready", "nodes not ready"));
  }
  const failing = (cluster.pods ?? []).filter(
    (p) => !FINISHED.has(p.phase ?? "") && FAILING_POD.test(p.status ?? ""),
  ).length;
  if (failing > 0) problems.push(plural(failing, "pod failing", "pods failing"));
  const broken = (cluster.repoPods ?? []).filter((p) => p.state === "error").length;
  if (broken > 0) {
    problems.push(plural(broken, "repo pod needs recovery", "repo pods need recovery"));
  }
  const warnings = (cluster.events ?? []).filter(
    (e) =>
      e.type === "Warning" &&
      e.lastTimestamp != null &&
      now - Date.parse(e.lastTimestamp) < WARNING_WINDOW_MS,
  ).length;
  if (warnings > 0) problems.push(plural(warnings, "warning event", "warning events"));
  return problems;
}

/**
 * The Overview's word on the cluster: nothing while it is healthy, a link to
 * Insights › Cluster when something needs a look.
 */
export function ClusterHealth({ cluster, now }: { cluster: ClusterSnapshot | null; now?: number }) {
  const problems = clusterProblems(cluster, now);
  if (problems.length === 0) return null;
  return (
    <Link
      href="/cluster"
      className="flex items-center gap-2 rounded-xl border border-warning/30 bg-warning/[0.06] px-3 py-2 text-xs hover:border-warning/60 transition-colors"
    >
      <AlertTriangle className="w-3.5 h-3.5 text-warning shrink-0" />
      <span className="font-medium">Cluster:</span>
      <span className="text-text-muted truncate">{problems.join(" · ")}</span>
      <span className="ml-auto text-primary shrink-0">Details &rarr;</span>
    </Link>
  );
}
