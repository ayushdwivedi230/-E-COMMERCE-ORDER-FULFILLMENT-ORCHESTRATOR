import React, { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Boxes,
  CheckCircle2,
  Clock,
  DollarSign,
  Plus,
  RefreshCw,
  ShieldAlert,
  TrendingUp,
} from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  ApiError,
  fetchAnalyticsOverview,
  fetchDashboardAnalytics,
  fetchOrderDetails,
  fetchOrdersPaginated,
  fetchProducts,
} from "../api";
import { queryKeys } from "../api/queryClient";
import { FulfillmentCanvas } from "../components/FulfillmentCanvas";
import {
  InventoryShelvesIllustration,
  WarehouseHeroIllustration,
} from "../components/illustrations/LogisticsIllustrations";
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  SectionHeader,
  Skeleton,
  StatusBadge,
} from "../components/ui";
import { formatDuration } from "../utils/format";

interface DashboardPageProps {
  onViewOrder: (orderId: string) => void;
  onNavigateToFraud: () => void;
  onNavigateToExceptions?: () => void;
  onNavigateToAnalytics?: () => void;
  onNavigateToInventory?: () => void;
  onNavigateToCreate?: () => void;
  onRequireAuth?: () => void;
}

export const DashboardPage: React.FC<DashboardPageProps> = ({
  onViewOrder,
  onNavigateToFraud,
  onNavigateToExceptions,
  onNavigateToAnalytics,
  onNavigateToInventory,
  onNavigateToCreate,
  onRequireAuth,
}) => {
  const [previewOrderId, setPreviewOrderId] = useState<string | null>(null);

  const { data, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: queryKeys.dashboardAnalytics,
    queryFn: ({ signal }) => fetchDashboardAnalytics(signal),
    refetchInterval: 30_000,
  });

  const { data: overview } = useQuery({
    queryKey: queryKeys.analyticsOverview(30),
    queryFn: ({ signal }) => fetchAnalyticsOverview(30, signal),
    enabled: Boolean(data),
    staleTime: 30_000,
  });

  const { data: recentOrders } = useQuery({
    queryKey: queryKeys.orders({ commandSpotlight: true, limit: 5 }),
    queryFn: ({ signal }) => fetchOrdersPaginated({ limit: 5, offset: 0, signal }),
    enabled: Boolean(data),
  });

  const { data: products = [] } = useQuery({
    queryKey: queryKeys.products(),
    queryFn: ({ signal }) => fetchProducts({ signal }),
    staleTime: 30_000,
  });

  const activeCanvasOrderId = useMemo(() => {
    const items = recentOrders?.items || [];
    if (previewOrderId && items.some((i) => i.order_id === previewOrderId)) {
      return previewOrderId;
    }
    return items[0]?.order_id || null;
  }, [recentOrders, previewOrderId]);

  const { data: spotlightOrder } = useQuery({
    queryKey: queryKeys.orderDetails(activeCanvasOrderId || "__none__"),
    queryFn: ({ signal }) => fetchOrderDetails(activeCanvasOrderId!, signal),
    enabled: Boolean(activeCanvasOrderId),
  });

  const isAuthError =
    error instanceof ApiError && (error.status === 401 || error.status === 403);

  if (isAuthError) {
    return (
      <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-6 flex items-center justify-between gap-4 shadow-[var(--shadow-card)]">
        <div className="text-[13px] text-[var(--text-secondary)]">
          {error instanceof Error ? error.message : "Sign in with a Staff account to access the Command Center."}
        </div>
        {onRequireAuth && (
          <Button size="sm" variant="primary" onClick={onRequireAuth}>
            Sign In
          </Button>
        )}
      </div>
    );
  }

  if (error) {
    return (
      <ErrorState
        message={error instanceof Error ? error.message : "Failed to load Command Center"}
        onRetry={() => refetch()}
      />
    );
  }

  if (isLoading || !data) {
    return (
      <div className="space-y-5">
        <Skeleton className="h-36 w-full" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-28 w-full" />
          ))}
        </div>
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }

  const lowStockItems = products.filter((p) => p.stock_quantity <= (p.low_stock_threshold ?? 10));
  const successRate = overview?.summary.success_rate_pct ??
    (data.total_orders > 0 ? Math.round((data.completed_orders / data.total_orders) * 1000) / 10 : 0);
  const avgLatencyMs = overview?.summary.avg_order_latency_ms ?? 0;
  const dailySeries = overview?.daily_trends ?? [];

  return (
    <div className="space-y-6 animate-page-enter">
      {/* Navy Gradient Branded Hero Banner */}
      <div className="rounded-[12px] bg-gradient-to-r from-[#0F1E3A] via-[#172C54] to-[#1E3A6D] text-white p-6 shadow-[var(--shadow-card)] border border-blue-900/40 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-5">
        <div className="space-y-2.5 max-w-2xl">
          <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-blue-500/20 border border-blue-400/30 text-[11px] font-mono text-blue-200">
            <span className="w-2 h-2 rounded-full bg-emerald-400" />
            ORDERFLOW FULFILLMENT COMMAND CENTER
          </div>
          <h1 className="text-[22px] sm:text-[24px] font-semibold tracking-tight leading-snug">
            Multi-Agent Fulfillment &amp; Risk Control Plane
          </h1>
          <p className="text-[13px] text-slate-200/90 leading-relaxed">
            Live orchestration across atomic inventory locks, deterministic fraud screening, decimal pricing, transactional outbox delivery, and state-machine recovery.
          </p>
          <div className="pt-1 flex flex-wrap items-center gap-2.5">
            {onNavigateToCreate && (
              <button
                type="button"
                onClick={onNavigateToCreate}
                className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-[7px] bg-blue-500 hover:bg-blue-400 text-white text-[12px] font-semibold transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                New Order Workflow
              </button>
            )}
            {onNavigateToAnalytics && (
              <button
                type="button"
                onClick={onNavigateToAnalytics}
                className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-[7px] bg-white/10 hover:bg-white/20 text-white border border-white/20 text-[12px] font-medium transition-colors cursor-pointer"
              >
                <TrendingUp className="w-3.5 h-3.5" />
                Open Full Analytics
              </button>
            )}
            <button
              type="button"
              onClick={() => refetch()}
              disabled={isFetching}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[7px] bg-white/10 hover:bg-white/20 text-slate-100 text-[12px] font-medium transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isFetching ? "animate-spin" : ""}`} />
              Sync Telemetry
            </button>
          </div>
        </div>
        <div className="shrink-0 hidden sm:block">
          <WarehouseHeroIllustration className="w-52 h-32" />
        </div>
      </div>

      {/* Asymmetric Semantic KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-4 shadow-[var(--shadow-card)] flex items-start justify-between gap-3">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Orders &amp; Gross Value
            </div>
            <div className="text-[24px] font-semibold font-mono tabular-nums text-[var(--text-primary)] mt-1">
              {data.total_orders}
            </div>
            <div className="text-[12px] font-mono text-blue-600 dark:text-blue-400 font-medium mt-0.5 tabular-nums">
              ${Number(data.total_revenue || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })} dispatched
            </div>
          </div>
          <div className="w-10 h-10 rounded-[9px] bg-blue-500/12 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
            <DollarSign className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-4 shadow-[var(--shadow-card)] flex items-start justify-between gap-3">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Fulfillment Success Rate
            </div>
            <div className="text-[24px] font-semibold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 mt-1">
              {successRate}%
            </div>
            <div className="text-[12px] text-[var(--text-secondary)] mt-0.5">
              {data.completed_orders} dispatched · {data.pending_orders} in flight
            </div>
          </div>
          <div className="w-10 h-10 rounded-[9px] bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-4 shadow-[var(--shadow-card)] flex items-start justify-between gap-3">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Pending Fraud &amp; Holds
            </div>
            <div className="text-[24px] font-semibold font-mono tabular-nums text-amber-600 dark:text-amber-400 mt-1">
              {data.held_orders}
            </div>
            <div className="text-[12px] text-[var(--text-secondary)] mt-0.5">
              {data.failed_orders ?? 0} failed / closed · {data.fraud_stats.escalation_rate}% hold rate
            </div>
          </div>
          <div className="w-10 h-10 rounded-[9px] bg-amber-500/12 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
            <ShieldAlert className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-4 shadow-[var(--shadow-card)] flex items-start justify-between gap-3">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Avg Lifecycle Latency
            </div>
            <div className="text-[24px] font-semibold font-mono tabular-nums text-purple-600 dark:text-purple-400 mt-1">
              {formatDuration(avgLatencyMs)}
            </div>
            <div className="text-[12px] text-[var(--text-secondary)] mt-0.5">
              {data.retry_stats?.retried_orders ?? 0} retried · {data.retry_stats?.outbox_pending ?? 0} outbox queued
            </div>
          </div>
          <div className="w-10 h-10 rounded-[9px] bg-purple-500/12 text-purple-600 dark:text-purple-400 flex items-center justify-center shrink-0">
            <Clock className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Prominent Row: Interactive Workflow Canvas Spotlight + Actionable Exceptions/Inventory */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-8 min-w-0 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
                Live Pipeline Inspector {activeCanvasOrderId ? `· ${activeCanvasOrderId}` : ""}
              </h2>
              <p className="text-[12px] text-[var(--text-secondary)]">
                Select a recent order to inspect its executed stage topology, timings, and branch paths.
              </p>
            </div>
            <div className="flex items-center gap-1.5 flex-wrap">
              {(recentOrders?.items || []).slice(0, 4).map((ord) => (
                <button
                  key={ord.order_id}
                  type="button"
                  onClick={() => setPreviewOrderId(ord.order_id)}
                  className={`px-2.5 py-1 rounded-[6px] font-mono text-[11px] border transition-colors cursor-pointer ${activeCanvasOrderId === ord.order_id
                      ? "bg-[var(--accent-primary)] text-white border-[var(--accent-primary)]"
                      : "bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-default)] hover:border-[var(--border-strong)]"
                    }`}
                >
                  {ord.order_id}
                </button>
              ))}
              {activeCanvasOrderId && (
                <Button
                  size="sm"
                  variant="secondary"
                  rightIcon={<ArrowRight className="w-3.5 h-3.5" />}
                  onClick={() => onViewOrder(activeCanvasOrderId)}
                >
                  Full Order
                </Button>
              )}
            </div>
          </div>

          <FulfillmentCanvas orderDetails={spotlightOrder || null} isStaff heightClass="h-[310px]" />
        </div>

        {/* Right Operations Column: Actionable Exceptions & Inventory Pulse */}
        <div className="lg:col-span-4 min-w-0 space-y-5">
          <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-5 shadow-[var(--shadow-card)] space-y-3">
            <SectionHeader
              title="Actionable Exceptions"
              description="Live items needing auditor or operator attention."
            />
            <div className="space-y-2">
              <button
                type="button"
                onClick={onNavigateToFraud}
                className="w-full p-3 rounded-[8px] border border-amber-500/30 bg-amber-500/8 hover:bg-amber-500/12 flex items-center justify-between text-left transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-2.5">
                  <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0" />
                  <div>
                    <div className="text-[13px] font-semibold text-[var(--text-primary)]">
                      Fraud Review Queue
                    </div>
                    <div className="text-[11px] text-[var(--text-secondary)]">
                      Deterministic holds awaiting sign-off
                    </div>
                  </div>
                </div>
                <Badge tone={data.held_orders > 0 ? "warning" : "success"} mono>
                  {data.held_orders}
                </Badge>
              </button>

              {onNavigateToExceptions && (
                <button
                  type="button"
                  onClick={onNavigateToExceptions}
                  className="w-full p-3 rounded-[8px] border border-[var(--border-default)] hover:bg-[var(--bg-hover)] flex items-center justify-between text-left transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-2.5">
                    <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
                    <div>
                      <div className="text-[13px] font-semibold text-[var(--text-primary)]">
                        Fulfillment Exceptions
                      </div>
                      <div className="text-[11px] text-[var(--text-secondary)]">
                        Out of stock, retries &amp; dead-letter
                      </div>
                    </div>
                  </div>
                  <Badge tone="neutral" mono>
                    {(data.failed_orders ?? 0) + data.held_orders}
                  </Badge>
                </button>
              )}
            </div>
          </div>

          <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-5 shadow-[var(--shadow-card)] space-y-3">
            <div className="flex items-start justify-between gap-2">
              <SectionHeader
                title="Warehouse Availability"
                description={`${lowStockItems.length} SKU(s) at or below threshold`}
              />
              <InventoryShelvesIllustration className="w-16 h-11 shrink-0" />
            </div>

            <div className="space-y-2.5">
              {products.slice(0, 4).map((p) => {
                const maxCap = Math.max(p.on_hand_quantity ?? p.stock_quantity, 50);
                const pct = Math.min(100, Math.round((p.stock_quantity / maxCap) * 100));
                return (
                  <div key={p.sku} className="space-y-1 text-[12px]">
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-semibold text-[var(--text-primary)]">
                        {p.sku}
                      </span>
                      <span className="font-mono text-[11px] tabular-nums text-[var(--text-secondary)]">
                        {p.stock_quantity} avail · {p.reserved_quantity ?? 0} rsv
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-[var(--bg-subtle)] overflow-hidden">
                      <div
                        className={`h-full rounded-full ${p.stock_quantity === 0
                            ? "bg-red-500"
                            : p.stock_quantity <= 10
                              ? "bg-amber-500"
                              : "bg-teal-500"
                          }`}
                        style={{ width: `${Math.max(4, pct)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            {onNavigateToInventory && (
              <Button
                size="sm"
                variant="secondary"
                leftIcon={<Boxes className="w-3.5 h-3.5" />}
                onClick={onNavigateToInventory}
                className="w-full"
              >
                Open Warehouse Inventory
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* Bottom Asymmetric Analytical Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 min-w-0 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-5 shadow-[var(--shadow-card)]">
          <SectionHeader
            title="Fulfillment Volume & Revenue Trend"
            description="Persisted orders per day across the active 30-day window."
            className="mb-4"
            actions={
              onNavigateToAnalytics && (
                <Button size="sm" variant="ghost" onClick={onNavigateToAnalytics}>
                  Explore Charts
                </Button>
              )
            }
          />
          {dailySeries.length === 0 ? (
            <EmptyState title="No order series recorded yet" />
          ) : dailySeries.length < 2 ? (
            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={dailySeries} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border-default)" vertical={false} />
                  <XAxis dataKey="date" tick={{ fontSize: 11, fill: "var(--text-secondary)" }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "var(--text-secondary)" }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "var(--bg-surface)",
                      border: "1px solid var(--border-default)",
                      borderRadius: "8px",
                      fontSize: "12px",
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: "12px" }} />
                  <Bar dataKey="orders" name="Total Orders" fill="#2563EB" radius={[4, 4, 0, 0]} maxBarSize={48} />
                  <Bar dataKey="dispatched" name="Dispatched" fill="#059669" radius={[4, 4, 0, 0]} maxBarSize={48} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={dailySeries} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                  <defs>
                    <linearGradient id="cmdDispatched" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#059669" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#059669" stopOpacity={0} />
                    </linearGradient>
                    <linearGradient id="cmdOrders" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#2563EB" stopOpacity={0.25} />
                      <stop offset="95%" stopColor="#2563EB" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border-default)" vertical={false} />
                  <XAxis dataKey="date" tick={{ fontSize: 11, fill: "var(--text-secondary)" }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "var(--text-secondary)" }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "var(--bg-surface)",
                      border: "1px solid var(--border-default)",
                      borderRadius: "8px",
                      fontSize: "12px",
                    }}
                  />
                  <Area type="monotone" dataKey="orders" name="Total Orders" stroke="#2563EB" fill="url(#cmdOrders)" strokeWidth={2} />
                  <Area type="monotone" dataKey="dispatched" name="Dispatched" stroke="#059669" fill="url(#cmdDispatched)" strokeWidth={2} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="lg:col-span-5 min-w-0 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-5 shadow-[var(--shadow-card)]">
          <SectionHeader
            title="Recent Fulfillment Activity"
            description="Latest persisted pipeline events."
            className="mb-3"
          />
          {data.recent_activity.length === 0 ? (
            <EmptyState title="No recent activity" icon={<Activity className="w-5 h-5" />} />
          ) : (
            <div className="divide-y divide-[var(--border-default)] border border-[var(--border-default)] rounded-[8px] max-h-60 overflow-y-auto">
              {data.recent_activity.map((ev) => (
                <button
                  key={ev.id}
                  type="button"
                  onClick={() => onViewOrder(ev.order_id)}
                  className="w-full text-left px-3.5 py-2.5 hover:bg-[var(--bg-hover)] transition-colors flex items-center justify-between gap-2 cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-mono text-[11px] font-semibold text-blue-600 dark:text-blue-400">
                        {ev.order_id}
                      </span>
                      <Badge tone="neutral">{ev.agent_name}</Badge>
                      <StatusBadge status={ev.status} />
                    </div>
                    <div className="text-[12px] text-[var(--text-secondary)] truncate mt-0.5">
                      {ev.message}
                    </div>
                  </div>
                  <span className="font-mono text-[11px] text-[var(--text-muted)] shrink-0">
                    {ev.execution_time_ms} ms
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
