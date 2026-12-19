import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, RefreshCw } from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ApiError, fetchAnalyticsOverview } from "../api";
import { queryKeys } from "../api/queryClient";
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  MetricCard,
  PageHeader,
  SectionHeader,
  Select,
  Skeleton,
  StatusBadge,
} from "../components/ui";
import { formatDuration } from "../utils/format";

interface AnalyticsPageProps {
  onFilterOrders?: (status: string) => void;
  onRequireAuth?: () => void;
}

const STATUS_COLORS: Record<string, string> = {
  DISPATCHED: "#059669",
  HELD: "#D97706",
  HELD_FOR_REVIEW: "#F59E0B",
  OUT_OF_STOCK: "#DC2626",
  RETRYING: "#EA580C",
  FAILED: "#B91C1C",
  FAILED_VALIDATION: "#991B1B",
  DEAD_LETTER: "#7F1D1D",
  RESERVED: "#0D9488",
  RECEIVED: "#2563EB",
  CANCELLED: "#64748B",
  REJECTED_FRAUD: "#E11D48",
};

export const AnalyticsPage: React.FC<AnalyticsPageProps> = ({
  onFilterOrders,
  onRequireAuth,
}) => {
  const [days, setDays] = useState<number>(30);

  const { data, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: queryKeys.analyticsOverview(days),
    queryFn: ({ signal }) => fetchAnalyticsOverview(days, signal),
    staleTime: 25_000,
  });

  const handleExportCsv = () => {
    if (!data) return;
    const lines = [
      "date,orders,dispatched,failed,revenue_usd",
      ...data.daily_trends.map(
        (d) => `${d.date},${d.orders},${d.dispatched},${d.failed},${d.revenue}`,
      ),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `orderflow-analytics-${days}d.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const isAuthError =
    error instanceof ApiError && (error.status === 401 || error.status === 403);

  return (
    <div className="space-y-6 animate-page-enter">
      <PageHeader
        title="Operations & Risk Analytics"
        description="Real database aggregations across order throughput, stage latencies, reservation outcomes, top SKUs, and exception breakdown."
        actions={
          <div className="flex items-center gap-2 flex-wrap">
            <div className="w-36">
              <Select
                aria-label="Date range"
                value={String(days)}
                onChange={(e) => setDays(Number(e.target.value) || 30)}
              >
                <option value="7">Last 7 Days</option>
                <option value="30">Last 30 Days</option>
                <option value="90">Last 90 Days</option>
              </Select>
            </div>
            <Button
              size="sm"
              variant="secondary"
              disabled={!data || data.daily_trends.length === 0}
              leftIcon={<Download className="w-3.5 h-3.5" />}
              onClick={handleExportCsv}
            >
              Export CSV
            </Button>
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

      {isAuthError ? (
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-6 flex items-center justify-between">
          <div className="text-[13px] text-[var(--text-secondary)]">
            {error instanceof Error ? error.message : "Staff access required for analytics."}
          </div>
          {onRequireAuth && (
            <Button size="sm" variant="primary" onClick={onRequireAuth}>
              Sign In
            </Button>
          )}
        </div>
      ) : error ? (
        <ErrorState
          message={error instanceof Error ? error.message : "Failed to load analytics"}
          onRetry={() => refetch()}
        />
      ) : isLoading || !data ? (
        <Skeleton className="h-96 w-full" />
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <MetricCard
              label={`Orders (${days}d)`}
              value={data.summary.total_orders}
              sublabel={`Prior ${days}d: ${data.summary.previous_period_orders}`}
            />
            <MetricCard
              label="Dispatched Revenue"
              value={`$${Number(data.summary.total_value || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}`}
              tone="info"
            />
            <MetricCard
              label="Success Rate"
              value={`${data.summary.success_rate_pct}%`}
              sublabel={`${data.summary.dispatched_orders} dispatched`}
              tone="success"
            />
            <MetricCard
              label="Avg Order Span"
              value={formatDuration(data.summary.avg_order_latency_ms)}
              sublabel={`${data.summary.retried_orders} order(s) retried`}
            />
            <MetricCard
              label="Stock Shortages"
              value={data.summary.out_of_stock_count}
              sublabel={`${data.summary.pending_fraud_reviews} fraud holds`}
              tone={data.summary.out_of_stock_count > 0 ? "warning" : "default"}
            />
          </div>

          {/* Row 1: Volume & Value Trends + Donut Status Composition */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-8 min-w-0 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-5 shadow-[var(--shadow-card)]">
              <SectionHeader
                title="Order Volume & Revenue Trend"
                description="Daily persisted order count and realized USD dispatch value."
                className="mb-4"
              />
              {data.daily_trends.length === 0 ? (
                <EmptyState title="No trend points in selected window" />
              ) : data.daily_trends.length < 2 ? (
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.daily_trends} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--border-default)" vertical={false} />
                      <XAxis dataKey="date" tick={{ fontSize: 11, fill: "var(--text-secondary)" }} />
                      <YAxis yAxisId="left" allowDecimals={false} tick={{ fontSize: 11, fill: "var(--text-secondary)" }} />
                      <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 11, fill: "var(--text-secondary)" }} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: "var(--bg-surface)",
                          border: "1px solid var(--border-default)",
                          borderRadius: "8px",
                          fontSize: "12px",
                        }}
                      />
                      <Legend wrapperStyle={{ fontSize: "12px" }} />
                      <Bar yAxisId="left" dataKey="orders" name="Orders" fill="#2563EB" radius={[4, 4, 0, 0]} maxBarSize={48} />
                      <Bar yAxisId="left" dataKey="dispatched" name="Dispatched" fill="#059669" radius={[4, 4, 0, 0]} maxBarSize={48} />
                      <Bar yAxisId="right" dataKey="revenue" name="Revenue ($)" fill="#4F46E5" radius={[4, 4, 0, 0]} maxBarSize={48} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={data.daily_trends} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                      <defs>
                        <linearGradient id="anaRev" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#4F46E5" stopOpacity={0.28} />
                          <stop offset="95%" stopColor="#4F46E5" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--border-default)" vertical={false} />
                      <XAxis dataKey="date" tick={{ fontSize: 11, fill: "var(--text-secondary)" }} />
                      <YAxis yAxisId="left" allowDecimals={false} tick={{ fontSize: 11, fill: "var(--text-secondary)" }} />
                      <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 11, fill: "var(--text-secondary)" }} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: "var(--bg-surface)",
                          border: "1px solid var(--border-default)",
                          borderRadius: "8px",
                          fontSize: "12px",
                        }}
                      />
                      <Legend wrapperStyle={{ fontSize: "12px" }} />
                      <Area yAxisId="right" type="monotone" dataKey="revenue" name="Revenue ($)" stroke="#4F46E5" fill="url(#anaRev)" strokeWidth={2} />
                      <Area yAxisId="left" type="monotone" dataKey="orders" name="Orders" stroke="#2563EB" fill="transparent" strokeWidth={2} />
                      <Area yAxisId="left" type="monotone" dataKey="dispatched" name="Dispatched" stroke="#059669" fill="transparent" strokeWidth={2} />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            <div className="lg:col-span-4 min-w-0 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-5 shadow-[var(--shadow-card)] flex flex-col justify-between">
              <SectionHeader
                title="Status Distribution"
                description="Click a status chip below to drill down."
                className="mb-2"
              />
              {data.status_distribution.length === 0 ? (
                <EmptyState title="No orders recorded" />
              ) : (
                <>
                  <div className="h-48">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                      <Pie
                        data={data.status_distribution}
                        dataKey="count"
                        nameKey="status"
                        innerRadius={48}
                        outerRadius={76}
                        paddingAngle={2}
                        isAnimationActive={false}
                      >
                          {data.status_distribution.map((entry) => (
                            <Cell key={entry.status} fill={STATUS_COLORS[entry.status] || "#475569"} />
                          ))}
                        </Pie>
                        <Tooltip />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="flex flex-wrap gap-1.5 pt-2">
                    {data.status_distribution.map((s) => (
                      <button
                        key={s.status}
                        type="button"
                        onClick={() => onFilterOrders && onFilterOrders(s.status)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[5px] border border-[var(--border-default)] hover:border-[var(--border-strong)] text-[11px] font-mono cursor-pointer"
                      >
                        <span
                          className="w-2 h-2 rounded-full"
                          style={{ backgroundColor: STATUS_COLORS[s.status] || "#475569" }}
                        />
                        {s.status}: {s.count}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Row 2: Stage Execution Duration & Latency Histogram */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-6 min-w-0 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-5 shadow-[var(--shadow-card)]">
              <SectionHeader
                title="Stage-Level Execution Duration (ms)"
                description="Mean and peak execution milliseconds recorded in agent_logs."
                className="mb-4"
              />
              <div className="h-60">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.stage_durations} margin={{ top: 6, right: 12, left: 0, bottom: 4 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border-default)" vertical={false} />
                    <XAxis dataKey="stage" tick={{ fontSize: 10, fill: "var(--text-secondary)" }} />
                    <YAxis tick={{ fontSize: 11, fill: "var(--text-secondary)" }} />
                    <Tooltip />
                    <Legend wrapperStyle={{ fontSize: "12px" }} />
                    <Bar dataKey="avg_ms" name="Avg ms" fill="#2563EB" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="max_ms" name="Max ms" fill="#7C3AED" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="lg:col-span-6 min-w-0 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-5 shadow-[var(--shadow-card)]">
              <SectionHeader
                title="Processing Latency Distribution"
                description="Distribution of persisted agent step latencies across fixed buckets."
                className="mb-4"
              />
              <div className="h-60">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.latency_distribution} margin={{ top: 6, right: 12, left: 0, bottom: 4 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border-default)" vertical={false} />
                    <XAxis dataKey="bucket" tick={{ fontSize: 11, fill: "var(--text-secondary)" }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "var(--text-secondary)" }} />
                    <Tooltip />
                    <Bar dataKey="count" name="Agent Executions" fill="#0D9488" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Row 3: Top Products, Reservations & Failure Breakdown */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-6 min-w-0 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-5 shadow-[var(--shadow-card)] space-y-3">
              <SectionHeader
                title="Top Ordered Hardware SKUs"
                description="Ranked by real persisted order_items unit volume."
              />
              {data.top_products.length === 0 ? (
                <EmptyState title="No product order history yet" />
              ) : (
                <div className="divide-y divide-[var(--border-default)] border border-[var(--border-default)] rounded-[8px]">
                  {data.top_products.map((p) => (
                    <div key={p.sku} className="p-3 flex items-center justify-between text-[12px]">
                      <div>
                        <span className="font-mono font-semibold text-blue-600 mr-2">{p.sku}</span>
                        <span className="font-medium text-[var(--text-primary)]">{p.name}</span>
                      </div>
                      <div className="flex items-center gap-3 font-mono tabular-nums">
                        <Badge tone="neutral" mono>
                          {p.units} units
                        </Badge>
                        <span className="font-semibold">${p.revenue.toFixed(2)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="lg:col-span-6 min-w-0 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-5 shadow-[var(--shadow-card)] space-y-4">
              <SectionHeader
                title="Reservation Outcomes & Fraud Decisions"
                description="Live state totals from inventory_reservations and fraud_reviews."
              />
              <div className="grid grid-cols-3 gap-2.5">
                {data.reservation_outcomes.length === 0 ? (
                  <div className="col-span-3 text-[12px] text-[var(--text-secondary)]">
                    No inventory reservations recorded yet.
                  </div>
                ) : (
                  data.reservation_outcomes.map((r) => (
                    <div key={r.status} className="border border-[var(--border-default)] rounded-[8px] p-3">
                      <StatusBadge status={r.status} />
                      <div className="text-[20px] font-mono font-semibold tabular-nums mt-1.5">
                        {r.count}
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div className="pt-2 border-t border-[var(--border-default)] space-y-2">
                <div className="text-[12px] font-semibold text-[var(--text-primary)]">
                  Failure &amp; Exception Categories (Click to filter Orders)
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {data.failure_categories.map((fc) => (
                    <button
                      key={fc.status}
                      type="button"
                      onClick={() => onFilterOrders && onFilterOrders(fc.status)}
                      className="p-2.5 rounded-[8px] border border-[var(--border-default)] hover:bg-[var(--bg-hover)] text-left cursor-pointer"
                    >
                      <div className="text-[11px] text-[var(--text-secondary)]">{fc.category}</div>
                      <div className="text-[16px] font-mono font-semibold tabular-nums mt-0.5">
                        {fc.count}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
