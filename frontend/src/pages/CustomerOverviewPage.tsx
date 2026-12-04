import React from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Bell, CheckCircle2, Package, Plus, ShoppingBag } from "lucide-react";
import { fetchNotifications, fetchOrdersPaginated, fetchProducts } from "../api";
import { queryKeys } from "../api/queryClient";
import {
  CategoryProductIllustration,
  DeliveryTruckIllustration,
  EmptyParcelIllustration,
} from "../components/illustrations/LogisticsIllustrations";
import { Button, SectionHeader, Skeleton, StatusBadge } from "../components/ui";

interface CustomerOverviewPageProps {
  customerEmail?: string | null;
  customerId?: string | null;
  onCreateOrder: () => void;
  onBrowseCatalog: () => void;
  onCreateWithSku: (sku: string) => void;
  onViewOrder: (orderId: string) => void;
  onViewNotifications: () => void;
}

export const CustomerOverviewPage: React.FC<CustomerOverviewPageProps> = ({
  customerEmail,
  customerId,
  onCreateOrder,
  onBrowseCatalog,
  onCreateWithSku,
  onViewOrder,
  onViewNotifications,
}) => {
  const { data: ordersPage, isLoading: ordersLoading } = useQuery({
    queryKey: queryKeys.orders({ customerHome: true, limit: 10 }),
    queryFn: ({ signal }) => fetchOrdersPaginated({ limit: 10, offset: 0, signal }),
  });

  const { data: products = [] } = useQuery({
    queryKey: queryKeys.products(),
    queryFn: ({ signal }) => fetchProducts({ signal }),
    staleTime: 60_000,
  });

  const { data: notifications = [] } = useQuery({
    queryKey: queryKeys.notifications,
    queryFn: ({ signal }) => fetchNotifications(5, signal),
  });

  const orders = ordersPage?.items ?? [];
  const totalOrders = ordersPage?.total ?? 0;
  const dispatchedCount = orders.filter((o) => o.status === "DISPATCHED").length;
  const inProgressCount = orders.filter((o) =>
    ["RECEIVED", "VALIDATED", "RESERVED", "FRAUD_CHECKED", "PRICED", "HELD", "HELD_FOR_REVIEW"].includes(
      o.status,
    ),
  ).length;

  return (
    <div className="space-y-6 animate-page-enter">
      {/* Friendly Storefront Welcome Hero */}
      <div className="rounded-[12px] bg-gradient-to-r from-[#0F1E3A] via-[#172C54] to-[#1E3A8A] text-white p-6 shadow-[var(--shadow-card)] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div className="space-y-2 max-w-xl">
          <div className="inline-flex items-center gap-2 px-2.5 py-0.5 rounded-full bg-white/10 border border-white/20 text-[11px] font-mono text-blue-100">
            Account {customerId || "Customer"} · {customerEmail}
          </div>
          <h1 className="text-[22px] font-semibold tracking-tight">
            Welcome to OrderFlow Storefront
          </h1>
          <p className="text-[13px] text-slate-200 leading-relaxed">
            Shop hardware inventory with real-time stock reservations, submit single or multi-item orders, and follow visual fulfillment tracking through dispatch.
          </p>
          <div className="pt-1 flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={onCreateOrder}
              className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-[7px] bg-blue-500 hover:bg-blue-400 text-white text-[12px] font-semibold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Place New Order
            </button>
            <button
              type="button"
              onClick={onBrowseCatalog}
              className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-[7px] bg-white/10 hover:bg-white/20 border border-white/20 text-white text-[12px] font-medium cursor-pointer"
            >
              <ShoppingBag className="w-3.5 h-3.5" />
              Browse Catalog
            </button>
          </div>
        </div>
        <DeliveryTruckIllustration className="w-32 h-20 shrink-0 hidden sm:block" />
      </div>

      {/* Customer Metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-4 shadow-[var(--shadow-card)] flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-[9px] bg-blue-500/12 text-blue-600 flex items-center justify-center">
            <Package className="w-5 h-5" />
          </div>
          <div>
            <div className="text-[11px] font-semibold uppercase text-[var(--text-muted)]">My Orders</div>
            <div className="text-[22px] font-semibold font-mono tabular-nums">{totalOrders}</div>
          </div>
        </div>
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-4 shadow-[var(--shadow-card)] flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-[9px] bg-emerald-500/12 text-emerald-600 flex items-center justify-center">
            <CheckCircle2 className="w-5 h-5" />
          </div>
          <div>
            <div className="text-[11px] font-semibold uppercase text-[var(--text-muted)]">Dispatched</div>
            <div className="text-[22px] font-semibold font-mono tabular-nums text-emerald-600">
              {dispatchedCount}
            </div>
          </div>
        </div>
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-4 shadow-[var(--shadow-card)] flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-[9px] bg-amber-500/12 text-amber-600 flex items-center justify-center">
            <Bell className="w-5 h-5" />
          </div>
          <div>
            <div className="text-[11px] font-semibold uppercase text-[var(--text-muted)]">Active / Pending</div>
            <div className="text-[22px] font-semibold font-mono tabular-nums">{inProgressCount}</div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Recent Orders */}
        <div className="lg:col-span-7 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-5 shadow-[var(--shadow-card)] space-y-4">
          <SectionHeader
            title="Recent Fulfillment Tracking"
            description="Click any order to inspect its live workflow canvas and carrier tracking."
          />
          {ordersLoading ? (
            <Skeleton className="h-44 w-full" />
          ) : orders.length === 0 ? (
            <div className="p-6 text-center space-y-3">
              <EmptyParcelIllustration className="w-16 h-16 mx-auto" />
              <div className="text-[14px] font-semibold">No orders placed yet</div>
              <Button size="sm" variant="primary" onClick={onCreateOrder}>
                Create Your First Order
              </Button>
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-default)] border border-[var(--border-default)] rounded-[8px]">
              {orders.slice(0, 6).map((ord) => (
                <button
                  key={ord.order_id}
                  type="button"
                  onClick={() => onViewOrder(ord.order_id)}
                  className="w-full p-3.5 flex items-center justify-between gap-3 hover:bg-[var(--bg-hover)] text-left cursor-pointer transition-colors"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[13px] font-semibold text-blue-600">
                        {ord.order_id}
                      </span>
                      <StatusBadge status={ord.status} />
                    </div>
                    <div className="text-[12px] text-[var(--text-secondary)] mt-0.5">
                      {ord.tracking_id
                        ? `Tracking: ${ord.tracking_id}`
                        : new Date(ord.created_at).toLocaleString()}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold tabular-nums text-[13px]">
                      ${Number(ord.final_amount || 0).toFixed(2)}
                    </span>
                    <ArrowRight className="w-4 h-4 text-[var(--text-muted)]" />
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Notifications + Featured Products */}
        <div className="lg:col-span-5 space-y-5">
          <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-5 shadow-[var(--shadow-card)] space-y-3">
            <SectionHeader
              title="Order Updates"
              actions={
                <Button size="sm" variant="ghost" onClick={onViewNotifications}>
                  View All
                </Button>
              }
            />
            {notifications.length === 0 ? (
              <div className="text-[12px] text-[var(--text-secondary)] py-3">
                No order notifications yet. Updates appear automatically as orders progress.
              </div>
            ) : (
              <div className="space-y-2">
                {notifications.slice(0, 3).map((n) => (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => onViewOrder(n.order_id)}
                    className="w-full p-2.5 rounded-[7px] border border-[var(--border-default)] hover:bg-[var(--bg-hover)] text-left cursor-pointer"
                  >
                    <div className="text-[12px] font-semibold text-[var(--text-primary)] truncate">
                      {n.subject}
                    </div>
                    <div className="text-[11px] text-[var(--text-secondary)] truncate mt-0.5">
                      {n.body}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-5 shadow-[var(--shadow-card)] space-y-3">
            <SectionHeader
              title="In-Stock Hardware Highlights"
              actions={
                <Button size="sm" variant="ghost" onClick={onBrowseCatalog}>
                  All Products
                </Button>
              }
            />
            <div className="space-y-2">
              {products
                .filter((p) => p.stock_quantity > 0)
                .slice(0, 3)
                .map((p) => (
                  <div
                    key={p.sku}
                    className="p-2.5 rounded-[8px] border border-[var(--border-default)] flex items-center justify-between gap-2.5"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <CategoryProductIllustration category={p.category} className="w-9 h-9 shrink-0" />
                      <div className="min-w-0">
                        <div className="text-[12px] font-semibold truncate">{p.name}</div>
                        <div className="text-[11px] font-mono text-[var(--text-secondary)]">
                          ${Number(p.price).toFixed(2)} · {p.stock_quantity} left
                        </div>
                      </div>
                    </div>
                    <Button size="sm" variant="secondary" onClick={() => onCreateWithSku(p.sku)}>
                      Order
                    </Button>
                  </div>
                ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
