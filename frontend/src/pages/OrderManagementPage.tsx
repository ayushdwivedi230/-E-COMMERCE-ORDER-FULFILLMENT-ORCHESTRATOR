import React, { useEffect, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ArrowRight, Plus, RefreshCw } from "lucide-react";
import { ApiError, fetchOrderDetails, fetchOrdersPaginated } from "../api";
import { queryKeys } from "../api/queryClient";
import type { OrderSummary } from "../types";
import { canAccessPage } from "../utils/rbac";
import {
  Button,
  DataTable,
  Drawer,
  EmptyState,
  ErrorState,
  PageHeader,
  Pagination,
  SearchField,
  Select,
  Skeleton,
  StatusBadge,
} from "../components/ui";
import type { ColumnDef } from "../components/ui/DataTable";

interface OrderManagementPageProps {
  onViewOrder: (orderId: string) => void;
  onNavigateToCreate: () => void;
  onRequireAuth?: () => void;
  userRole?: string | null;
}

const PAGE_LIMIT = 15;

function readUrlFilters() {
  if (typeof window === "undefined") {
    return { status: "ALL", sortBy: "created_at" as const, sortOrder: "desc" as const, offset: 0, q: "" };
  }
  const hash = window.location.hash;
  const qIdx = hash.indexOf("?");
  const params = new URLSearchParams(qIdx !== -1 ? hash.slice(qIdx + 1) : "");
  const sortByRaw = params.get("sort_by");
  const sortBy: "created_at" | "total_amount" | "status" | "fraud_score" =
    sortByRaw === "total_amount" || sortByRaw === "status" || sortByRaw === "fraud_score"
      ? sortByRaw
      : "created_at";
  const sortOrder = params.get("sort_order") === "asc" ? "asc" : "desc";
  const pageNum = Math.max(0, Number(params.get("page") || "0") || 0);
  return {
    status: params.get("status") || "ALL",
    sortBy,
    sortOrder: sortOrder as "asc" | "desc",
    offset: pageNum * PAGE_LIMIT,
    q: params.get("q") || "",
  };
}

export const OrderManagementPage: React.FC<OrderManagementPageProps> = ({
  onViewOrder,
  onNavigateToCreate,
  onRequireAuth,
  userRole,
}) => {
  const initial = readUrlFilters();
  const [statusFilter, setStatusFilter] = useState<string>(initial.status);
  const [sortBy, setSortBy] = useState<"created_at" | "total_amount" | "status" | "fraud_score">(
    initial.sortBy,
  );
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">(initial.sortOrder);
  const [offset, setOffset] = useState<number>(initial.offset);
  const [searchInput, setSearchInput] = useState<string>(initial.q);
  const [debouncedQ, setDebouncedQ] = useState<string>(initial.q);
  const [previewOrderId, setPreviewOrderId] = useState<string | null>(null);

  const isStaff = userRole === "admin" || userRole === "fraud_auditor";
  const canCreate = canAccessPage(userRole, "create-order");

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedQ(searchInput.trim());
      setOffset(0);
    }, 220);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  // Persist active filters & pagination in hash URL query params
  useEffect(() => {
    if (typeof window === "undefined") return;
    const qs = new URLSearchParams();
    if (statusFilter !== "ALL") qs.set("status", statusFilter);
    if (sortBy !== "created_at") qs.set("sort_by", sortBy);
    if (sortOrder !== "desc") qs.set("sort_order", sortOrder);
    const pageNum = Math.floor(offset / PAGE_LIMIT);
    if (pageNum > 0) qs.set("page", String(pageNum));
    if (debouncedQ) qs.set("q", debouncedQ);
    const queryStr = qs.toString();
    const targetHash = queryStr ? `#/orders?${queryStr}` : "#/orders";
    if (window.location.hash.startsWith("#/orders") && window.location.hash !== targetHash) {
      window.history.replaceState(null, "", targetHash);
    }
  }, [statusFilter, sortBy, sortOrder, offset, debouncedQ]);

  const queryParams = {
    limit: PAGE_LIMIT,
    offset,
    status: statusFilter,
    q: debouncedQ,
    sort_by: sortBy,
    sort_order: sortOrder,
  };

  const {
    data: page,
    isLoading,
    isFetching,
    error,
    refetch,
  } = useQuery({
    queryKey: queryKeys.orders(queryParams),
    queryFn: ({ signal }) => fetchOrdersPaginated({ ...queryParams, signal }),
    placeholderData: keepPreviousData,
  });

  const { data: previewDetails, isLoading: previewLoading } = useQuery({
    queryKey: queryKeys.orderDetails(previewOrderId || "__none__"),
    queryFn: ({ signal }) => fetchOrderDetails(previewOrderId!, signal),
    enabled: Boolean(previewOrderId),
  });

  const rows = page?.items ?? [];
  const total = page?.total ?? 0;

  const isAuthError =
    error instanceof ApiError
      ? error.status === 401 || error.status === 403
      : error instanceof Error &&
        (error.message.toLowerCase().includes("authentication") ||
          error.message.toLowerCase().includes("sign in"));

  const columns: ColumnDef<OrderSummary>[] = [
    {
      key: "order_id",
      header: "Order ID",
      render: (row) => (
        <span className="font-mono text-[12px] font-semibold text-[var(--accent-primary)] whitespace-nowrap">
          {row.order_id}
        </span>
      ),
    },
    ...(isStaff
      ? [
          {
            key: "customer",
            header: "Customer",
            render: (row: OrderSummary) => (
              <div>
                <div className="text-[13px] font-medium text-[var(--text-primary)]">
                  {row.customer_name || row.customer_id}
                </div>
                <div className="text-[11px] font-mono text-[var(--text-muted)]">
                  {row.customer_id}
                </div>
              </div>
            ),
          },
        ]
      : []),
    {
      key: "status",
      header: "Status",
      sortable: true,
      render: (row) => <StatusBadge status={row.status} />,
    },
    ...(isStaff
      ? [
          {
            key: "fraud_score",
            header: "Risk Score",
            align: "right" as const,
            sortable: true,
            render: (row: OrderSummary) => (
              <span className="font-mono text-[12px] tabular-nums text-[var(--text-secondary)]">
                {row.fraud_score}/100
              </span>
            ),
          },
        ]
      : []),
    {
      key: "total_amount",
      header: "Total",
      align: "right",
      sortable: true,
      render: (row) => (
        <span className="font-mono text-[13px] font-semibold tabular-nums">
          ${Number(row.final_amount || 0).toFixed(2)}
        </span>
      ),
    },
    {
      key: "tracking_id",
      header: "Tracking",
      render: (row) => (
        <span className="font-mono text-[12px] text-[var(--text-secondary)]">
          {row.tracking_id || "—"}
        </span>
      ),
    },
    {
      key: "created_at",
      header: "Created",
      align: "right",
      sortable: true,
      render: (row) => (
        <span className="font-mono text-[11px] tabular-nums text-[var(--text-muted)] whitespace-nowrap">
          {new Date(row.created_at).toLocaleString()}
        </span>
      ),
    },
    {
      key: "action",
      header: "",
      align: "right",
      render: (row) => (
        <div onClick={(e) => e.stopPropagation()} className="flex justify-end gap-1.5">
          <Button size="sm" variant="ghost" onClick={() => setPreviewOrderId(row.order_id)}>
            Preview
          </Button>
          <Button size="sm" variant="secondary" onClick={() => onViewOrder(row.order_id)}>
            Open
          </Button>
        </div>
      ),
    },
  ];

  const handleSort = (columnKey: string) => {
    const validKey = columnKey as "created_at" | "total_amount" | "status" | "fraud_score";
    if (!["created_at", "total_amount", "status", "fraud_score"].includes(validKey)) return;
    if (sortBy === validKey) {
      setSortOrder((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortBy(validKey);
      setSortOrder("desc");
    }
    setOffset(0);
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title={userRole === "customer" ? "My Orders" : "Orders Directory"}
        description={
          userRole === "customer"
            ? "Track your submitted orders, status progression, and carrier tracking manifests."
            : "Server-paginated, filterable ledger of all fulfillment orders with quick triage drawers."
        }
        actions={
          <>
            <Button
              variant="secondary"
              size="sm"
              loading={isFetching}
              leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
              onClick={() => refetch()}
            >
              Refresh
            </Button>
            {canCreate && (
              <Button
                variant="primary"
                size="sm"
                leftIcon={<Plus className="w-3.5 h-3.5" />}
                onClick={onNavigateToCreate}
              >
                Create Order
              </Button>
            )}
          </>
        }
      />

      {/* Filter Toolbar */}
      <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[6px] p-4 flex flex-wrap items-end justify-between gap-3 shadow-[var(--shadow-subtle)]">
        <div className="flex flex-wrap items-end gap-3">
          <div className="w-56">
            <SearchField
              value={searchInput}
              onChange={setSearchInput}
              onSubmit={() => {}}
              placeholder={isStaff ? "Search order or customer ID..." : "Search order ID..."}
            />
          </div>
          <div className="w-48">
            <Select
              label="Lifecycle Status"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setOffset(0);
              }}
            >
              <option value="ALL">All Statuses</option>
              <option value="DISPATCHED">Dispatched</option>
              <option value="RECEIVED,VALIDATED,RESERVED,FRAUD_CHECKED,PRICED">In Flight</option>
              <option value="HELD,HELD_FOR_REVIEW">Fraud Hold</option>
              <option value="OUT_OF_STOCK">Out of Stock</option>
              <option value="RETRYING">Retrying</option>
              <option value="FAILED_VALIDATION">Failed Validation</option>
              <option value="DEAD_LETTER">Dead-Letter</option>
              <option value="FAILED,CANCELLED,REJECTED_FRAUD">Failed / Cancelled</option>
            </Select>
          </div>
          <div className="w-40">
            <Select
              label="Sort Column"
              value={sortBy}
              onChange={(e) => {
                setSortBy(
                  e.target.value as "created_at" | "total_amount" | "status" | "fraud_score",
                );
                setOffset(0);
              }}
            >
              <option value="created_at">Created Time</option>
              <option value="total_amount">Order Total</option>
              <option value="status">Status</option>
              {isStaff && <option value="fraud_score">Fraud Score</option>}
            </Select>
          </div>
        </div>
        <div className="text-[12px] font-mono tabular-nums text-[var(--text-muted)]">
          Total: {total}
        </div>
      </div>

      {isAuthError ? (
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[6px] p-6 flex items-center justify-between gap-4">
          <div>
            <div className="text-sm font-semibold text-[var(--text-primary)]">
              Authentication Required
            </div>
            <p className="text-[13px] text-[var(--text-secondary)] mt-0.5">
              Sign in with a Customer, Fraud Auditor, or Admin account to view orders.
            </p>
          </div>
          {onRequireAuth && (
            <Button variant="primary" size="sm" onClick={onRequireAuth}>
              Sign In
            </Button>
          )}
        </div>
      ) : error ? (
        <ErrorState
          message={error instanceof Error ? error.message : "Failed to load orders"}
          onRetry={() => refetch()}
        />
      ) : isLoading ? (
        <Skeleton className="h-72 w-full" />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No orders match the current view"
          description={
            statusFilter !== "ALL" || debouncedQ
              ? "Try clearing filters or search terms."
              : canCreate
                ? "Create your first order to observe the fulfillment pipeline."
                : "No orders available yet."
          }
          action={
            statusFilter !== "ALL" || debouncedQ ? (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setStatusFilter("ALL");
                  setSearchInput("");
                  setDebouncedQ("");
                  setOffset(0);
                }}
              >
                Reset Filters
              </Button>
            ) : canCreate ? (
              <Button size="sm" variant="primary" onClick={onNavigateToCreate}>
                Create First Order
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-3">
          <DataTable
            columns={columns}
            rows={rows}
            rowKey={(r) => r.order_id}
            sortBy={sortBy}
            sortOrder={sortOrder}
            onSort={handleSort}
            onRowClick={(r) => setPreviewOrderId(r.order_id)}
          />
          <Pagination
            total={total}
            limit={PAGE_LIMIT}
            offset={offset}
            onPageChange={setOffset}
          />
        </div>
      )}

      {/* Contextual Order Quick Preview Drawer */}
      <Drawer
        open={Boolean(previewOrderId)}
        onClose={() => setPreviewOrderId(null)}
        title={`Order Preview · ${previewOrderId || ""}`}
      >
        {previewLoading ? (
          <Skeleton className="h-48 w-full" />
        ) : !previewDetails ? (
          <EmptyState title="Unable to load preview" />
        ) : (
          <div className="space-y-4 text-[13px]">
            <div className="flex items-center justify-between">
              <StatusBadge status={previewDetails.status} />
              <span className="font-mono font-semibold text-[16px] tabular-nums">
                ${Number(previewDetails.total_amount || 0).toFixed(2)}
              </span>
            </div>
            <div className="border border-[var(--border-default)] rounded-[6px] p-3 space-y-1.5 text-[12px]">
              <div className="flex justify-between">
                <span className="text-[var(--text-muted)]">Customer</span>
                <span className="font-mono">{previewDetails.customer_id}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--text-muted)]">Payment</span>
                <span>{previewDetails.payment_method}</span>
              </div>
              {previewDetails.tracking_id && (
                <div className="flex justify-between">
                  <span className="text-[var(--text-muted)]">Tracking</span>
                  <span className="font-mono text-[var(--accent-primary)]">
                    {previewDetails.tracking_id}
                  </span>
                </div>
              )}
            </div>

            {previewDetails.hold_reason && (
              <div className="p-3 rounded-[6px] border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] text-[12px] text-[var(--status-warning)]">
                {previewDetails.hold_reason}
              </div>
            )}

            <div>
              <div className="text-[12px] font-semibold mb-2">
                Line Items ({previewDetails.items.length})
              </div>
              <div className="divide-y divide-[var(--border-default)] border border-[var(--border-default)] rounded-[6px]">
                {previewDetails.items.map((it, idx) => (
                  <div key={idx} className="p-2.5 flex justify-between text-[12px]">
                    <span>
                      <span className="font-mono font-semibold">{it.sku}</span> · {it.quantity}x
                    </span>
                    <span className="font-mono tabular-nums">
                      ${Number(it.total_price).toFixed(2)}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <Button
              variant="primary"
              className="w-full"
              rightIcon={<ArrowRight className="w-3.5 h-3.5" />}
              onClick={() => {
                const target = previewOrderId!;
                setPreviewOrderId(null);
                onViewOrder(target);
              }}
            >
              Open Full Order Details
            </Button>
          </div>
        )}
      </Drawer>
    </div>
  );
};
