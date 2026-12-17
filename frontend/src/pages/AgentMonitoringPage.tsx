import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Bot, RefreshCw } from "lucide-react";
import { ApiError, fetchAgentsInfo, fetchAgentsTelemetry, fetchOrderDetails } from "../api";
import { queryKeys } from "../api/queryClient";
import { FulfillmentCanvas } from "../components/FulfillmentCanvas";
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  PageHeader,
  SectionHeader,
  Skeleton,
  StatusBadge,
} from "../components/ui";

interface AgentsMetaResponse {
  framework: string;
  framework_version: string;
  agents: Array<{
    name: string;
    id: string;
    description: string;
    role: string;
    tools: Array<{ name: string; description: string }>;
  }>;
}

interface AgentMonitoringPageProps {
  onViewOrder?: (orderId: string) => void;
  onRequireAuth?: () => void;
}

export const AgentMonitoringPage: React.FC<AgentMonitoringPageProps> = ({
  onViewOrder,
  onRequireAuth,
}) => {
  const [orderId, setOrderId] = useState("");
  const [step, setStep] = useState<number | null>(null);
  const { data: meta } = useQuery({
    queryKey: ["agents", "info"],
    queryFn: ({ signal }) => fetchAgentsInfo(signal) as Promise<AgentsMetaResponse>,
    staleTime: 60_000,
  });

  const {
    data: telemetry,
    isLoading,
    isFetching,
    error,
    refetch,
  } = useQuery({
    queryKey: queryKeys.agentsTelemetry,
    queryFn: ({ signal }) => fetchAgentsTelemetry(signal),
    refetchInterval: 25_000,
  });

  const isAuthError =
    error instanceof ApiError && (error.status === 401 || error.status === 403);
  const recentIds = Array.from(new Set(telemetry?.agents.flatMap((agent) => agent.recent_events.map((event) => event.order_id)))).slice(0, 12);
  const selected = recentIds.includes(orderId) ? orderId : recentIds[0];
  const run = useQuery({
    queryKey: queryKeys.orderDetails(selected || ""),
    queryFn: ({ signal }) => fetchOrderDetails(selected, signal),
    enabled: Boolean(selected),
  });
  const events = run.data?.events ?? [];
  const replay = step !== null && step < events.length && run.data ? {
    ...run.data,
    status: events[step].to_status,
    events: events.slice(0, step + 1),
    agent_logs: run.data.agent_logs.filter((event) => Date.parse(event.created_at) <= Date.parse(events[step].created_at)),
    shipment: null,
    tracking_id: undefined,
    hold_reason: undefined,
    notification_draft: undefined,
  } : run.data;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Agent Studio"
        description="Inspect real order transitions and the agents that recorded them."
        meta={
          meta && (
            <Badge tone="neutral" mono>
              {meta.framework} · {meta.framework_version}
            </Badge>
          )
        }
        actions={
          <Button
            size="sm"
            variant="secondary"
            loading={isFetching}
            leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
            onClick={() => refetch()}
          >
            Refresh
          </Button>
        }
      />

      {recentIds.length > 0 && (
        <section className="of-panel">
          <div className="of-panel__heading">
            <div><h2>Execution replay</h2><p>Review recorded transitions without rerunning the order.</p></div>
            <label className="of-agent-picker">Recorded order
              <select value={selected} onChange={(event) => { setOrderId(event.target.value); setStep(null); }}>
                {recentIds.map((id) => <option key={id}>{id}</option>)}
              </select>
            </label>
          </div>
          {run.isError && <ErrorState message={run.error.message} onRetry={() => void run.refetch()} />}
          {run.isPending && <Skeleton className="h-52 m-5" />}
          {replay && <>
            {events.length > 0 && <div className="of-replay">
              <label>Execution step
                <input type="range" min={0} max={events.length} value={step ?? events.length} onChange={(event) => setStep(Number(event.target.value))} />
              </label>
              <span>{step !== null && step < events.length ? `${step + 1} of ${events.length}: ${events[step].to_status.replaceAll("_", " ")}` : "Final recorded state"}</span>
              {onViewOrder && <button type="button" className="of-text-action" onClick={() => onViewOrder(selected)}>Open order</button>}
            </div>}
            <FulfillmentCanvas orderDetails={replay} heightClass="h-[330px]" />
          </>}
        </section>
      )}

      {isAuthError ? (
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[6px] p-6 flex items-center justify-between gap-4">
          <div className="text-[13px] text-[var(--text-secondary)]">
            {error instanceof Error ? error.message : "Staff access required to view agent telemetry."}
          </div>
          {onRequireAuth && (
            <Button size="sm" variant="primary" onClick={onRequireAuth}>
              Sign In
            </Button>
          )}
        </div>
      ) : error ? (
        <ErrorState
          message={error instanceof Error ? error.message : "Failed to load agent telemetry"}
          onRetry={() => refetch()}
        />
      ) : isLoading || !telemetry ? (
        <Skeleton className="h-72 w-full" />
      ) : telemetry.agents.length === 0 ? (
        <EmptyState title="No agent telemetry recorded yet" icon={<Bot className="w-6 h-6" />} />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {telemetry.agents.map((agent) => {
            const spec = meta?.agents?.find((m) => m.name === agent.agent_name);
            return (
              <div
                key={agent.agent_name}
                className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[6px] p-5 shadow-[var(--shadow-subtle)] space-y-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-[15px] font-semibold text-[var(--text-primary)]">
                        {agent.agent_name}
                      </span>
                      <StatusBadge status={agent.status} />
                    </div>
                    {spec?.role && (
                      <div className="text-[12px] text-[var(--text-secondary)] mt-0.5">
                        {spec.role}
                      </div>
                    )}
                  </div>
                  <div className="text-right font-mono tabular-nums">
                    <div className="text-[14px] font-semibold text-[var(--text-primary)]">
                      {agent.average_latency_ms} ms
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)]">Avg latency</div>
                  </div>
                </div>

                <div className="grid grid-cols-4 gap-2 text-center text-[12px]">
                  <div className="border border-[var(--border-default)] rounded-[6px] p-2">
                    <div className="text-[10px] text-[var(--text-muted)] uppercase">Runs</div>
                    <div className="font-mono font-semibold tabular-nums mt-0.5">
                      {agent.total_executions}
                    </div>
                  </div>
                  <div className="border border-[var(--border-default)] rounded-[6px] p-2">
                    <div className="text-[10px] text-[var(--text-muted)] uppercase">Success</div>
                    <div className="font-mono font-semibold tabular-nums text-[var(--status-success)] mt-0.5">
                      {agent.successful_executions}
                    </div>
                  </div>
                  <div className="border border-[var(--border-default)] rounded-[6px] p-2">
                    <div className="text-[10px] text-[var(--text-muted)] uppercase">Held/Warn</div>
                    <div className="font-mono font-semibold tabular-nums text-[var(--status-warning)] mt-0.5">
                      {agent.held_or_warning_executions}
                    </div>
                  </div>
                  <div className="border border-[var(--border-default)] rounded-[6px] p-2">
                    <div className="text-[10px] text-[var(--text-muted)] uppercase">Failed</div>
                    <div className="font-mono font-semibold tabular-nums text-[var(--status-error)] mt-0.5">
                      {agent.failed_executions}
                    </div>
                  </div>
                </div>

                {spec?.tools && spec.tools.length > 0 && (
                  <div>
                    <SectionHeader title="Registered Tools" className="mb-1.5" />
                    <div className="flex flex-wrap gap-1.5">
                      {spec.tools.map((t) => (
                        <Badge key={t.name} tone="neutral" mono>
                          {t.name}
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}

                {agent.recent_events.length > 0 && (
                  <div className="divide-y divide-[var(--border-default)] border border-[var(--border-default)] rounded-[6px]">
                    {agent.recent_events.slice(0, 3).map((ev, idx) => (
                      <div
                        key={idx}
                        className="p-2.5 flex items-center justify-between gap-2 text-[12px]"
                      >
                        <div className="min-w-0">
                          <button
                            type="button"
                            onClick={() => onViewOrder && onViewOrder(ev.order_id)}
                            className="font-mono text-[11px] font-semibold text-[var(--accent-primary)] hover:underline cursor-pointer mr-2"
                          >
                            {ev.order_id}
                          </button>
                          <span className="text-[var(--text-secondary)] truncate">{ev.message}</span>
                        </div>
                        <span className="font-mono text-[11px] text-[var(--text-muted)] shrink-0">
                          {ev.execution_time_ms} ms
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
