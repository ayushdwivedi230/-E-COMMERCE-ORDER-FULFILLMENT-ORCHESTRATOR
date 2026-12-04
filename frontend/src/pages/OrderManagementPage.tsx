import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Plus, RefreshCw } from "lucide-react";
import { fetchOrdersPaginated } from "../api";
import type { OrderSummary } from "../types";
import {
  Button,
  DataTable,
  ErrorState,
  PageHeader,
  Pagination,
  SearchField,
  Select,
  StatusBadge,
} from "../components/ui";
import type { ColumnDef } from "../components/ui/DataTable";

interface OrderManagementPageProps {
  onViewOrder: (orderId: string) => void;
  onNavigateToCreate: () => void;
  onRequireAuth?: () => void;
}

const PAGE_SIZE = 15;

export const OrderManagementPage: React.FC<OrderManagementPageProps> = ({
  onViewOrder,
  onNavigateToCreate,
  onRequireAuth,
}) => {
  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [total, setTotal] = useState<number>(0);
  const [offset, setOffset] = useState<number>(0);
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [sortBy, setSortBy] = useState<"created_at" | "total_amount" | "status" | "fraud_score">("created_at");
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">("desc");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const loadOrders = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const page = await fetchOrdersPaginated({
        limit: PAGE_SIZE,
        offset,
        status: statusFilter,
        sort_by: sortBy,
        sort_order: sortOrder,
      });
      setOrders(page.items);
      setTotal(page.total);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load orders");
    } finally {
      setLoading(false);
    }
  }, [offset, statusFilter, sortBy, sortOrder]);

  useEffect(() => {
    let cancelled = false;
    fetchOrdersPaginated({
      limit: PAGE_SIZE,
      offset,
      status: statusFilter,
      sort_by: sortBy,
      sort_order: sortOrder,
    })
      .then((page) => {
        if (!cancelled) {
          setOrders(page.items);
          setTotal(page.total);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load orders");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [offset, statusFilter, sortBy, sortOrder]);

  const handleSort = (col: string) => {
    const validKey = col as "created_at" | "total_amount" | "status" | "fraud_score";
    if (sortBy === validKey) {
      setSortOrder((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortBy(validKey);
      setSortOrder("desc");
    }
    setOffset(0);
  };

  const visibleOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return orders;
    return orders.filter(
      (o) =>
        o.order_id.toLowerCase().includes(q) ||
        o.customer_id.toLowerCase().includes(q) ||
        (o.customer_name && o.customer_name.toLowerCase().includes(q)) ||
        (o.tracking_id && o.tracking_id.toLowerCase().includes(q)),
    );
  }, [orders, searchQuery]);

  const columns: ColumnDef<OrderSummary>[] = [
    {
      key: "order_id",
      header: "Order ID",
      render: (o) => (
        <span className="font-mono text-[12px] font-semibold text-[var(--accent-primary)]">
          {o.order_id}
        </span>
      ),
    },
    {
      key: "customer",
      header: "Customer",
      render: (o) => (
        <div>
          <div className="font-medium text-[var(--text-primary)]">{o.customer_name || o.customer_id}</div>
          <div className="text-[11px] font-mono text-[var(--text-muted)]">{o.customer_id}</div>
        </div>
      ),
    },
    {
      key: "status",
      header: "Status",
      sortable: true,
      render: (o) => <StatusBadge status={o.status} />,
    },
    {
      key: "fraud_score",
      header: "Risk Score",
      sortable: true,
      align: "right",
      render: (o) => (
        <span className="font-mono text-[12px] tabular-nums text-[var(--text-primary)]">
          {Number(o.fraud_score || 0).toFixed(0)} / 100
        </span>
      ),
    },
    {
      key: "total_amount",
      header: "Total",
      sortable: true,
      align: "right",
      render: (o) => (
        <span className="font-mono font-semibold tabular-nums text-[var(--text-primary)]">
          ${Number(o.final_amount || 0).toFixed(2)}
        </span>
      ),
    },
    {
      key: "tracking_id",
      header: "Tracking",
      render: (o) =>
        o.tracking_id ? (
          <span className="font-mono text-[12px] text-[var(--text-secondary)]">{o.tracking_id}</span>
        ) : (
          <span className="text-[12px] text-[var(--text-muted)]">—</span>
        ),
    },
    {
      key: "created_at",
      header: "Created",
      sortable: true,
      align: "right",
      render: (o) => (
        <span className="text-[12px] tabular-nums text-[var(--text-secondary)]">
          {new Date(o.created_at).toLocaleString()}
        </span>
      ),
    },
  ];

  const isAuthError = error && error.toLowerCase().includes("authentication");

  return (
    <div className="space-y-5">
      <PageHeader
        title="Orders"
        description="Paginated operational ledger with role-scoped visibility and state-machine tracking."
        actions={
          <>
            <Button
              variant="secondary"
              size="sm"
              loading={loading}
              leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
              onClick={loadOrders}
            >
              Refresh
            </Button>
            <Button
              variant="primary"
              size="sm"
              leftIcon={<Plus className="w-3.5 h-3.5" />}
              onClick={onNavigateToCreate}
            >
              Create Order
            </Button>
          </>
        }
      />

      {/* Filter Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <SearchField
          value={searchQuery}
          onChange={setSearchQuery}
          placeholder="Filter page by order ID, customer, or tracking ID..."
          className="w-full sm:w-80"
        />
        <div className="flex items-center gap-2">
          <div className="w-48">
            <Select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setOffset(0);
              }}
            >
              <option value="ALL">All Statuses</option>
              <option value="DISPATCHED">Dispatched</option>
              <option value="HELD">Held (Fraud)</option>
              <option value="OUT_OF_STOCK">Out of Stock</option>
              <option value="RECEIVED">Queued (Received)</option>
              <option value="RETRYING">Retrying</option>
              <option value="DEAD_LETTER">Dead Letter</option>
              <option value="REJECTED_FRAUD">Rejected (Fraud)</option>
            </Select>
          </div>
        </div>
      </div>

      {isAuthError ? (
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[6px] p-6 flex items-center justify-between gap-4">
          <div>
            <div className="text-sm font-semibold text-[var(--text-primary)]">
              Authentication Required
            </div>
            <p className="text-[13px] text-[var(--text-secondary)] mt-0.5">
              Sign in as Admin, Fraud Auditor, or Customer to inspect order records.
            </p>
          </div>
          {onRequireAuth && (
            <Button variant="primary" size="sm" onClick={onRequireAuth}>
              Sign In
            </Button>
          )}
        </div>
      ) : error ? (
        <ErrorState message={error} onRetry={loadOrders} />
      ) : (
        <>
          <DataTable
            columns={columns}
            rows={visibleOrders}
            rowKey={(o) => o.order_id}
            loading={loading}
            sortBy={sortBy}
            sortOrder={sortOrder}
            onSort={handleSort}
            onRowClick={(o) => onViewOrder(o.order_id)}
            emptyTitle="No matching orders"
            emptyDescription="Adjust status filters or create a new order to inspect fulfillment."
          />
          <Pagination total={total} limit={PAGE_SIZE} offset={offset} onPageChange={setOffset} />
        </>
      )}
    </div>
  );
};
