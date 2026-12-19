import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, ArrowUpRight, Box, CalendarDays, ChartNoAxesCombined, ClipboardList, PackageCheck, Plus, RefreshCw, ScanLine, ShieldCheck, Truck } from "lucide-react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ApiError, fetchAnalyticsOverview, fetchDashboardAnalytics, fetchOrdersPaginated, fetchProducts } from "../api";
import { queryKeys } from "../api/queryClient";
import { Button, Skeleton, StatusBadge } from "../components/ui";

interface DashboardPageProps {
  onViewOrder: (orderId: string) => void;
  onNavigateToFraud: () => void;
  onNavigateToExceptions?: () => void;
  onNavigateToAnalytics?: () => void;
  onNavigateToInventory?: () => void;
  onNavigateToCreate?: () => void;
  onRequireAuth?: () => void;
  onFilterOrders: (status: string) => void;
}

const stages = [
  { status: "RECEIVED", label: "Received", icon: ClipboardList },
  { status: "VALIDATED", label: "Validated", icon: ScanLine },
  { status: "RESERVED", label: "Reserved", icon: Box },
  { status: "FRAUD_CHECKED", label: "Risk checked", icon: ShieldCheck },
  { status: "PRICED", label: "Priced", icon: PackageCheck },
  { status: "DISPATCHED", label: "Dispatched", icon: Truck },
];
const number = new Intl.NumberFormat();
const money = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const dateLabel = (value: string) => new Date(`${value.slice(0, 10)}T00:00:00Z`).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });

function Unavailable({ error, retry, signIn }: { error: unknown; retry: () => void; signIn?: () => void }) {
  const auth = error instanceof ApiError && error.status === 401;
  return (
    <div className="of-widget-empty" role="status">
      <p>{error instanceof Error ? error.message : "This data is unavailable."}</p>
      <Button size="sm" variant="secondary" onClick={auth && signIn ? signIn : retry}>{auth && signIn ? "Sign in" : "Retry"}</Button>
    </div>
  );
}

export function DashboardPage({
  onViewOrder, onNavigateToFraud, onNavigateToExceptions, onNavigateToAnalytics,
  onNavigateToInventory, onNavigateToCreate, onRequireAuth, onFilterOrders,
}: DashboardPageProps) {
  const [days, setDays] = useState(30);
  const trend = useQuery({
    queryKey: queryKeys.analyticsOverview(days),
    queryFn: ({ signal }) => fetchAnalyticsOverview(days, signal),
    refetchInterval: 30_000,
  });
  const signals = useQuery({
    queryKey: queryKeys.dashboardAnalytics,
    queryFn: ({ signal }) => fetchDashboardAnalytics(signal),
    refetchInterval: 30_000,
  });
  const orders = useQuery({
    queryKey: queryKeys.orders({ dashboard: true, limit: 6 }),
    queryFn: ({ signal }) => fetchOrdersPaginated({ limit: 6, signal }),
  });
  const products = useQuery({
    queryKey: queryKeys.products(),
    queryFn: ({ signal }) => fetchProducts({ signal }),
  });
  const summary = trend.data?.summary;
  const series = trend.data?.daily_trends ?? [];
  const statuses = new Map(trend.data?.status_distribution.map((entry) => [entry.status, entry.count]));
  const watch = products.data?.filter((product) => product.is_active && product.stock_quantity <= (product.low_stock_threshold ?? 10));
  const attention = signals.data?.exception_breakdown?.filter((entry) => entry.count > 0) ?? [];
  const refreshing = trend.isFetching || signals.isFetching || orders.isFetching || products.isFetching;
  const lastSync = trend.dataUpdatedAt ? new Date(trend.dataUpdatedAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : null;
  const orderChange = summary ? summary.total_orders - summary.previous_period_orders : undefined;
  const metrics = [
    { label: "Orders received", value: summary && number.format(summary.total_orders), note: orderChange === undefined ? "Previous period" : `${orderChange > 0 ? "+" : ""}${number.format(orderChange)} vs previous period` },
    { label: "In fulfillment", value: summary && number.format(summary.in_progress), note: "Orders still processing" },
    { label: "Dispatched", value: summary && number.format(summary.dispatched_orders), note: summary?.total_orders ? `${summary.success_rate_pct}% of orders` : "Share of orders" },
    { label: "Dispatched order value", value: summary && money.format(summary.total_value), note: "Based on recorded order totals" },
  ];

  return (
    <div className="of-overview animate-page-enter">
      <section className="of-overview__hero">
        <div>
          <p className="of-kicker"><span /> Operations overview</p>
          <h1>Fulfillment overview</h1>
          <p>Orders, exceptions, and the state of your inventory.</p>
        </div>
        <img src="/warehouse-editorial.webp" alt="" />
        <div className="of-overview__actions">
          {onNavigateToCreate && <Button variant="primary" leftIcon={<Plus size={15} />} onClick={onNavigateToCreate}>New order</Button>}
        </div>
      </section>
      <div className="of-overview__toolbar">
        <label><CalendarDays size={16} /><select value={days} onChange={(event) => setDays(Number(event.target.value))} aria-label="Reporting period">
          <option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option>
        </select></label>
        <div>
          {lastSync && <span role={trend.isError ? "status" : undefined}>{trend.isError ? "Showing saved data" : `Synced at ${lastSync}`}</span>}
          <Button size="sm" variant="secondary" disabled={refreshing} leftIcon={<RefreshCw size={14} />} onClick={() => {
            void Promise.all([trend.refetch(), signals.refetch(), orders.refetch(), products.refetch()]);
          }}>Refresh</Button>
        </div>
      </div>
      <section className="of-panel" aria-label="Order totals">
        <div className="of-kpis">
          {metrics.map((item) => <div key={item.label}>
            <span>{item.label}</span>
            {trend.isPending ? <Skeleton className="h-9 w-20 my-1" /> : <strong>{item.value ?? "—"}</strong>}
            <small>{item.note}</small>
          </div>)}
        </div>
        {trend.isError && <Unavailable error={trend.error} retry={() => void trend.refetch()} signIn={onRequireAuth} />}
      </section>
      <section className="of-panel">
        <div className="of-panel__heading"><div><h2>Fulfillment pipeline</h2><p>Orders by current stage within the selected period</p></div></div>
        <div className="of-pipeline">
          {stages.map(({ status, label, icon: Icon }) => (
            <button type="button" key={status} disabled={!trend.data} onClick={() => onFilterOrders(status)}>
              <span className="of-pipeline__icon"><Icon size={16} /></span>
              <span>{label}</span>
              <strong>{trend.data ? number.format(statuses.get(status) ?? 0) : "—"}</strong>
              <ArrowUpRight size={15} className="of-pipeline__arrow" />
            </button>
          ))}
        </div>
      </section>
      <div className="of-dashboard-grid">
        <section className="of-panel">
          <div className="of-panel__heading">
            <div><h2>Order volume and dispatches</h2><p>Orders received and dispatched by order date</p></div>
            {onNavigateToAnalytics && <button className="of-text-action" onClick={onNavigateToAnalytics}>Analytics <ArrowRight size={15} /></button>}
          </div>
          {trend.isPending ? <Skeleton className="h-60 m-5" /> : series.length ? (
            <>
              <div className="of-chart-key"><span>Orders received</span><span>Dispatched</span></div>
              <div className="of-chart" aria-label={`${series.length} days with recorded orders. ${summary?.total_orders} received and ${summary?.dispatched_orders} dispatched in the reporting period.`} role="img">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={series} margin={{ left: -15, right: 14, top: 10, bottom: 8 }}>
                    <CartesianGrid vertical={false} stroke="var(--border-default)" />
                    <XAxis dataKey="date" tickFormatter={dateLabel} tick={{ fill: "var(--text-muted)", fontSize: 11 }} axisLine={false} tickLine={false} minTickGap={22} />
                    <YAxis allowDecimals={false} tick={{ fill: "var(--text-muted)", fontSize: 11 }} axisLine={false} tickLine={false} />
                    <Tooltip labelFormatter={(value) => dateLabel(String(value))} contentStyle={{ background: "var(--bg-surface)", color: "var(--text-primary)", border: "1px solid var(--border-default)" }} />
                    <Area dataKey="orders" name="Received" type="monotone" stroke="var(--accent-primary)" fill="var(--accent-tint)" strokeWidth={2} isAnimationActive={false} />
                    <Area dataKey="dispatched" name="Dispatched" type="monotone" stroke="var(--status-warning)" fill="transparent" strokeWidth={2} isAnimationActive={false} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </>
          ) : <div className="of-widget-empty"><ChartNoAxesCombined size={24} /><p>{trend.isError ? "The volume trend is unavailable." : "No orders were recorded for this period."}</p></div>}
        </section>
        <section className="of-panel of-attention">
          <div className="of-panel__heading"><div><h2>Needs attention</h2><p>Current exceptions and inventory risks</p></div></div>
          {signals.isPending && <Skeleton className="h-20 m-4" />}
          {signals.isError && <Unavailable error={signals.error} retry={() => void signals.refetch()} signIn={onRequireAuth} />}
          {signals.data && (
            <div className="of-attention__list">
              {attention.length ? attention.slice(0, 4).map((entry) => (
                <button key={entry.status} type="button" onClick={() => onFilterOrders(entry.status)}><span>{entry.label}</span><strong>{entry.count}</strong><ArrowRight size={14} /></button>
              )) : <p>No active exceptions.</p>}
            </div>
          )}
          {products.isError && <Unavailable error={products.error} retry={() => void products.refetch()} />}
          {watch && <button className="of-stock-link" onClick={onNavigateToInventory}><Box size={16} /><span>{watch.length} {watch.length === 1 ? "SKU" : "SKUs"} at or below threshold</span><ArrowRight size={15} /></button>}
          <div className="of-attention__actions">
            {onNavigateToFraud && <button className="of-text-action" onClick={onNavigateToFraud}>Risk review</button>}
            {onNavigateToExceptions && <button className="of-text-action" onClick={onNavigateToExceptions}>All exceptions</button>}
          </div>
        </section>
      </div>
      <section className="of-panel">
        <div className="of-panel__heading"><div><h2>Recent orders</h2><p>Latest submissions across all periods</p></div><button className="of-text-action" onClick={() => onFilterOrders("ALL")}>All orders <ArrowRight size={15} /></button></div>
        {orders.isPending && <Skeleton className="h-28 m-5" />}
        {orders.isError && <Unavailable error={orders.error} retry={() => void orders.refetch()} signIn={onRequireAuth} />}
        {orders.data && (orders.data.items.length ? <ul className="of-order-feed">
          {orders.data.items.map((order) => <li key={order.order_id}>
            <button type="button" onClick={() => onViewOrder(order.order_id)} aria-label={`Open order ${order.order_id}`}>
              <span className="font-mono">{order.order_id}</span><span>{order.customer_name || order.customer_id}</span>
              <StatusBadge status={order.status} /><ArrowUpRight size={15} />
            </button>
          </li>)}
        </ul> : <p className="of-widget-empty">There are no orders in this workspace yet.</p>)}
      </section>
    </div>
  );
}
