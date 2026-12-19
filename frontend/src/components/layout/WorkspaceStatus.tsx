import { useQuery } from "@tanstack/react-query";
import { Activity } from "lucide-react";
import { fetchHealthStatus, fetchOperationsHealthSummary, fetchReadyStatus } from "../../api";
import { apiConfiguration } from "../../api/config";
import { queryKeys } from "../../api/queryClient";

export type StreamStatus = "Sign-in required" | "Connecting" | "Reconnecting" | "Connected" | "Unavailable";

export function WorkspaceStatus({ role, stream }: { role?: string; stream: StreamStatus }) {
  const liveness = useQuery({
    queryKey: queryKeys.liveness,
    queryFn: ({ signal }) => fetchHealthStatus(signal),
    refetchInterval: 30_000,
    enabled: !apiConfiguration.problem,
  });
  const readiness = useQuery({
    queryKey: queryKeys.readiness,
    queryFn: ({ signal }) => fetchReadyStatus(signal),
    refetchInterval: 30_000,
    enabled: !apiConfiguration.problem,
  });
  const worker = useQuery({
    queryKey: queryKeys.operationsHealth,
    queryFn: ({ signal }) => fetchOperationsHealthSummary(signal),
    refetchInterval: 60_000,
    enabled: role === "admin" && liveness.data?.status === "HEALTHY" && !liveness.isError,
  });
  const api = liveness.isError ? "Unavailable" : liveness.data?.status === "HEALTHY" ? "Available" : "Checking";
  const dependency = (value?: string) =>
    readiness.isError ? "Unknown" : value === "UP" ? "Ready" : value === "DOWN" ? "Unavailable" : "Checking";
  const database = dependency(readiness.data?.checks.database);
  const broker = dependency(readiness.data?.checks.redis);
  const workerProbe = worker.data?.services.find((service) => service.name === "Celery Workers");
  const workers = role !== "admin" ? "Admin access required" : worker.isError ? "Unknown" :
    workerProbe?.status === "DISABLED" ? workerProbe.detail : workerProbe?.status === "OPERATIONAL" ? workerProbe.detail : workerProbe?.status === "UNAVAILABLE" ? "Unavailable" :
      workerProbe?.status === "DEGRADED" ? workerProbe.detail : "Checking";
  const synchronized = liveness.dataUpdatedAt
    ? new Intl.DateTimeFormat(undefined, { timeStyle: "short" }).format(liveness.dataUpdatedAt)
    : "Pending";
  const state = apiConfiguration.problem ? "Configuration required" : api === "Unavailable" ? "API unavailable" :
    api === "Checking" ? "Checking services" : database !== "Ready" || broker !== "Ready" || readiness.data?.checks.schema === "DOWN" ? "Degraded" : "Services ready";

  return (
    <details className="workspace-status">
      <summary aria-label={`System status: ${state}`}><Activity size={15} /> <span>{state}</span></summary>
      <div className="workspace-status__panel">
        {apiConfiguration.problem ? <p>{apiConfiguration.problem}</p> : (
          <dl>
            <div><dt>REST API</dt><dd>{api}</dd></div>
            <div><dt>PostgreSQL</dt><dd>{database}</dd></div>
            {readiness.data?.checks.schema && <div><dt>Database schema</dt><dd>{dependency(readiness.data.checks.schema)}</dd></div>}
            <div><dt>Redis broker</dt><dd>{broker}</dd></div>
            <div><dt>Workers</dt><dd>{workers}</dd></div>
            <div><dt>Order stream</dt><dd>{stream}</dd></div>
            <div><dt>Last API check passed</dt><dd>{synchronized}</dd></div>
          </dl>
        )}
      </div>
    </details>
  );
}
