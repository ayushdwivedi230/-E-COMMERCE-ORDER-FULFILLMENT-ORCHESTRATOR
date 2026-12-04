import React, { useCallback, useEffect, useState } from "react";
import { ChevronDown, ChevronUp, RefreshCw } from "lucide-react";
import { fetchAgentsTelemetry } from "../api";
import type { AgentsTelemetryResponse } from "../types";
import {
  Badge,
  Button,
  ErrorState,
  PageHeader,
  Skeleton,
  StatusBadge,
} from "../components/ui";

const AGENT_DESCRIPTIONS: Record<string, string> = {
  ValidationAgent: "Schema verification, catalog SKU validation, and payment field checks.",
  InventoryAgent: "Canonical sorted stock locks, multi-SKU savepoints, and substitute suggestions.",
  FraudCheckAgent: "Prior-order customer memory lookup and deterministic 0–100 risk scoring.",
  PricingAgent: "Fixed-point Decimal subtotal, volume/coupon discounts, tax, and shipping totals.",
  DispatchCoordinator: "Carrier assignment, tracking generation, and stock lock commit.",
};

export const AgentMonitoringPage: React.FC = () => {
  const [data, setData] = useState<AgentsTelemetryResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedAgent, setExpandedAgent] = useState<string | null>("ValidationAgent");

  const loadTelemetry = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAgentsTelemetry();
      setData(res);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load agent telemetry");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchAgentsTelemetry()
      .then((res) => {
        if (!cancelled) {
          setData(res);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load agent telemetry");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Agent Telemetry"
        description="Per-agent execution throughput, escalation counts, and average processing latency."
        meta={
          data && (
            <Badge tone="neutral" mono>
              {data.framework} v{data.version}
            </Badge>
          )
        }
        actions={
          <Button
            variant="secondary"
            size="sm"
            loading={loading}
            leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
            onClick={loadTelemetry}
          >
            Refresh
          </Button>
        }
      />

      {error ? (
        <ErrorState message={error} onRetry={loadTelemetry} />
      ) : loading && !data ? (
        <Skeleton className="h-64 w-full" />
      ) : data ? (
        <div className="space-y-3">
          {data.agents.map((agent) => {
            const expanded = expandedAgent === agent.agent_name;
            return (
              <div
                key={agent.agent_name}
                className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[6px] overflow-hidden shadow-[var(--shadow-subtle)]"
              >
                <button
                  type="button"
                  onClick={() => setExpandedAgent(expanded ? null : agent.agent_name)}
                  className="w-full p-4 flex flex-wrap items-center justify-between gap-4 text-left hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-[15px] font-semibold text-[var(--text-primary)]">
                        {agent.agent_name}
                      </span>
                      <StatusBadge status={agent.status} />
                    </div>
                    <p className="text-[12px] text-[var(--text-secondary)] mt-0.5">
                      {AGENT_DESCRIPTIONS[agent.agent_name] || "Fulfillment pipeline agent"}
                    </p>
                  </div>

                  <div className="flex items-center gap-6 text-[12px]">
                    <div>
                      <div className="text-[var(--text-muted)]">Runs</div>
                      <div className="font-mono font-semibold tabular-nums">
                        {agent.total_executions}
                      </div>
                    </div>
                    <div>
                      <div className="text-[var(--text-muted)]">Passed</div>
                      <div className="font-mono font-semibold tabular-nums text-[var(--status-success)]">
                        {agent.successful_executions}
                      </div>
                    </div>
                    <div>
                      <div className="text-[var(--text-muted)]">Held / Warn</div>
                      <div className="font-mono font-semibold tabular-nums text-[var(--status-warning)]">
                        {agent.held_or_warning_executions}
                      </div>
                    </div>
                    <div>
                      <div className="text-[var(--text-muted)]">Avg Latency</div>
                      <div className="font-mono font-semibold tabular-nums">
                        {Number(agent.average_latency_ms || 0).toFixed(1)} ms
                      </div>
                    </div>
                    {expanded ? (
                      <ChevronUp className="w-4 h-4 text-[var(--text-muted)]" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-[var(--text-muted)]" />
                    )}
                  </div>
                </button>

                {expanded && agent.recent_events.length > 0 && (
                  <div className="border-t border-[var(--border-default)] overflow-x-auto">
                    <table className="w-full text-left border-collapse text-[12px]">
                      <thead>
                        <tr className="bg-[var(--bg-hover)] border-b border-[var(--border-default)] text-[var(--text-secondary)]">
                          <th className="py-2 px-4">Order ID</th>
                          <th className="py-2 px-4">Action</th>
                          <th className="py-2 px-4">Status</th>
                          <th className="py-2 px-4">Summary</th>
                          <th className="py-2 px-4 text-right">Duration</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-default)]">
                        {agent.recent_events.map((ev, idx) => (
                          <tr key={`${ev.order_id}-${idx}`}>
                            <td className="py-2 px-4 font-mono">{ev.order_id}</td>
                            <td className="py-2 px-4 font-mono text-[var(--text-secondary)]">
                              {ev.action}
                            </td>
                            <td className="py-2 px-4">
                              <StatusBadge status={ev.status} />
                            </td>
                            <td className="py-2 px-4 text-[var(--text-secondary)]">{ev.message}</td>
                            <td className="py-2 px-4 text-right font-mono tabular-nums text-[var(--text-muted)]">
                              {ev.execution_time_ms} ms
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
};
