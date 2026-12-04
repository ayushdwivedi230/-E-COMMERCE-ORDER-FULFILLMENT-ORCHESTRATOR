import React from "react";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bell,
  Bot,
  Boxes,
  FileText,
  Kanban,
  Layers,
  LayoutDashboard,
  PackageSearch,
  PanelLeftClose,
  PanelLeftOpen,
  PlusSquare,
  ScrollText,
  Settings,
  ShieldAlert,
  ShoppingBag,
  UserCircle,
  Users,
} from "lucide-react";
import { canAccessPage, getDefaultPageForRole, type NavPage } from "../../utils/rbac";
import { OrderFlowLogo } from "./OrderFlowLogo";

interface NavItem {
  id: NavPage;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: number;
}

interface NavGroup {
  label: string;
  items: NavItem[];
}

interface SidebarProps {
  currentPage: NavPage;
  onNavigate: (page: NavPage) => void;
  heldCount?: number;
  isConnected: boolean;
  collapsed: boolean;
  onToggleCollapse: () => void;
  userRole?: string | null;
}

export const Sidebar: React.FC<SidebarProps> = ({
  currentPage,
  onNavigate,
  heldCount = 0,
  isConnected,
  collapsed,
  onToggleCollapse,
  userRole,
}) => {
  const isAuditor = userRole === "fraud_auditor";
  const isCustomer = userRole === "customer";

  const allGroups: NavGroup[] = isCustomer
    ? [
      {
        label: "STOREFRONT",
        items: [
          { id: "customer-overview", label: "Overview", icon: LayoutDashboard },
          { id: "catalog", label: "Product Catalog", icon: ShoppingBag },
          { id: "create-order", label: "Create Order", icon: PlusSquare },
        ],
      },
      {
        label: "FULFILLMENT",
        items: [
          { id: "orders", label: "My Orders", icon: PackageSearch },
          { id: "order-details", label: "Fulfillment Tracking", icon: FileText },
          { id: "notifications", label: "Notifications", icon: Bell },
          { id: "profile", label: "Profile", icon: UserCircle },
        ],
      },
    ]
    : isAuditor
      ? [
        {
          label: "FRAUD INTELLIGENCE",
          items: [
            { id: "dashboard", label: "Review Overview", icon: LayoutDashboard },
            {
              id: "fraud-review",
              label: "Pending Reviews",
              icon: ShieldAlert,
              badge: heldCount > 0 ? heldCount : undefined,
            },
            { id: "analytics", label: "Risk Analytics", icon: BarChart3 },
            { id: "audit-logs", label: "Review History", icon: ScrollText },
          ],
        },
        {
          label: "INVESTIGATION",
          items: [
            { id: "fulfillment", label: "Fulfillment Center", icon: Kanban },
            { id: "orders", label: "Orders Ledger", icon: PackageSearch },
            { id: "order-details", label: "Order Details", icon: FileText },
            { id: "exceptions", label: "Exceptions", icon: AlertTriangle },
          ],
        },
      ]
      : [
        {
          label: "COMMAND CENTER",
          items: [
            { id: "dashboard", label: "Command Center", icon: LayoutDashboard },
            { id: "analytics", label: "Analytics", icon: BarChart3 },
            { id: "orders", label: "All Orders", icon: PackageSearch },
            { id: "create-order", label: "Create Order", icon: PlusSquare },
            { id: "catalog", label: "Product Catalog", icon: ShoppingBag },
          ],
        },
        {
          label: "FULFILLMENT & RISK",
          items: [
            { id: "inventory", label: "Inventory", icon: Boxes },
            { id: "fulfillment", label: "Fulfillment Center", icon: Kanban },
            {
              id: "fraud-review",
              label: "Fraud Intelligence",
              icon: ShieldAlert,
              badge: heldCount > 0 ? heldCount : undefined,
            },
            { id: "customers", label: "Customers", icon: Users },
            { id: "exceptions", label: "Exceptions", icon: AlertTriangle },
          ],
        },
        {
          label: "PLATFORM OPS",
          items: [
            { id: "worker-queue", label: "Worker & Outbox", icon: Layers },
            { id: "audit-logs", label: "Audit Logs", icon: ScrollText },
            { id: "agents", label: "Agent Telemetry", icon: Bot },
            { id: "system-health", label: "System Health", icon: Activity },
            { id: "settings", label: "Settings", icon: Settings },
          ],
        },
      ];

  const groups = allGroups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => canAccessPage(userRole, item.id)),
    }))
    .filter((group) => group.items.length > 0);

  return (
    <aside
      className={`${collapsed ? "w-16" : "w-52 lg:w-64"
        } shrink-0 hidden md:flex flex-col bg-[var(--bg-sidebar)] text-[var(--text-sidebar)] border-r border-[var(--border-sidebar)] transition-[width] duration-150 select-none`}
    >
      {/* Brand Lockup */}
      <div className="h-14 px-3.5 border-b border-[var(--border-sidebar)] flex items-center justify-between">
        <button
          type="button"
          onClick={() => onNavigate(getDefaultPageForRole(userRole))}
          className="flex items-center text-left focus:outline-none cursor-pointer"
        >
          <OrderFlowLogo compact={collapsed} onDark />
        </button>
        {!collapsed && (
          <button
            type="button"
            onClick={onToggleCollapse}
            title="Collapse sidebar"
            aria-label="Collapse sidebar"
            className="w-7 h-7 rounded-[6px] inline-flex items-center justify-center text-[var(--text-sidebar-muted)] hover:text-white hover:bg-[var(--bg-sidebar-elevated)] transition-colors cursor-pointer"
          >
            <PanelLeftClose className="w-4 h-4" />
          </button>
        )}
      </div>

      {collapsed && (
        <div className="px-3 py-2 border-b border-[var(--border-sidebar)] flex justify-center">
          <button
            type="button"
            onClick={onToggleCollapse}
            title="Expand sidebar"
            aria-label="Expand sidebar"
            className="w-8 h-8 rounded-[6px] inline-flex items-center justify-center text-[var(--text-sidebar-muted)] hover:text-white hover:bg-[var(--bg-sidebar-elevated)] transition-colors cursor-pointer"
          >
            <PanelLeftOpen className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Navigation Groups */}
      <nav className="flex-1 px-2.5 py-4 space-y-5 overflow-y-auto" aria-label="Primary Navigation">
        {groups.map((group) => (
          <div key={group.label}>
            {!collapsed && (
              <div className="px-2.5 mb-1.5 text-[10px] font-semibold tracking-[0.08em] uppercase text-[var(--text-sidebar-muted)]">
                {group.label}
              </div>
            )}
            <div className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = currentPage === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onNavigate(item.id)}
                    title={collapsed ? item.label : undefined}
                    className={`w-full h-9 px-2.5 rounded-[7px] flex items-center justify-between text-[13px] transition-colors cursor-pointer ${active
                        ? "bg-blue-600/25 text-white border border-blue-400/35 font-semibold shadow-sm"
                        : "text-slate-300 hover:bg-[var(--bg-sidebar-elevated)] hover:text-white border border-transparent font-medium"
                      }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon
                        className={`w-4 h-4 shrink-0 ${active ? "text-blue-300" : "text-slate-400"
                          }`}
                      />
                      {!collapsed && <span className="truncate">{item.label}</span>}
                    </span>

                    {!collapsed && item.badge !== undefined && (
                      <span className="px-1.5 py-0.5 rounded-[4px] bg-amber-500/20 text-amber-300 border border-amber-400/30 font-mono text-[11px] font-semibold tabular-nums">
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Stream Connection Status */}
      <div className="px-3.5 py-3 border-t border-[var(--border-sidebar)] flex items-center justify-between text-[12px]">
        {!collapsed ? (
          <>
            <span className="text-[var(--text-sidebar-muted)] font-medium">Event Stream</span>
            <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-slate-200">
              <span
                className={`w-2 h-2 rounded-full ${isConnected ? "bg-emerald-400" : "bg-amber-400"
                  }`}
              />
              {isConnected ? "Live WS" : "Polling"}
            </span>
          </>
        ) : (
          <span
            className={`w-2 h-2 rounded-full mx-auto ${isConnected ? "bg-emerald-400" : "bg-amber-400"
              }`}
            title={isConnected ? "Event Stream Live" : "Adaptive Polling"}
          />
        )}
      </div>
    </aside>
  );
};
