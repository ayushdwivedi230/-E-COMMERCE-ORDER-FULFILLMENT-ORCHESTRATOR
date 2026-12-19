import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { RefreshCw, Users } from "lucide-react";
import { ApiError, fetchCustomers } from "../api";
import { queryKeys } from "../api/queryClient";
import type { Customer } from "../types";
import {
  Badge,
  Button,
  DataTable,
  Drawer,
  EmptyState,
  ErrorState,
  PageHeader,
  SearchField,
  Skeleton,
  StatusBadge,
} from "../components/ui";
import type { ColumnDef } from "../components/ui/DataTable";

interface CustomersPageProps {
  onViewOrder: (orderId: string) => void;
  onRequireAuth?: () => void;
}

export const CustomersPage: React.FC<CustomersPageProps> = ({
  onViewOrder,
  onRequireAuth,
}) => {
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Customer | null>(null);

  const { data: customers = [], isLoading, isFetching, error, refetch } = useQuery({
    queryKey: queryKeys.customers,
    queryFn: ({ signal }) => fetchCustomers(signal),
  });

  const filtered = customers.filter((c) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      c.id.toLowerCase().includes(q) ||
      c.name.toLowerCase().includes(q) ||
      c.email.toLowerCase().includes(q)
    );
  });

  const columns: ColumnDef<Customer>[] = [
    {
      key: "id",
      header: "Customer",
      render: (c) => (
        <div>
          <div className="font-mono text-[11px] font-semibold text-blue-600">{c.id}</div>
          <div className="font-semibold text-[var(--text-primary)]">{c.name}</div>
          <div className="text-[11px] text-[var(--text-muted)]">{c.email}</div>
        </div>
      ),
    },
    {
      key: "risk_tier",
      header: "Risk Tier",
      render: (c) => <StatusBadge status={c.history_stats?.risk_tier || "LOW"} />,
    },
    {
      key: "orders",
      header: "Prior Orders",
      align: "right",
      render: (c) => (
        <span className="font-mono tabular-nums">
          {c.history_stats?.total_orders ?? 0} ({c.history_stats?.suspicious_orders ?? 0} flagged)
        </span>
      ),
    },
    {
      key: "spent",
      header: "Lifetime Value",
      align: "right",
      render: (c) => (
        <span className="font-mono font-semibold tabular-nums">
          ${Number(c.history_stats?.total_spent || 0).toFixed(2)}
        </span>
      ),
    },
    {
      key: "status",
      header: "Status",
      render: (c) => <Badge tone="neutral">{c.status}</Badge>,
    },
  ];

  const isAuthError = error instanceof ApiError && (error.status === 401 || error.status === 403);

  return (
    <div className="space-y-5 animate-page-enter">
      <PageHeader
        title="Customers Directory"
        description="Inspect persisted customer profiles, historical order counts, and deterministic risk tiers."
        actions={
          <Button
            size="sm"
            variant="secondary"
            loading={isFetching}
            leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
            onClick={() => refetch()}
          >
            Refresh
          </Button>
        }
      />

      <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-4 flex items-center justify-between gap-3">
        <div className="w-72">
          <SearchField
            value={search}
            onChange={setSearch}
            onSubmit={() => {}}
            placeholder="Search customer ID, name, or email..."
          />
        </div>
        <span className="text-[12px] font-mono text-[var(--text-muted)]">
          {filtered.length} customer(s)
        </span>
      </div>

      {isAuthError ? (
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-6 flex items-center justify-between">
          <span className="text-[13px] text-[var(--text-secondary)]">
            Administrator sign-in required to browse all customer accounts.
          </span>
          {onRequireAuth && (
            <Button size="sm" variant="primary" onClick={onRequireAuth}>
              Sign In
            </Button>
          )}
        </div>
      ) : error ? (
        <ErrorState
          message={error instanceof Error ? error.message : "Failed to load customers"}
          onRetry={() => refetch()}
        />
      ) : isLoading ? (
        <Skeleton className="h-64 w-full" />
      ) : filtered.length === 0 ? (
        <EmptyState title="No customers match query" icon={<Users className="w-6 h-6" />} />
      ) : (
        <DataTable
          columns={columns}
          rows={filtered}
          rowKey={(c) => c.id}
          onRowClick={(c) => setSelected(c)}
        />
      )}

      <Drawer
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={selected ? `${selected.name} (${selected.id})` : "Customer"}
      >
        {selected && (
          <div className="space-y-4 text-[13px]">
            <div className="border border-[var(--border-default)] rounded-[8px] p-3.5 space-y-1.5 text-[12px]">
              <div className="flex justify-between">
                <span className="text-[var(--text-muted)]">Email</span>
                <span>{selected.email}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--text-muted)]">Address</span>
                <span className="text-right max-w-[220px]">{selected.address}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--text-muted)]">Risk Tier</span>
                <StatusBadge status={selected.history_stats?.risk_tier || "LOW"} />
              </div>
            </div>

            <div>
              <div className="text-[12px] font-semibold mb-2">Historical Order Log</div>
              {!selected.history_stats?.prior_orders?.length ? (
                <EmptyState title="No historical records" />
              ) : (
                <div className="divide-y divide-[var(--border-default)] border border-[var(--border-default)] rounded-[8px]">
                  {selected.history_stats.prior_orders.map((po) => (
                    <div key={po.id} className="p-2.5 text-[12px] space-y-1">
                      <div className="flex items-center justify-between">
                        <button
                          type="button"
                          onClick={() => {
                            setSelected(null);
                            onViewOrder(po.order_id);
                          }}
                          className="font-mono font-semibold text-blue-600 hover:underline cursor-pointer"
                        >
                          {po.order_id}
                        </button>
                        <StatusBadge status={po.status} />
                      </div>
                      <div className="text-[var(--text-secondary)]">{po.notes || "—"}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </Drawer>
    </div>
  );
};
