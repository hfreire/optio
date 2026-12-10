import { isOfflineUi } from "@/lib/offline-ui";

/** Why node CPU and memory usage is missing: the cluster has no metrics-server. */
export function MetricsServerHint() {
  return (
    <div className="text-xs text-text-muted/50 text-center py-3">
      metrics-server not detected — CPU and memory usage unavailable.
      <br />
      <span className="text-[10px]">
        {isOfflineUi() ? (
          "Install metrics-server from your registry mirror to see them."
        ) : (
          <>
            Install with: kubectl apply -f
            https://github.com/kubernetes-sigs/metrics-server/releases/latest/download/components.yaml
          </>
        )}
      </span>
    </div>
  );
}
