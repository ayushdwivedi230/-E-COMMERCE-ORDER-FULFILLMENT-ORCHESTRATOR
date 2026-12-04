import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Plus, RefreshCw } from "lucide-react";
import { fetchProducts } from "../api";
import type { Product } from "../types";
import {
  Badge,
  Button,
  DataTable,
  ErrorState,
  MetricCard,
  PageHeader,
  SearchField,
  StatusBadge,
} from "../components/ui";
import type { ColumnDef } from "../components/ui/DataTable";

interface InventoryPageProps {
  onCreateWithSku: (sku: string) => void;
}

export const InventoryPage: React.FC<InventoryPageProps> = ({ onCreateWithSku }) => {
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState<string>("");

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await fetchProducts();
      setProducts(list);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load inventory catalog");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchProducts()
      .then((list) => {
        if (!cancelled) {
          setProducts(list);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load inventory catalog");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) =>
        p.sku.toLowerCase().includes(q) ||
        p.name.toLowerCase().includes(q) ||
        (p.category && p.category.toLowerCase().includes(q)),
    );
  }, [products, search]);

  const totalUnits = products.reduce((acc, p) => acc + p.stock_quantity, 0);
  const lowStockCount = products.filter((p) => p.stock_quantity > 0 && p.stock_quantity <= 5).length;
  const outOfStockCount = products.filter((p) => p.stock_quantity === 0).length;

  const columns: ColumnDef<Product>[] = [
    {
      key: "sku",
      header: "SKU",
      render: (p) => (
        <span className="font-mono text-[12px] font-semibold text-[var(--accent-primary)]">
          {p.sku}
        </span>
      ),
    },
    {
      key: "name",
      header: "Product",
      render: (p) => (
        <div>
          <div className="font-medium text-[var(--text-primary)]">{p.name}</div>
          {p.category && <div className="text-[11px] text-[var(--text-muted)]">{p.category}</div>}
        </div>
      ),
    },
    {
      key: "price",
      header: "Unit Price",
      align: "right",
      render: (p) => (
        <span className="font-mono tabular-nums text-[var(--text-primary)]">
          ${Number(p.price || 0).toFixed(2)}
        </span>
      ),
    },
    {
      key: "stock",
      header: "Available",
      align: "right",
      render: (p) => (
        <span className="font-mono font-semibold tabular-nums text-[var(--text-primary)]">
          {p.stock_quantity}
        </span>
      ),
    },
    {
      key: "status",
      header: "Stock Status",
      render: (p) => {
        const st =
          p.stock_quantity === 0
            ? "OUT_OF_STOCK"
            : p.stock_quantity <= 5
            ? "LOW_STOCK"
            : "IN_STOCK";
        return <StatusBadge status={st} />;
      },
    },
    {
      key: "substitute",
      header: "Substitute SKU",
      render: (p) =>
        p.substitute_sku ? (
          <Badge tone="neutral" mono>
            {p.substitute_sku}
          </Badge>
        ) : (
          <span className="text-[var(--text-muted)] text-[12px]">—</span>
        ),
    },
    {
      key: "actions",
      header: "",
      align: "right",
      render: (p) => (
        <Button
          size="sm"
          variant="secondary"
          leftIcon={<Plus className="w-3.5 h-3.5" />}
          onClick={() => onCreateWithSku(p.sku)}
        >
          Order SKU
        </Button>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Inventory Catalog"
        description="Authoritative SKU catalog protected by CHECK (stock_quantity >= 0) and canonical row locks."
        actions={
          <Button
            variant="secondary"
            size="sm"
            loading={loading}
            leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
            onClick={loadCatalog}
          >
            Refresh
          </Button>
        }
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <MetricCard label="Catalog SKUs" value={products.length} sublabel="Active product entries" />
        <MetricCard label="Total Units" value={totalUnits} sublabel="Across all SKUs" />
        <MetricCard
          label="Low Stock (≤ 5)"
          value={lowStockCount}
          tone={lowStockCount > 0 ? "warning" : "default"}
        />
        <MetricCard
          label="Out of Stock"
          value={outOfStockCount}
          tone={outOfStockCount > 0 ? "error" : "default"}
        />
      </div>

      <SearchField
        value={search}
        onChange={setSearch}
        placeholder="Filter catalog by SKU, product name, or category..."
        className="w-full sm:w-80"
      />

      {error ? (
        <ErrorState message={error} onRetry={loadCatalog} />
      ) : (
        <DataTable
          columns={columns}
          rows={filtered}
          rowKey={(p) => p.id}
          loading={loading}
          emptyTitle="No matching SKUs"
          emptyDescription="No catalog entries match your search filter."
        />
      )}
    </div>
  );
};
