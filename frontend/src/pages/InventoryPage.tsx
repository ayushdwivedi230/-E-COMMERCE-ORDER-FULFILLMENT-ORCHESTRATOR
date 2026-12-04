import React, { useEffect, useMemo, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Boxes, PackagePlus, RefreshCw } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { fetchProductReservations, fetchProducts, restockProduct } from "../api";
import { queryKeys } from "../api/queryClient";
import { InventoryShelvesIllustration } from "../components/illustrations/LogisticsIllustrations";
import type { Product } from "../types";
import {
  Badge,
  Button,
  ConfirmDialog,
  DataTable,
  Drawer,
  EmptyState,
  ErrorState,
  Input,
  MetricCard,
  PageHeader,
  Pagination,
  SearchField,
  SectionHeader,
  Select,
  Skeleton,
  StatusBadge,
  useToast,
} from "../components/ui";
import type { ColumnDef } from "../components/ui/DataTable";

interface InventoryPageProps {
  onCreateWithSku: (sku: string) => void;
  onViewOrder?: (orderId: string) => void;
  userRole?: string | null;
}

const PAGE_SIZE = 10;

export const InventoryPage: React.FC<InventoryPageProps> = ({
  onCreateWithSku,
  onViewOrder,
  userRole,
}) => {
  const { pushToast } = useToast();
  const qc = useQueryClient();
  const isAdmin = userRole === "admin";
  const canInspectReservations = userRole === "admin" || userRole === "fraud_auditor";
  const canCreateOrder = userRole === "admin" || userRole === "customer";

  const [searchInput, setSearchInput] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [stockFilter, setStockFilter] = useState("ALL");
  const [categoryFilter, setCategoryFilter] = useState("ALL");
  const [page, setPage] = useState(0);

  const [selectedSku, setSelectedSku] = useState<string | null>(null);
  const [restockQty, setRestockQty] = useState<number>(10);
  const [restockReason, setRestockReason] = useState<string>("");
  const [confirmRestockOpen, setConfirmRestockOpen] = useState(false);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedQ(searchInput.trim());
      setPage(0);
    }, 200);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  const {
    data: products = [],
    isLoading,
    isFetching,
    error,
    refetch,
  } = useQuery({
    queryKey: queryKeys.products({
      q: debouncedQ || undefined,
      stock_status: stockFilter !== "ALL" ? stockFilter : undefined,
      category: categoryFilter !== "ALL" ? categoryFilter : undefined,
    }),
    queryFn: ({ signal }) =>
      fetchProducts({
        q: debouncedQ,
        stock_status: stockFilter,
        category: categoryFilter,
        signal,
      }),
    placeholderData: keepPreviousData,
  });

  const { data: allCatalog = [] } = useQuery({
    queryKey: queryKeys.products(),
    queryFn: ({ signal }) => fetchProducts({ signal }),
    staleTime: 60_000,
  });

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const p of allCatalog) if (p.category) set.add(p.category);
    return Array.from(set).sort();
  }, [allCatalog]);

  const selectedProduct = useMemo(
    () =>
      products.find((p) => p.sku === selectedSku) ||
      allCatalog.find((p) => p.sku === selectedSku) ||
      null,
    [products, allCatalog, selectedSku],
  );

  const {
    data: reservationsData,
    isLoading: resvLoading,
    error: resvError,
  } = useQuery({
    queryKey: queryKeys.productReservations(selectedSku || "__none__"),
    queryFn: ({ signal }) => fetchProductReservations(selectedSku!, signal),
    enabled: Boolean(selectedSku && canInspectReservations),
  });

  const restockMutation = useMutation({
    mutationFn: () => restockProduct(selectedSku!, restockQty, restockReason.trim()),
    onSuccess: async (updated) => {
      setConfirmRestockOpen(false);
      setRestockReason("");
      await qc.invalidateQueries({ queryKey: ["products"] });
      pushToast(
        "success",
        `Replenished ${updated.sku}`,
        `Available stock updated to ${updated.stock_quantity} units (${updated.reserved_quantity ?? 0} reserved).`,
      );
    },
    onError: (err: unknown) => {
      pushToast(
        "error",
        "Restock Failed",
        err instanceof Error ? err.message : "Could not replenish stock",
      );
    },
  });

  const pagedProducts = useMemo(
    () => products.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE),
    [products, page],
  );

  const utilizationData = useMemo(
    () =>
      allCatalog.map((p) => ({
        sku: p.sku,
        available: p.stock_quantity,
        reserved: p.reserved_quantity ?? 0,
      })),
    [allCatalog],
  );

  const totalAvailable = allCatalog.reduce((acc, p) => acc + p.stock_quantity, 0);
  const totalReserved = allCatalog.reduce((acc, p) => acc + (p.reserved_quantity ?? 0), 0);
  const totalOnHand = totalAvailable + totalReserved;
  const lowOrOutCount = allCatalog.filter(
    (p) => (p.stock_status || (p.stock_quantity <= 10 ? "LOW_STOCK" : "IN_STOCK")) !== "IN_STOCK",
  ).length;

  const columns: ColumnDef<Product>[] = [
    {
      key: "sku",
      header: "SKU / Product",
      render: (p) => (
        <div>
          <div className="font-mono text-[12px] font-semibold text-[var(--accent-primary)]">
            {p.sku}
          </div>
          <div className="text-[13px] font-medium text-[var(--text-primary)]">{p.name}</div>
        </div>
      ),
    },
    {
      key: "capacity",
      header: "Stock Allocation Bar",
      render: (p) => {
        const avail = p.stock_quantity;
        const rsv = p.reserved_quantity ?? 0;
        const denom = Math.max(avail + rsv, 30);
        const availPct = Math.round((avail / denom) * 100);
        const rsvPct = Math.round((rsv / denom) * 100);
        return (
          <div className="w-36 space-y-1">
            <div className="h-2 rounded-full bg-[var(--bg-subtle)] overflow-hidden flex">
              <div className="bg-emerald-500 h-full" style={{ width: `${availPct}%` }} />
              <div className="bg-blue-500 h-full" style={{ width: `${rsvPct}%` }} />
            </div>
            <div className="text-[10px] font-mono text-[var(--text-muted)]">
              {avail} avail · {rsv} rsv
            </div>
          </div>
        );
      },
    },
    {
      key: "price",
      header: "Unit Price",
      align: "right",
      render: (p) => (
        <span className="font-mono tabular-nums font-medium">${Number(p.price).toFixed(2)}</span>
      ),
    },
    {
      key: "on_hand",
      header: "On-Hand",
      align: "right",
      render: (p) => (
        <span className="font-mono tabular-nums text-[var(--text-primary)] font-semibold">
          {p.on_hand_quantity ?? p.stock_quantity + (p.reserved_quantity ?? 0)}
        </span>
      ),
    },
    {
      key: "status",
      header: "Availability",
      render: (p) => {
        const st =
          p.stock_status ||
          (p.stock_quantity === 0 ? "OUT_OF_STOCK" : p.stock_quantity <= 10 ? "LOW_STOCK" : "IN_STOCK");
        return <StatusBadge status={st} />;
      },
    },
    {
      key: "actions",
      header: "",
      align: "right",
      render: (p) => (
        <div className="flex items-center justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
          <Button size="sm" variant="ghost" onClick={() => setSelectedSku(p.sku)}>
            Inspect
          </Button>
          {canCreateOrder && p.stock_quantity > 0 && (
            <Button
              size="sm"
              variant="secondary"
              rightIcon={<ArrowRight className="w-3.5 h-3.5" />}
              onClick={() => onCreateWithSku(p.sku)}
            >
              Order
            </Button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-5 animate-page-enter">
      <PageHeader
        title="Visual Warehouse Inventory"
        description="On-hand inventory = Available Stock + Active Reserved Holds. Click any SKU row or bar block to inspect active locks and replenishment."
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

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <MetricCard label="On-Hand Total" value={totalOnHand} sublabel={`${allCatalog.length} catalog SKUs`} />
        <MetricCard
          label="Available Units"
          value={totalAvailable}
          sublabel="Immediately reservable"
          tone="success"
        />
        <MetricCard
          label="Active Reserved"
          value={totalReserved}
          sublabel="Held in open reservations"
          tone="info"
        />
        <MetricCard
          label="Low / Out of Stock"
          value={lowOrOutCount}
          sublabel="Threshold <= 10 units"
          tone={lowOrOutCount > 0 ? "warning" : "default"}
        />
      </div>

      {/* Stock Utilization Stacked Chart */}
      {allCatalog.length > 0 && (
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-5 shadow-[var(--shadow-card)]">
          <div className="flex items-center justify-between gap-4 mb-3">
            <SectionHeader
              title="Warehouse Stock Utilization by SKU"
              description="Real Available vs Reserved units per SKU (stacked = On-Hand)."
            />
            <InventoryShelvesIllustration className="w-20 h-12 shrink-0 hidden sm:block" />
          </div>
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={utilizationData} margin={{ top: 6, right: 12, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border-default)" vertical={false} />
                <XAxis dataKey="sku" tick={{ fontSize: 11, fill: "var(--text-secondary)" }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "var(--text-secondary)" }} />
                <Tooltip />
                <Legend wrapperStyle={{ fontSize: "12px" }} />
                <Bar dataKey="available" name="Available" stackId="a" fill="#059669" />
                <Bar dataKey="reserved" name="Reserved Holds" stackId="a" fill="#2563EB" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Filters */}
      <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-4 flex flex-wrap items-end gap-3 shadow-[var(--shadow-subtle)]">
        <div className="w-full sm:w-64">
          <SearchField
            value={searchInput}
            onChange={setSearchInput}
            onSubmit={() => {}}
            placeholder="Search SKU or product name..."
          />
        </div>
        <div className="w-44">
          <Select
            label="Availability"
            value={stockFilter}
            onChange={(e) => {
              setStockFilter(e.target.value);
              setPage(0);
            }}
          >
            <option value="ALL">All Availability</option>
            <option value="IN_STOCK">In Stock</option>
            <option value="LOW_STOCK">Low Stock (&le; 10)</option>
            <option value="OUT_OF_STOCK">Out of Stock</option>
          </Select>
        </div>
        <div className="w-44">
          <Select
            label="Category"
            value={categoryFilter}
            onChange={(e) => {
              setCategoryFilter(e.target.value);
              setPage(0);
            }}
          >
            <option value="ALL">All Categories</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
        </div>
      </div>

      {error ? (
        <ErrorState
          message={error instanceof Error ? error.message : "Failed to load inventory"}
          onRetry={() => refetch()}
        />
      ) : isLoading ? (
        <Skeleton className="h-64 w-full" />
      ) : products.length === 0 ? (
        <EmptyState
          title="No matching catalog items"
          description="Try clearing your search query or availability filter."
          icon={<Boxes className="w-6 h-6" />}
          action={
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setSearchInput("");
                setStockFilter("ALL");
                setCategoryFilter("ALL");
              }}
            >
              Reset Filters
            </Button>
          }
        />
      ) : (
        <div className="space-y-3">
          <DataTable
            columns={columns}
            rows={pagedProducts}
            rowKey={(p) => p.sku}
            onRowClick={(p) => setSelectedSku(p.sku)}
          />
          <Pagination
            total={products.length}
            limit={PAGE_SIZE}
            offset={page * PAGE_SIZE}
            onPageChange={setPage}
          />
        </div>
      )}

      {/* Inventory Detail Drawer */}
      <Drawer
        open={Boolean(selectedSku)}
        onClose={() => setSelectedSku(null)}
        title={selectedProduct ? `${selectedProduct.sku} · ${selectedProduct.name}` : selectedSku || "SKU Details"}
      >
        {selectedProduct && (
          <div className="space-y-5">
            <div>
              <div className="flex items-center gap-2 mb-2">
                <StatusBadge
                  status={
                    selectedProduct.stock_status ||
                    (selectedProduct.stock_quantity === 0
                      ? "OUT_OF_STOCK"
                      : selectedProduct.stock_quantity <= 10
                        ? "LOW_STOCK"
                        : "IN_STOCK")
                  }
                />
                {selectedProduct.category && (
                  <Badge tone="neutral">{selectedProduct.category}</Badge>
                )}
                {selectedProduct.substitute_sku && (
                  <Badge tone="info" mono>
                    Sub: {selectedProduct.substitute_sku}
                  </Badge>
                )}
              </div>
              {selectedProduct.description && (
                <p className="text-[12px] text-[var(--text-secondary)]">
                  {selectedProduct.description}
                </p>
              )}
            </div>

            <div className="grid grid-cols-3 gap-2.5 text-center">
              <div className="border border-[var(--border-default)] rounded-[8px] p-2.5">
                <div className="text-[10px] font-semibold uppercase text-[var(--text-muted)]">
                  Available
                </div>
                <div className="text-[18px] font-mono font-semibold tabular-nums text-emerald-600 mt-0.5">
                  {selectedProduct.stock_quantity}
                </div>
              </div>
              <div className="border border-[var(--border-default)] rounded-[8px] p-2.5">
                <div className="text-[10px] font-semibold uppercase text-[var(--text-muted)]">
                  Reserved
                </div>
                <div className="text-[18px] font-mono font-semibold tabular-nums text-blue-600 mt-0.5">
                  {selectedProduct.reserved_quantity ?? 0}
                </div>
              </div>
              <div className="border border-[var(--border-default)] rounded-[8px] p-2.5">
                <div className="text-[10px] font-semibold uppercase text-[var(--text-muted)]">
                  On-Hand
                </div>
                <div className="text-[18px] font-mono font-semibold tabular-nums text-[var(--text-primary)] mt-0.5">
                  {selectedProduct.on_hand_quantity ??
                    selectedProduct.stock_quantity + (selectedProduct.reserved_quantity ?? 0)}
                </div>
              </div>
            </div>

            {isAdmin && (
              <div className="border border-[var(--border-default)] rounded-[8px] p-3.5 bg-[var(--bg-hover)] space-y-3">
                <SectionHeader
                  title="Authorized Replenishment"
                  description="Atomically add stock with a mandatory audit rationale (1–10,000 units)."
                />
                <div className="grid grid-cols-3 gap-2">
                  <Input
                    label="Add Qty"
                    type="number"
                    min={1}
                    max={10000}
                    value={restockQty}
                    onChange={(e) => setRestockQty(Math.max(1, Number(e.target.value) || 1))}
                  />
                  <div className="col-span-2">
                    <Input
                      label="Audit Reason"
                      value={restockReason}
                      onChange={(e) => setRestockReason(e.target.value)}
                      placeholder="PO-9841 warehouse receiving"
                    />
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="primary"
                  leftIcon={<PackagePlus className="w-3.5 h-3.5" />}
                  disabled={restockReason.trim().length < 5 || restockQty < 1}
                  onClick={() => setConfirmRestockOpen(true)}
                  className="w-full"
                >
                  Replenish +{restockQty} Units
                </Button>
              </div>
            )}

            {canInspectReservations && (
              <div className="space-y-2.5">
                <SectionHeader
                  title="Reservation Ledger"
                  description="Active holds, committed shipments, and released reservations for this SKU."
                />
                {resvLoading ? (
                  <Skeleton className="h-32 w-full" />
                ) : resvError ? (
                  <ErrorState
                    message={resvError instanceof Error ? resvError.message : "Failed to load reservations"}
                  />
                ) : !reservationsData || reservationsData.reservations.length === 0 ? (
                  <EmptyState
                    title="No reservations recorded"
                    description="No inventory holds have been created for this SKU yet."
                  />
                ) : (
                  <div className="divide-y divide-[var(--border-default)] border border-[var(--border-default)] rounded-[8px]">
                    {reservationsData.reservations.map((r) => (
                      <div key={r.id} className="p-3 text-[12px] space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              if (onViewOrder) {
                                setSelectedSku(null);
                                onViewOrder(r.order_id);
                              }
                            }}
                            className="font-mono font-semibold text-blue-600 hover:underline cursor-pointer"
                          >
                            {r.order_id}
                          </button>
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono font-semibold tabular-nums">
                              {r.quantity_reserved}x
                            </span>
                            <StatusBadge status={r.status} />
                          </div>
                        </div>
                        <div className="text-[11px] text-[var(--text-secondary)] flex items-center justify-between">
                          <span>Order: {r.order_status || "UNKNOWN"}</span>
                          <span className="font-mono">
                            {r.created_at ? new Date(r.created_at).toLocaleString() : "—"}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </Drawer>

      <ConfirmDialog
        open={confirmRestockOpen}
        onClose={() => setConfirmRestockOpen(false)}
        onConfirm={() => restockMutation.mutate()}
        title={`Confirm Stock Replenishment (${selectedSku})`}
        message={`Atomically increment ${selectedSku} available inventory by +${restockQty} units. Reason: "${restockReason}".`}
        confirmLabel="Confirm Replenishment"
        loading={restockMutation.isPending}
      />
    </div>
  );
};
