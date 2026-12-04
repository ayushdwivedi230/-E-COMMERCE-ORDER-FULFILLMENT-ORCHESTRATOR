import React, { useCallback, useEffect, useState } from "react";
import { ArrowRight, RefreshCw } from "lucide-react";
import { Bar, BarChart, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { fetchDashboardAnalytics } from "../api";
import type { DashboardAnalytics } from "../types";
import {
  Button,
  EmptyState,
  ErrorState,
  MetricCard,
  PageHeader,
  SectionHeader,
  Skeleton,
  StatusBadge,
} from "../components/ui";

interface DashboardPageProps {
  onViewOrder: (orderId: string) => void;
  onNavigateToFraud: () => void;
}

const ENTERPRISE_STATUS_COLORS = ["#284B78", "#15803D", "#B45309", "#B91C1C", "#2563EB"];

export const DashboardPage: React.FC<DashboardPageProps> = ({
  onViewOrder,
  onNavigateToFraud,
}) => {
  const [data, setData] = useState<DashboardAnalytics | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchDashboardAnalytics();
      setData(res);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load operational metrics");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchDashboardAnalytics()
      .then((res) => {
        if (!cancelled) {
          setData(res);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load operational metrics");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (loading && !data) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-14 w-full" />
        <div className="grid grid-cols-2 lg:grid-cols-6 gap-4">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <Skeleton key={i} className="h-24 w-full" />
          ))}
        </div>
        <Skeleton className="h-72 w-full" />
      </div>
    );
  }

  if (error || !data) {
    return <ErrorState message={error || "Metrics unavailable"} onRetry={loadData} />;
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Operations Overview"
        description="Real-time order throughput, settlement revenue, and fraud escalation telemetry."
        actions={
          <Button
            variant="secondary"
            size="sm"
            loading={loading}
            leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
            onClick={loadData}
          >
            Refresh
          </Button>
        }
      />

      {/* KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
        <MetricCard label="Total Orders" value={data.total_orders} sublabel="All recorded submissions" />
        <MetricCard
          label="Dispatched"
          value={data.completed_orders}
          tone="success"
          sublabel="Fulfilled shipments"
        />
        <MetricCard
          label="Held Queue"
          value={data.held_orders}
          tone={data.held_orders > 0 ? "warning" : "default"}
          sublabel="Click to inspect queue"
          onClick={onNavigateToFraud}
        />
        <MetricCard
          label="In Progress"
          value={data.pending_orders}
          tone="info"
          sublabel="Queued or retrying"
        />
        <MetricCard
          label="Settled Volume"
          value={`$${Number(data.total_revenue || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          sublabel="Verified Decimal sum"
        />
        <MetricCard
          label="Avg Order Value"
          value={`$${Number(data.average_order_value || 0).toFixed(2)}`}
          sublabel={`Escalation ${Number(data.fraud_stats.escalation_rate || 0).toFixed(1)}%`}
        />
      </div>

      {/* Charts & Compliance Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[6px] p-5 shadow-[var(--shadow-subtle)]">
          <SectionHeader
            title="Order Lifecycle Distribution"
            description="Volume segmented by current database state."
            className="mb-4"
          />
          {data.status_distribution.length === 0 ? (
            <EmptyState title="No order distribution data" description="Submit orders to populate metrics." />
          ) : (
            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.status_distribution} margin={{ top: 8, right: 12, left: -12, bottom: 4 }}>
                  <XAxis
                    dataKey="name"
                    tick={{ fill: "#64748B", fontSize: 11 }}
                    axisLine={{ stroke: "#E2E8F0" }}
                    tickLine={false}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fill: "#64748B", fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "var(--bg-surface)",
                      borderColor: "var(--border-default)",
                      borderRadius: "6px",
                      fontSize: "12px",
                    }}
                  />
                  <Bar dataKey="value" radius={[4, 4, 0, 0]} maxBarSize={44}>
                    {data.status_distribution.map((entry, index) => (
                      <Cell
                        key={entry.name}
                        fill={ENTERPRISE_STATUS_COLORS[index % ENTERPRISE_STATUS_COLORS.length]}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Fraud Risk Screening Panel */}
        <div className="lg:col-span-5 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[6px] p-5 shadow-[var(--shadow-subtle)] flex flex-col justify-between">
          <div>
            <SectionHeader
              title="Fraud Screening Breakdown"
              description="Deterministic risk tier counts across evaluated orders."
              actions={
                <Button
                  size="sm"
                  variant="ghost"
                  rightIcon={<ArrowRight className="w-3.5 h-3.5" />}
                  onClick={onNavigateToFraud}
                >
                  Review Queue
                </Button>
              }
              className="mb-4"
            />
            <div className="space-y-3 text-[13px]">
              <div className="flex items-center justify-between py-2 border-b border-[var(--border-default)]">
                <span className="text-[var(--text-secondary)]">Evaluated Orders</span>
                <span className="font-semibold tabular-nums">{data.fraud_stats.total_evaluated}</span>
              </div>
              <div className="flex items-center justify-between py-2 border-b border-[var(--border-default)]">
                <span className="text-[var(--text-secondary)]">Low Risk (0–29)</span>
                <span className="font-semibold text-[var(--status-success)] tabular-nums">
                  {data.fraud_stats.low_risk_count}
                </span>
              </div>
              <div className="flex items-center justify-between py-2 border-b border-[var(--border-default)]">
                <span className="text-[var(--text-secondary)]">Medium Risk (30–69)</span>
                <span className="font-semibold text-[var(--status-warning)] tabular-nums">
                  {data.fraud_stats.medium_risk_count}
                </span>
              </div>
              <div className="flex items-center justify-between py-2 border-b border-[var(--border-default)]">
                <span className="text-[var(--text-secondary)]">High Risk Held (70–100)</span>
                <span className="font-semibold text-[var(--status-error)] tabular-nums">
                  {data.fraud_stats.high_risk_count}
                </span>
              </div>
              <div className="flex items-center justify-between pt-1">
                <span className="text-[var(--text-secondary)]">Mean Risk Score</span>
                <span className="font-mono font-semibold tabular-nums">
                  {Number(data.fraud_stats.average_fraud_score || 0).toFixed(1)} / 100
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Recent Agent Activity Log */}
      <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[6px] p-5 shadow-[var(--shadow-subtle)]">
        <SectionHeader
          title="Recent Execution Events"
          description="Latest persisted transitions and agent audit records."
          className="mb-4"
        />

        {data.recent_activity.length === 0 ? (
          <EmptyState title="No recent events" description="Processed pipeline transitions will appear here." />
        ) : (
          <div className="overflow-x-auto border border-[var(--border-default)] rounded-[6px]">
            <table className="w-full text-left border-collapse text-[13px]">
              <thead>
                <tr className="border-b border-[var(--border-default)] bg-[var(--bg-hover)] text-[12px] font-medium text-[var(--text-secondary)]">
                  <th className="py-2.5 px-4">Order ID</th>
                  <th className="py-2.5 px-4">Agent</th>
                  <th className="py-2.5 px-4">Action</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4">Summary</th>
                  <th className="py-2.5 px-4 text-right">Duration</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-default)]">
                {data.recent_activity.map((ev) => (
                  <tr key={ev.id} className="hover:bg-[var(--bg-hover)]">
                    <td className="py-2.5 px-4">
                      <button
                        type="button"
                        onClick={() => onViewOrder(ev.order_id)}
                        className="font-mono text-[12px] font-semibold text-[var(--accent-primary)] hover:underline cursor-pointer"
                      >
                        {ev.order_id}
                      </button>
                    </td>
                    <td className="py-2.5 px-4 font-medium text-[var(--text-primary)]">
                      {ev.agent_name}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-[12px] text-[var(--text-secondary)]">
                      {ev.action}
                    </td>
                    <td className="py-2.5 px-4">
                      <StatusBadge status={ev.status} />
                    </td>
                    <td className="py-2.5 px-4 text-[var(--text-secondary)] max-w-md truncate">
                      {ev.message}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono text-[12px] tabular-nums text-[var(--text-muted)]">
                      {ev.execution_time_ms} ms
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
