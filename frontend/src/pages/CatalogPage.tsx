import React, { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { LayoutGrid, List, Plus, RefreshCw } from "lucide-react";
import { fetchProducts } from "../api";
import { queryKeys } from "../api/queryClient";
import {
  CategoryProductIllustration,
  EmptyParcelIllustration,
} from "../components/illustrations/LogisticsIllustrations";
import type { Product } from "../types";
import {
  Badge,
  Button,
  DataTable,
  ErrorState,
  PageHeader,
  SearchField,
  Select,
  Skeleton,
  StatusBadge,
} from "../components/ui";
import type { ColumnDef } from "../components/ui/DataTable";

interface CatalogPageProps {
  onAddToOrder: (sku: string, quantity?: number) => void;
  userRole?: string | null;
}

export const CatalogPage: React.FC<CatalogPageProps> = ({
  onAddToOrder,
  userRole,
}) => {
  const [viewMode, setViewMode] = useState<"grid" | "table">("grid");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("ALL");
  const [sortBy, setSortBy] = useState<"name" | "price_asc" | "price_desc" | "stock">("name");
  const [quantities, setQuantities] = useState<Record<string, number>>({});

  const canOrder = !userRole || userRole === "admin" || userRole === "customer";

  const { data: products = [], isLoading, isFetching, error, refetch } = useQuery({
    queryKey: queryKeys.products(),
    queryFn: ({ signal }) => fetchProducts({ signal }),
  });

  const categories = useMemo(() => {
    const s = new Set<string>();
    for (const p of products) if (p.is_active && p.category) s.add(p.category);
    return ["ALL", ...Array.from(s).sort()];
  }, [products]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products
      .filter((p) => {
        if (!p.is_active) return false;
        if (category !== "ALL" && (p.category || "") !== category) return false;
        if (q && !p.sku.toLowerCase().includes(q) && !p.name.toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a, b) => {
        if (sortBy === "price_asc") return Number(a.price) - Number(b.price);
        if (sortBy === "price_desc") return Number(b.price) - Number(a.price);
        if (sortBy === "stock") return b.stock_quantity - a.stock_quantity;
        return a.name.localeCompare(b.name);
      });
  }, [products, category, search, sortBy]);

  const getQty = (sku: string) => quantities[sku] ?? 1;

  const columns: ColumnDef<Product>[] = [
    {
      key: "name",
      header: "Product",
      render: (p) => (
        <div className="flex items-center gap-3">
          <CategoryProductIllustration category={p.category} className="w-9 h-9 shrink-0" />
          <div>
            <div className="font-semibold text-[var(--text-primary)]">{p.name}</div>
            <div className="font-mono text-[11px] text-[var(--text-muted)]">{p.sku}</div>
          </div>
        </div>
      ),
    },
    {
      key: "category",
      header: "Category",
      render: (p) => p.category ? <Badge tone="neutral">{p.category}</Badge> : null,
    },
    {
      key: "price",
      header: "Price",
      align: "right",
      render: (p) => <span className="font-mono font-semibold tabular-nums">${Number(p.price).toFixed(2)}</span>,
    },
    {
      key: "stock",
      header: "Available Stock",
      align: "right",
      render: (p) => (
        <div className="inline-flex items-center gap-2">
          <span className="font-mono tabular-nums">{p.stock_quantity}</span>
          <StatusBadge
            status={p.stock_status || (p.stock_quantity === 0 ? "OUT_OF_STOCK" : p.stock_quantity <= 10 ? "LOW_STOCK" : "IN_STOCK")}
          />
        </div>
      ),
    },
    {
      key: "action",
      header: "",
      align: "right",
      render: (p) =>
        canOrder ? (
          <Button
            size="sm"
            variant={p.stock_quantity > 0 ? "primary" : "secondary"}
            disabled={p.stock_quantity === 0}
            leftIcon={<Plus className="w-3.5 h-3.5" />}
            onClick={() => onAddToOrder(p.sku, getQty(p.sku))}
          >
            {p.stock_quantity > 0 ? "Add to Order" : "Out of Stock"}
          </Button>
        ) : null,
    },
  ];

  return (
    <div className="space-y-5 animate-page-enter">
      <PageHeader
        title="Product Catalog"
        description="Browse products and check live stock availability."
        actions={
          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-[7px] border border-[var(--border-default)] bg-[var(--bg-surface)] p-0.5">
              <button
                type="button"
                aria-label="Grid view"
                onClick={() => setViewMode("grid")}
                className={`p-1.5 rounded-[5px] cursor-pointer ${
                  viewMode === "grid" ? "bg-[var(--accent-primary)] text-white" : "text-[var(--text-secondary)]"
                }`}
              >
                <LayoutGrid className="w-4 h-4" />
              </button>
              <button
                type="button"
                aria-label="Table view"
                onClick={() => setViewMode("table")}
                className={`p-1.5 rounded-[5px] cursor-pointer ${
                  viewMode === "table" ? "bg-[var(--accent-primary)] text-white" : "text-[var(--text-secondary)]"
                }`}
              >
                <List className="w-4 h-4" />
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

      {/* Category Chips + Search & Sort */}
      <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-4 shadow-[var(--shadow-subtle)] flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {categories.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategory(cat)}
              className={`px-3 py-1 rounded-full text-[12px] font-medium border transition-colors cursor-pointer ${
                category === cat
                  ? "bg-[var(--accent-primary)] text-white border-[var(--accent-primary)]"
                  : "bg-[var(--bg-hover)] text-[var(--text-secondary)] border-[var(--border-default)] hover:border-[var(--border-strong)]"
              }`}
            >
              {cat === "ALL" ? "All Categories" : cat}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="w-56">
            <SearchField value={search} onChange={setSearch} onSubmit={() => {}} placeholder="Search SKU or product..." />
          </div>
          <div className="w-44">
            <Select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as "name" | "price_asc" | "price_desc" | "stock")}
            >
              <option value="name">Sort: Name (A–Z)</option>
              <option value="price_asc">Price: Low to High</option>
              <option value="price_desc">Price: High to Low</option>
              <option value="stock">Availability: Highest</option>
            </Select>
          </div>
        </div>
      </div>

      {error ? (
        <ErrorState message={error instanceof Error ? error.message : "Failed to load catalog"} onRetry={() => refetch()} />
      ) : isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <Skeleton key={i} className="h-52 w-full" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-10 text-center space-y-3">
          <EmptyParcelIllustration className="w-16 h-16 mx-auto" />
          <div className="text-[14px] font-semibold">No products match your filter</div>
          <Button size="sm" variant="secondary" onClick={() => { setCategory("ALL"); setSearch(""); }}>
            Clear Filters
          </Button>
        </div>
      ) : viewMode === "table" ? (
        <DataTable columns={columns} rows={filtered} rowKey={(p) => p.sku} />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((p) => {
            const qty = getQty(p.sku);
            const statusStr =
              p.stock_status ||
              (p.stock_quantity === 0 ? "OUT_OF_STOCK" : p.stock_quantity <= 10 ? "LOW_STOCK" : "IN_STOCK");
            return (
              <div
                key={p.sku}
                className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-5 shadow-[var(--shadow-card)] hover:border-[var(--border-strong)] transition-all flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="w-14 h-14 rounded-[10px] bg-[var(--bg-hover)] border border-[var(--border-default)] flex items-center justify-center shrink-0">
                      <CategoryProductIllustration category={p.category} className="w-11 h-11" />
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <StatusBadge status={statusStr} />
                      {p.category && <Badge tone="neutral">{p.category}</Badge>}
                    </div>
                  </div>
                  <div>
                    <div className="font-mono text-[11px] text-[var(--accent-primary)] font-semibold">
                      {p.sku}
                    </div>
                    <h3 className="text-[15px] font-semibold text-[var(--text-primary)] mt-0.5">
                      {p.name}
                    </h3>
                    {p.description && (
                      <p className="text-[12px] text-[var(--text-secondary)] mt-1 line-clamp-2">
                        {p.description}
                      </p>
                    )}
                  </div>
                </div>

                <div className="pt-3 border-t border-[var(--border-default)] space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[20px] font-semibold font-mono tabular-nums text-[var(--text-primary)]">
                      ${Number(p.price).toFixed(2)}
                    </span>
                    <span className="text-[12px] font-mono text-[var(--text-secondary)]">
                      {p.stock_quantity} available
                    </span>
                  </div>

                  {canOrder && (
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min={1}
                        max={Math.max(1, p.stock_quantity)}
                        value={qty}
                        aria-label={`Quantity for ${p.sku}`}
                        onChange={(e) =>
                          setQuantities((prev) => ({
                            ...prev,
                            [p.sku]: Math.max(1, Number(e.target.value) || 1),
                          }))
                        }
                        className="w-16 h-8 px-2 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-surface)] text-center font-mono text-[12px]"
                      />
                      <Button
                        size="sm"
                        variant={p.stock_quantity > 0 ? "primary" : "secondary"}
                        disabled={p.stock_quantity === 0}
                        leftIcon={<Plus className="w-3.5 h-3.5" />}
                        onClick={() => onAddToOrder(p.sku, qty)}
                        className="flex-1"
                      >
                        {p.stock_quantity > 0 ? "Add to Order" : "Unavailable"}
                      </Button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
