import React from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, RefreshCw } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ApiError, fetchDashboardAnalytics } from "../api";
import { queryKeys } from "../api/queryClient";
import {
  Badge,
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
  onNavigateToExceptions?: () => void;
  onRequireAuth?: () => void;
}

const EXCEPTION_BAR_COLOR = "#B45309";

export const DashboardPage: React.FC<DashboardPageProps> = ({
  onViewOrder,
  onNavigateToFraud,
  onNavigateToExceptions,
  onRequireAuth,
}) => {
  const { data, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: queryKeys.dashboardAnalytics,
    queryFn: ({ signal }) => fetchDashboardAnalytics(signal),
    refetchInterval: 30_000,
  });

  const isAuthError =
    error instanceof ApiError && (error.status === 401 || error.status === 403);

  if (isAuthError) {
    return (
      <div className="space-y-5">
        <PageHeader
          title="Operational Overview"
          description="Protected operations telemetry for Administrators and Fraud Auditors."
        />
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[6px] p-6 flex items-center justify-between gap-4">
          <div className="text-[13px] text-[var(--text-secondary)]">
            {error instanceof Error ? error.message : "Sign in with a staff account to view operational analytics."}
          </div>
          {onRequireAuth && (
            <Button size="sm" variant="primary" onClick={onRequireAuth}>
              Sign In
            </Button>
          )}
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="space-y-5">
        <PageHeader title="Operational Overview" />
        <ErrorState
          message={error instanceof Error ? error.message : "Failed to load operational telemetry"}
          onRetry={() => refetch()}
        />
      </div>
    );
  }

  if (isLoading || !data) {
    return (
      <div className="space-y-5">
        <PageHeader
          title="Operational Overview"
          description="Real-time PostgreSQL order lifecycle metrics, exceptions, and risk telemetry."
        />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-28 w-full" />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <Skeleton className="h-72 w-full" />
          <Skeleton className="h-72 w-full" />
        </div>
      </div>
    );
  }

  const dailySeries = data.daily_throughput ?? [];
  const exceptionSeries = data.exception_breakdown ?? [];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Operational Overview"
        description="Real database aggregations for order throughput, fulfillment exceptions, deterministic risk scores, and outbox delivery."
        actions={
          <div className="flex items-center gap-2">
            {onNavigateToExceptions && (
              <Button size="sm" variant="secondary" onClick={onNavigateToExceptions}>
                Exceptions Queue
              </Button>
            )}
            <Button
              size="sm"
              variant="secondary"
              loading={isFetching}
              leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
              onClick={() => refetch()}
            >
              Refresh
            </Button>
          </div>
        }
      />

      {/* Primary KPI Row (zero fabricated deltas) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <MetricCard
          label="Total Orders"
          value={data.total_orders}
          sublabel={`${data.pending_orders} currently in flight`}
        />
        <MetricCard
          label="Dispatched"
          value={data.completed_orders}
          sublabel={`Avg order value $${Number(data.average_order_value || 0).toFixed(2)}`}
          tone="success"
        />
        <MetricCard
          label="Held & Stock Exceptions"
          value={data.held_orders}
          sublabel={`${data.fraud_stats.escalation_rate}% fraud escalation rate`}
          tone={data.held_orders > 0 ? "warning" : "default"}
        />
        <MetricCard
          label="Dispatched Revenue"
          value={`$${Number(data.total_revenue || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          sublabel={
            data.retry_stats
              ? `${data.retry_stats.retried_orders} retried · ${data.retry_stats.outbox_pending} outbox pending`
              : undefined
          }
          tone="info"
        />
      </div>

      {/* Real Throughput & Exception Visualizations */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Daily Throughput (Real Dates from Order.created_at) */}
        <div className="lg:col-span-7 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[6px] p-5 shadow-[var(--shadow-subtle)]">
          <SectionHeader
            title="Daily Order Throughput"
            description="Persisted orders grouped by creation date (Dispatched vs Exceptions, unit: orders/day)."
            className="mb-4"
          />
          {dailySeries.length === 0 ? (
            <EmptyState
              title="No throughput history yet"
              description="Submit or load orders to plot daily throughput from persisted timestamps."
            />
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={dailySeries} margin={{ top: 6, right: 12, left: 0, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border-default)" vertical={false} />
                  <XAxis dataKey="date" tick={{ fontSize: 11, fill: "var(--text-secondary)" }} />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fontSize: 11, fill: "var(--text-secondary)" }}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "var(--bg-surface)",
                      border: "1px solid var(--border-default)",
                      borderRadius: "6px",
                      fontSize: "12px",
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: "12px" }} />
                  <Bar dataKey="dispatched" name="Dispatched" fill="#15803D" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="exceptions" name="Exceptions / Holds" fill="#B45309" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Deterministic Risk Distribution */}
        <div className="lg:col-span-5 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[6px] p-5 shadow-[var(--shadow-subtle)]">
          <SectionHeader
            title="Fraud Risk Tier Distribution"
            description={`Evaluated orders: ${data.fraud_stats.total_evaluated} · Mean score: ${data.fraud_stats.average_fraud_score}/100`}
            className="mb-4"
            actions={
              <Button size="sm" variant="ghost" onClick={onNavigateToFraud}>
                Review Queue
              </Button>
            }
          />
          {data.fraud_stats.total_evaluated === 0 ? (
            <EmptyState title="No fraud evaluations recorded yet" />
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={data.risk_distribution}
                  margin={{ top: 6, right: 12, left: 0, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border-default)" vertical={false} />
                  <XAxis dataKey="tier" tick={{ fontSize: 11, fill: "var(--text-secondary)" }} />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fontSize: 11, fill: "var(--text-secondary)" }}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "var(--bg-surface)",
                      border: "1px solid var(--border-default)",
                      borderRadius: "6px",
                      fontSize: "12px",
                    }}
                  />
                  <Bar dataKey="count" name="Orders" radius={[4, 4, 0, 0]}>
                    {data.risk_distribution.map((entry, idx) => (
                      <Cell key={idx} fill={entry.color} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Exception Category Breakdown & Live Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[6px] p-5 shadow-[var(--shadow-subtle)]">
          <SectionHeader
            title="Failure & Exception Breakdown"
            description="Orders currently in non-dispatched exception or retry states."
            className="mb-4"
          />
          {exceptionSeries.every((e) => e.count === 0) ? (
            <EmptyState title="Zero open exceptions" description="All recorded orders fulfilled cleanly." />
          ) : (
            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={exceptionSeries}
                  layout="vertical"
                  margin={{ top: 4, right: 16, left: 20, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border-default)" horizontal={false} />
                  <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: "var(--text-secondary)" }} />
                  <YAxis
                    type="category"
                    dataKey="label"
                    width={126}
                    tick={{ fontSize: 11, fill: "var(--text-secondary)" }}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "var(--bg-surface)",
                      border: "1px solid var(--border-default)",
                      borderRadius: "6px",
                      fontSize: "12px",
                    }}
                  />
                  <Bar dataKey="count" name="Orders" fill={EXCEPTION_BAR_COLOR} radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="lg:col-span-7 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[6px] p-5 shadow-[var(--shadow-subtle)]">
          <SectionHeader
            title="Recent Agent Execution Feed"
            description="Latest persisted agent actions from agent_logs."
            className="mb-3"
          />
          {data.recent_activity.length === 0 ? (
            <EmptyState title="No recent agent activity" />
          ) : (
            <div className="divide-y divide-[var(--border-default)] border border-[var(--border-default)] rounded-[6px] max-h-60 overflow-y-auto">
              {data.recent_activity.map((ev) => (
                <button
                  key={ev.id}
                  type="button"
                  onClick={() => onViewOrder(ev.order_id)}
                  className="w-full text-left px-3.5 py-2.5 hover:bg-[var(--bg-hover)] transition-colors flex items-center justify-between gap-3 cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[11px] font-semibold text-[var(--accent-primary)]">
                        {ev.order_id}
                      </span>
                      <Badge tone="neutral">{ev.agent_name}</Badge>
                      <StatusBadge status={ev.status} />
                    </div>
                    <div className="text-[12px] text-[var(--text-secondary)] truncate mt-0.5">
                      {ev.message}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-mono text-[11px] text-[var(--text-muted)] tabular-nums">
                      {ev.execution_time_ms} ms
                    </span>
                    <ArrowRight className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
