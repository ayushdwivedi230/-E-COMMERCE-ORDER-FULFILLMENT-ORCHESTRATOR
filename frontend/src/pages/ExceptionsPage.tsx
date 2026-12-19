import React, { useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, RefreshCw, RotateCcw, ShieldAlert, XCircle } from "lucide-react";
import { ApiError, cancelOrder, fetchAuthCapabilities, fetchOrdersPaginated, retryOrder } from "../api";
import { queryKeys } from "../api/queryClient";
import type { OrderSummary } from "../types";
import {
  Badge,
  Button,
  ConfirmDialog,
  DataTable,
  EmptyState,
  ErrorState,
  PageHeader,
  Pagination,
  SearchField,
  Skeleton,
  StatusBadge,
  Tabs,
  useToast,
} from "../components/ui";
import type { ColumnDef } from "../components/ui/DataTable";

interface ExceptionsPageProps {
  userRole?: string | null;
  onViewOrder: (orderId: string) => void;
  onNavigateToFraud: () => void;
  onRequireAuth?: () => void;
}

const EXCEPTION_ALL =
  "HELD,HELD_FOR_REVIEW,OUT_OF_STOCK,FAILED_VALIDATION,RETRYING,DEAD_LETTER,FAILED";

const PAGE_LIMIT = 15;

export const ExceptionsPage: React.FC<ExceptionsPageProps> = ({
  userRole,
  onViewOrder,
  onNavigateToFraud,
  onRequireAuth,
}) => {
  const { pushToast } = useToast();
  const qc = useQueryClient();
  const isAdmin = userRole === "admin";
  const { data: capabilities } = useQuery({
    queryKey: queryKeys.capabilities,
    queryFn: fetchAuthCapabilities,
    enabled: isAdmin,
  });

  const [category, setCategory] = useState<string>(EXCEPTION_ALL);
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const [actionTarget, setActionTarget] = useState<{
    type: "retry" | "cancel";
    order: OrderSummary;
  } | null>(null);

  const queryParams = {
    limit: PAGE_LIMIT,
    offset,
    status: category,
    q: search.trim() || undefined,
    sort_by: "created_at" as const,
    sort_order: "desc" as const,
  };

  const {
    data: page,
    isLoading,
    isFetching,
    error,
    refetch,
  } = useQuery({
    queryKey: queryKeys.orders({ exceptions: true, ...queryParams }),
    queryFn: ({ signal }) => fetchOrdersPaginated({ ...queryParams, signal }),
    placeholderData: keepPreviousData,
  });

  const retryMutation = useMutation({
    mutationFn: (orderId: string) => retryOrder(orderId),
    onSuccess: async (res) => {
      setActionTarget(null);
      await qc.invalidateQueries({ queryKey: ["orders"] });
      await qc.invalidateQueries({ queryKey: queryKeys.operationsQueue });
      pushToast("info", "Retry Dispatched", res.message);
    },
    onError: (err: unknown) => {
      setActionTarget(null);
      pushToast(
        "error",
        "Safe Retry Refused",
        err instanceof Error ? err.message : "Failed to dispatch retry",
      );
    },
  });

  const cancelMutation = useMutation({
    mutationFn: (orderId: string) =>
      cancelOrder(orderId, "Cancelled via Exceptions & Recovery console."),
    onSuccess: async (res) => {
      setActionTarget(null);
      await qc.invalidateQueries({ queryKey: ["orders"] });
      await qc.invalidateQueries({ queryKey: ["products"] });
      pushToast("success", "Order Cancelled", res.message);
    },
    onError: (err: unknown) => {
      setActionTarget(null);
      pushToast(
        "error",
        "Cancellation Refused",
        err instanceof Error ? err.message : "Failed to cancel order",
      );
    },
  });

  const rows = page?.items ?? [];
  const total = page?.total ?? 0;

  const columns: ColumnDef<OrderSummary>[] = [
    {
      key: "order_id",
      header: "Order ID",
      render: (r) => (
        <span className="font-mono text-[12px] font-semibold text-[var(--accent-primary)]">
          {r.order_id}
        </span>
      ),
    },
    {
      key: "customer",
      header: "Customer",
      render: (r) => (
        <div>
          <div className="text-[13px] font-medium text-[var(--text-primary)]">
            {r.customer_name || r.customer_id}
          </div>
          <div className="text-[11px] font-mono text-[var(--text-muted)]">{r.customer_id}</div>
        </div>
      ),
    },
    {
      key: "status",
      header: "Exception State",
      render: (r) => <StatusBadge status={r.status} />,
    },
    {
      key: "reason",
      header: "Failure / Hold Reason",
      render: (r) => (
        <span className="text-[12px] text-[var(--text-secondary)] block max-w-md truncate">
          {r.hold_reason || "See event timeline for state details."}
        </span>
      ),
    },
    {
      key: "amount",
      header: "Value",
      align: "right",
      render: (r) => (
        <span className="font-mono tabular-nums text-[12px] font-semibold">
          ${Number(r.final_amount || 0).toFixed(2)}
        </span>
      ),
    },
    {
      key: "actions",
      header: "Safe Next Step",
      align: "right",
      render: (r) => (
        <div
          className="flex items-center justify-end gap-1.5"
          onClick={(e) => e.stopPropagation()}
        >
          {(r.status === "HELD" || r.status === "HELD_FOR_REVIEW") && (
            <Button
              size="sm"
              variant="secondary"
              leftIcon={<ShieldAlert className="w-3.5 h-3.5" />}
              onClick={onNavigateToFraud}
            >
              Fraud Console
            </Button>
          )}
          {isAdmin && capabilities?.async_order_processing && r.status === "RETRYING" && (
            <Button
              size="sm"
              variant="secondary"
              leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
              onClick={() => setActionTarget({ type: "retry", order: r })}
            >
              Retry
            </Button>
          )}
          {isAdmin &&
            ["OUT_OF_STOCK", "RETRYING", "HELD", "HELD_FOR_REVIEW"].includes(r.status) && (
              <Button
                size="sm"
                variant="danger"
                leftIcon={<XCircle className="w-3.5 h-3.5" />}
                onClick={() => setActionTarget({ type: "cancel", order: r })}
              >
                Cancel
              </Button>
            )}
          {["FAILED", "DEAD_LETTER", "FAILED_VALIDATION"].includes(r.status) && (
            <Badge tone="neutral" mono>
              TERMINAL
            </Badge>
          )}
        </div>
      ),
    },
  ];

  const isAuthError =
    error instanceof ApiError && (error.status === 401 || error.status === 403);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Fulfillment Exceptions & Recovery"
        description="Monitor holds, stock shortages, validation failures, worker retries, and dead-letter orders with state-machine-enforced recovery actions."
        meta={
          <Badge tone={total > 0 ? "warning" : "success"} mono>
            {total} OPEN
          </Badge>
        }
        actions={
          <Button
            variant="secondary"
            size="sm"
            loading={isFetching}
            leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
            onClick={() => refetch()}
          >
            Refresh
          </Button>
        }
      />

      <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[6px] p-4 flex flex-wrap items-center justify-between gap-3 shadow-[var(--shadow-subtle)]">
        <Tabs
          value={category}
          onChange={(v) => {
            setCategory(v);
            setOffset(0);
          }}
          items={[
            { id: EXCEPTION_ALL, label: "All Exceptions" },
            { id: "HELD,HELD_FOR_REVIEW", label: "Fraud Holds" },
            { id: "OUT_OF_STOCK", label: "Out of Stock" },
            { id: "RETRYING", label: "Retrying" },
            { id: "DEAD_LETTER,FAILED,FAILED_VALIDATION", label: "Failed / Dead-Letter" },
          ]}
        />
        <div className="w-full sm:w-64">
          <SearchField
            value={search}
            onChange={(val) => {
              setSearch(val);
              setOffset(0);
            }}
            onSubmit={() => {}}
            placeholder="Filter exception order ID..."
          />
        </div>
      </div>

      {isAuthError ? (
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[6px] p-6 flex items-center justify-between">
          <div className="text-[13px] text-[var(--text-secondary)]">
            {error instanceof Error ? error.message : "Staff authentication required."}
          </div>
          {onRequireAuth && (
            <Button size="sm" variant="primary" onClick={onRequireAuth}>
              Sign In
            </Button>
          )}
        </div>
      ) : error ? (
        <ErrorState
          message={error instanceof Error ? error.message : "Failed to load exception queue"}
          onRetry={() => refetch()}
        />
      ) : isLoading ? (
        <Skeleton className="h-64 w-full" />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No exceptions in this category"
          description="No orders require operational intervention for the active filter."
          icon={<AlertTriangle className="w-6 h-6" />}
        />
      ) : (
        <div className="space-y-3">
          <DataTable
            columns={columns}
            rows={rows}
            rowKey={(r) => r.order_id}
            onRowClick={(r) => onViewOrder(r.order_id)}
          />
          <Pagination
            total={total}
            limit={PAGE_LIMIT}
            offset={offset}
            onPageChange={setOffset}
          />
        </div>
      )}

      <ConfirmDialog
        open={Boolean(actionTarget)}
        onClose={() => setActionTarget(null)}
        onConfirm={() => {
          if (!actionTarget) return;
          if (actionTarget.type === "retry") {
            retryMutation.mutate(actionTarget.order.order_id);
          } else {
            cancelMutation.mutate(actionTarget.order.order_id);
          }
        }}
        title={
          actionTarget?.type === "retry"
            ? `Queue Worker Retry (${actionTarget.order.order_id})`
            : `Cancel Exception Order (${actionTarget?.order.order_id || ""})`
        }
        message={
          actionTarget?.type === "retry"
            ? "Dispatches a fresh background worker pass for this RETRYING order while preserving idempotency and audit logs."
            : "Transitions the order to CANCELLED, releases any held inventory reservations idempotently, and queues an outbox cancellation notice."
        }
        confirmLabel={actionTarget?.type === "retry" ? "Dispatch Retry" : "Confirm Cancellation"}
        danger={actionTarget?.type === "cancel"}
        loading={retryMutation.isPending || cancelMutation.isPending}
      />
    </div>
  );
};
