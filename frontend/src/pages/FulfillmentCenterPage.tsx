import React, { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Kanban, List, RefreshCw } from "lucide-react";
import { ApiError, fetchOrderDetails, fetchOrdersPaginated } from "../api";
import { queryKeys } from "../api/queryClient";
import { FulfillmentCanvas } from "../components/FulfillmentCanvas";
import { DeliveryTruckIllustration } from "../components/illustrations/LogisticsIllustrations";
import type { OrderSummary } from "../types";
import {
  Badge,
  Button,
  DataTable,
  Drawer,
  EmptyState,
  ErrorState,
  PageHeader,
  Skeleton,
  StatusBadge,
} from "../components/ui";
import type { ColumnDef } from "../components/ui/DataTable";

interface FulfillmentCenterPageProps {
  onViewOrder: (orderId: string) => void;
  onRequireAuth?: () => void;
  userRole?: string | null;
}

const LANES = [
  {
    id: "queued",
    title: "Awaiting Processing",
    statuses: ["RECEIVED"],
    accent: "border-t-blue-500",
  },
  {
    id: "active",
    title: "Active Fulfillment",
    statuses: ["VALIDATED", "RESERVED", "FRAUD_CHECKED", "PRICED", "RETRYING"],
    accent: "border-t-indigo-500",
  },
  {
    id: "held",
    title: "Fraud Held",
    statuses: ["HELD", "HELD_FOR_REVIEW"],
    accent: "border-t-amber-500",
  },
  {
    id: "dispatched",
    title: "Dispatched",
    statuses: ["DISPATCHED"],
    accent: "border-t-emerald-600",
  },
  {
    id: "exceptions",
    title: "Failed & Shortages",
    statuses: ["OUT_OF_STOCK", "FAILED_VALIDATION", "DEAD_LETTER", "FAILED", "REJECTED_FRAUD", "CANCELLED"],
    accent: "border-t-red-600",
  },
];

export const FulfillmentCenterPage: React.FC<FulfillmentCenterPageProps> = ({
  onViewOrder,
  onRequireAuth,
  userRole,
}) => {
  const [viewMode, setViewMode] = useState<"board" | "table">("board");
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const isStaff = userRole === "admin" || userRole === "fraud_auditor";

  const { data, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: queryKeys.orders({ fulfillmentBoard: true, limit: 80 }),
    queryFn: ({ signal }) => fetchOrdersPaginated({ limit: 80, offset: 0, signal }),
    refetchInterval: 20_000,
  });

  const { data: selectedDetails, isLoading: detailsLoading } = useQuery({
    queryKey: queryKeys.orderDetails(selectedOrderId || "__none__"),
    queryFn: ({ signal }) => fetchOrderDetails(selectedOrderId!, signal),
    enabled: Boolean(selectedOrderId),
  });

  const orders = useMemo(() => data?.items ?? [], [data]);

  const grouped = useMemo(() => {
    return LANES.map((lane) => ({
      ...lane,
      items: orders.filter((o) => lane.statuses.includes(o.status)),
    }));
  }, [orders]);

  const columns: ColumnDef<OrderSummary>[] = [
    {
      key: "order_id",
      header: "Order ID",
      render: (o) => <span className="font-mono font-semibold text-blue-600">{o.order_id}</span>,
    },
    {
      key: "customer",
      header: "Customer",
      render: (o) => o.customer_name || o.customer_id,
    },
    {
      key: "status",
      header: "Stage",
      render: (o) => <StatusBadge status={o.status} />,
    },
    {
      key: "amount",
      header: "Value",
      align: "right",
      render: (o) => <span className="font-mono tabular-nums">${Number(o.final_amount || 0).toFixed(2)}</span>,
    },
    {
      key: "tracking",
      header: "Tracking",
      render: (o) => <span className="font-mono text-[12px]">{o.tracking_id || "—"}</span>,
    },
  ];

  const isAuthError = error instanceof ApiError && (error.status === 401 || error.status === 403);

  return (
    <div className="space-y-5 animate-page-enter">
      <PageHeader
        title="Fulfillment Center"
        description="Read-only operational stage board grouped by backend state machine transitions. Click any order to inspect its interactive workflow canvas."
        actions={
          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-[7px] border border-[var(--border-default)] bg-[var(--bg-surface)] p-0.5">
              <button
                type="button"
                onClick={() => setViewMode("board")}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-[5px] text-[12px] font-medium cursor-pointer ${
                  viewMode === "board" ? "bg-[var(--accent-primary)] text-white" : "text-[var(--text-secondary)]"
                }`}
              >
                <Kanban className="w-3.5 h-3.5" />
                Board
              </button>
              <button
                type="button"
                onClick={() => setViewMode("table")}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-[5px] text-[12px] font-medium cursor-pointer ${
                  viewMode === "table" ? "bg-[var(--accent-primary)] text-white" : "text-[var(--text-secondary)]"
                }`}
              >
                <List className="w-3.5 h-3.5" />
                Table
              </button>
            </div>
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
            {error instanceof Error ? error.message : "Authentication required."}
          </div>
          {onRequireAuth && (
            <Button size="sm" variant="primary" onClick={onRequireAuth}>
              Sign In
            </Button>
          )}
        </div>
      ) : error ? (
        <ErrorState
          message={error instanceof Error ? error.message : "Failed to load fulfillment board"}
          onRetry={() => refetch()}
        />
      ) : isLoading ? (
        <Skeleton className="h-96 w-full" />
      ) : viewMode === "table" ? (
        <DataTable
          columns={columns}
          rows={orders}
          rowKey={(o) => o.order_id}
          onRowClick={(o) => setSelectedOrderId(o.order_id)}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-4 items-start">
          {grouped.map((lane) => (
            <div
              key={lane.id}
              className={`bg-[var(--bg-surface)] border border-[var(--border-default)] border-t-4 ${lane.accent} rounded-[10px] shadow-[var(--shadow-card)] overflow-hidden`}
            >
              <div className="px-3.5 py-2.5 border-b border-[var(--border-default)] flex items-center justify-between bg-[var(--bg-hover)]">
                <span className="text-[12px] font-semibold text-[var(--text-primary)]">
                  {lane.title}
                </span>
                <Badge tone="neutral" mono>
                  {lane.items.length}
                </Badge>
              </div>
              <div className="p-2.5 space-y-2.5 max-h-[560px] overflow-y-auto">
                {lane.items.length === 0 ? (
                  <div className="py-6 text-center text-[11px] text-[var(--text-muted)]">
                    No orders in stage
                  </div>
                ) : (
                  lane.items.map((ord) => (
                    <button
                      key={ord.order_id}
                      type="button"
                      onClick={() => setSelectedOrderId(ord.order_id)}
                      className="w-full p-3 rounded-[8px] border border-[var(--border-default)] hover:border-[var(--accent-primary)] hover:bg-[var(--bg-hover)] text-left transition-all cursor-pointer space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="font-mono text-[12px] font-semibold text-blue-600 dark:text-blue-400">
                          {ord.order_id}
                        </span>
                        <span className="font-mono text-[11px] font-semibold tabular-nums">
                          ${Number(ord.final_amount || 0).toFixed(2)}
                        </span>
                      </div>
                      <div className="text-[12px] font-medium text-[var(--text-primary)] truncate">
                        {ord.customer_name || ord.customer_id}
                      </div>
                      <div className="flex items-center justify-between gap-1.5 pt-0.5">
                        <StatusBadge status={ord.status} />
                        {ord.item_count ? (
                          <span className="text-[10px] font-mono text-[var(--text-muted)]">
                            {ord.item_count} item(s)
                          </span>
                        ) : null}
                      </div>
                      <div className="text-[10px] font-mono text-[var(--text-muted)]">
                        {new Date(ord.created_at).toLocaleString()}
                      </div>
                    </button>
                  ))
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Fulfillment Stage & Workflow Canvas Inspector Drawer */}
      <Drawer
        open={Boolean(selectedOrderId)}
        onClose={() => setSelectedOrderId(null)}
        title={`Fulfillment Tracking · ${selectedOrderId || ""}`}
      >
        {detailsLoading ? (
          <Skeleton className="h-72 w-full" />
        ) : !selectedDetails ? (
          <EmptyState title="Order details unavailable" />
        ) : (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <StatusBadge status={selectedDetails.status} />
              <DeliveryTruckIllustration className="w-20 h-12" />
            </div>

            <FulfillmentCanvas
              orderDetails={selectedDetails}
              isStaff={isStaff}
              heightClass="h-[260px]"
            />

            {selectedDetails.shipment && (
              <div className="p-3 rounded-[8px] border border-emerald-500/30 bg-emerald-500/8 text-[12px] space-y-1">
                <div className="font-semibold text-emerald-700 dark:text-emerald-300">
                  Carrier Assignment Recorded ({selectedDetails.shipment.carrier})
                </div>
                <div className="font-mono">
                  Reference: {selectedDetails.shipment.tracking_id} · {selectedDetails.shipment.shipping_method}
                </div>
              </div>
            )}

            <Button
              variant="primary"
              className="w-full"
              rightIcon={<ArrowRight className="w-3.5 h-3.5" />}
              onClick={() => {
                const target = selectedOrderId!;
                setSelectedOrderId(null);
                onViewOrder(target);
              }}
            >
              Open Dedicated Order Details
            </Button>
          </div>
        )}
      </Drawer>
    </div>
  );
};
