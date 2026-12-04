import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Boxes, Command, FileText, Moon, Plus, Search, Sun } from "lucide-react";
import { fetchOrdersPaginated, fetchProducts } from "../api";
import { queryKeys } from "../api/queryClient";
import { useTheme } from "../context/themeStore";
import { ALL_NAV_PAGES, PAGE_META, canAccessPage, type NavPage } from "../utils/rbac";
import { Badge, Dialog, StatusBadge } from "./ui";

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  userRole?: string | null;
  onNavigate: (page: NavPage) => void;
  onOpenOrder: (orderId: string) => void;
  onCreateWithSku: (sku: string) => void;
}

interface PaletteItem {
  id: string;
  section: string;
  title: string;
  subtitle?: string;
  badge?: string;
  statusBadge?: string;
  action: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  onClose,
  userRole,
  onNavigate,
  onOpenOrder,
  onCreateWithSku,
}) => {
  const { theme, toggleTheme } = useTheme();
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);

  const handleClose = useCallback(() => {
    setQuery("");
    setDebouncedQuery("");
    setActiveIndex(0);
    onClose();
  }, [onClose]);

  useEffect(() => {
    const handle = window.setTimeout(() => setDebouncedQuery(query.trim()), 200);
    return () => window.clearTimeout(handle);
  }, [query]);

  const { data: orderHits } = useQuery({
    queryKey: queryKeys.orders({ palette: true, q: debouncedQuery }),
    queryFn: ({ signal }) =>
      fetchOrdersPaginated({ q: debouncedQuery, limit: 5, offset: 0, signal }),
    enabled: open && Boolean(userRole) && debouncedQuery.length >= 2,
    staleTime: 10_000,
  });

  const { data: productHits } = useQuery({
    queryKey: queryKeys.products({ q: debouncedQuery }),
    queryFn: ({ signal }) => fetchProducts({ q: debouncedQuery, signal }),
    enabled: open && debouncedQuery.length >= 2,
    staleTime: 30_000,
  });

  const items = useMemo<PaletteItem[]>(() => {
    const qLower = query.trim().toLowerCase();
    const list: PaletteItem[] = [];

    for (const page of ALL_NAV_PAGES) {
      if (!canAccessPage(userRole, page)) continue;
      const meta = PAGE_META[page];
      if (
        !qLower ||
        meta.title.toLowerCase().includes(qLower) ||
        meta.subtitle.toLowerCase().includes(qLower) ||
        page.includes(qLower)
      ) {
        list.push({
          id: `nav:${page}`,
          section: "Navigation",
          title: meta.title,
          subtitle: meta.subtitle,
          badge: "VIEW",
          action: () => {
            onNavigate(page);
            handleClose();
          },
        });
      }
    }

    if (canAccessPage(userRole, "create-order") && (!qLower || "new order create".includes(qLower))) {
      list.push({
        id: "action:new-order",
        section: "Actions",
        title: "New Fulfillment Order",
        subtitle: "Open multi-item sync/async order builder",
        badge: "ACTION",
        action: () => {
          onNavigate("create-order");
          handleClose();
        },
      });
    }

    if (!qLower || "theme dark light appearance".includes(qLower)) {
      list.push({
        id: "action:theme",
        section: "Actions",
        title: theme === "light" ? "Switch to Dark Appearance" : "Switch to Light Appearance",
        subtitle: "Toggle enterprise semantic surface theme",
        badge: "PREF",
        action: () => {
          toggleTheme();
          handleClose();
        },
      });
    }

    if (orderHits?.items) {
      for (const ord of orderHits.items) {
        list.push({
          id: `order:${ord.order_id}`,
          section: "Matching Orders",
          title: ord.order_id,
          subtitle: `${ord.customer_name || ord.customer_id} · $${Number(ord.final_amount || 0).toFixed(2)}`,
          statusBadge: ord.status,
          action: () => {
            onOpenOrder(ord.order_id);
            handleClose();
          },
        });
      }
    }

    if (productHits) {
      for (const prod of productHits.slice(0, 5)) {
        list.push({
          id: `sku:${prod.sku}`,
          section: "Catalog SKUs",
          title: `${prod.sku} — ${prod.name}`,
          subtitle: `Available: ${prod.stock_quantity} · $${Number(prod.price).toFixed(2)}`,
          statusBadge: prod.stock_status || "IN_STOCK",
          action: () => {
            if (canAccessPage(userRole, "create-order")) {
              onCreateWithSku(prod.sku);
            } else {
              onNavigate("inventory");
            }
            handleClose();
          },
        });
      }
    }

    return list.slice(0, 14);
  }, [query, userRole, orderHits, productHits, theme, toggleTheme, onNavigate, onOpenOrder, onCreateWithSku, handleClose]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (items.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % items.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((prev) => (prev - 1 + items.length) % items.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const target = items[activeIndex];
      if (target) target.action();
    }
  };

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      title="Command Palette"
      description="Navigate views, jump to orders, or search catalog SKUs (Ctrl+K / Cmd+K)."
      maxWidthClass="max-w-xl"
    >
      <div className="space-y-3" onKeyDown={handleKeyDown}>
        <div className="relative">
          <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            autoFocus
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            placeholder="Type a view, order ID (ORD-...), customer ID, or SKU..."
            aria-label="Command palette search"
            className="w-full h-10 pl-9 pr-16 rounded-[6px] bg-[var(--bg-hover)] border border-[var(--border-default)] text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
          />
          <span className="absolute right-2.5 top-1/2 -translate-y-1/2 inline-flex items-center gap-0.5 text-[10px] font-mono text-[var(--text-muted)] px-1.5 py-0.5 border border-[var(--border-default)] rounded-[4px] bg-[var(--bg-surface)]">
            <Command className="w-2.5 h-2.5" />K
          </span>
        </div>

        <div className="max-h-80 overflow-y-auto divide-y divide-[var(--border-default)] border border-[var(--border-default)] rounded-[6px]">
          {items.length === 0 ? (
            <div className="p-6 text-center text-[13px] text-[var(--text-secondary)]">
              No permitted routes, orders, or SKUs match &ldquo;{query}&rdquo;.
            </div>
          ) : (
            items.map((item, idx) => {
              const selected = idx === activeIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={item.action}
                  className={`w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                    selected ? "bg-[var(--accent-tint)]" : "hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {item.id.startsWith("order:") ? (
                      <FileText className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                    ) : item.id.startsWith("sku:") ? (
                      <Boxes className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                    ) : item.id === "action:new-order" ? (
                      <Plus className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
                    ) : item.id === "action:theme" ? (
                      theme === "light" ? (
                        <Moon className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                      ) : (
                        <Sun className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                      )
                    ) : (
                      <ArrowRight className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium text-[var(--text-primary)] truncate">
                        {item.title}
                      </div>
                      {item.subtitle && (
                        <div className="text-[11px] text-[var(--text-secondary)] truncate">
                          {item.subtitle}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[10px] font-mono uppercase text-[var(--text-muted)]">
                      {item.section}
                    </span>
                    {item.statusBadge ? (
                      <StatusBadge status={item.statusBadge} />
                    ) : item.badge ? (
                      <Badge tone="neutral" mono>
                        {item.badge}
                      </Badge>
                    ) : null}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </Dialog>
  );
};
