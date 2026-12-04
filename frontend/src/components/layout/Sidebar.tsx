import React from "react";
import {
  Activity,
  AlertTriangle,
  Bot,
  Boxes,
  FileText,
  Layers,
  LayoutDashboard,
  PackageSearch,
  PanelLeftClose,
  PanelLeftOpen,
  PlusSquare,
  ScrollText,
  ShieldAlert,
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
  const allGroups: NavGroup[] = [
    {
      label: "WORKSPACE",
      items: [
        { id: "dashboard", label: "Overview", icon: LayoutDashboard },
        {
          id: "orders",
          label: userRole === "customer" ? "My Orders" : "Orders",
          icon: PackageSearch,
        },
        { id: "create-order", label: "Create Order", icon: PlusSquare },
        { id: "inventory", label: "Inventory", icon: Boxes },
      ],
    },
    {
      label: "OPERATIONS",
      items: [
        {
          id: "fraud-review",
          label: "Fraud Review",
          icon: ShieldAlert,
          badge: heldCount > 0 ? heldCount : undefined,
        },
        { id: "exceptions", label: "Exceptions", icon: AlertTriangle },
        { id: "order-details", label: "Order Details", icon: FileText },
      ],
    },
    {
      label: "INFRASTRUCTURE",
      items: [
        { id: "worker-queue", label: "Worker & Outbox", icon: Layers },
        { id: "audit-logs", label: "Audit Explorer", icon: ScrollText },
        { id: "agents", label: "Agent Telemetry", icon: Bot },
        { id: "system-health", label: "System Health", icon: Activity },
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
      className={`${
        collapsed ? "w-16" : "w-60"
      } shrink-0 hidden md:flex flex-col bg-[var(--bg-surface)] border-r border-[var(--border-default)] transition-[width] duration-150 select-none`}
    >
      {/* Workspace Brand */}
      <div className="h-14 px-3.5 border-b border-[var(--border-default)] flex items-center justify-between">
        <button
          type="button"
          onClick={() => onNavigate(getDefaultPageForRole(userRole))}
          className="flex items-center text-left focus:outline-none cursor-pointer"
        >
          <OrderFlowLogo compact={collapsed} />
        </button>
        {!collapsed && (
          <button
            type="button"
            onClick={onToggleCollapse}
            title="Collapse sidebar"
            aria-label="Collapse sidebar"
            className="w-7 h-7 rounded-[6px] inline-flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors cursor-pointer"
          >
            <PanelLeftClose className="w-4 h-4" />
          </button>
        )}
      </div>

      {collapsed && (
        <div className="px-3 py-2 border-b border-[var(--border-default)] flex justify-center">
          <button
            type="button"
            onClick={onToggleCollapse}
            title="Expand sidebar"
            aria-label="Expand sidebar"
            className="w-8 h-8 rounded-[6px] inline-flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors cursor-pointer"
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
              <div className="px-2.5 mb-1.5 text-[11px] font-semibold tracking-[0.06em] uppercase text-[var(--text-muted)]">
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
                    className={`w-full h-9 px-2.5 rounded-[6px] flex items-center justify-between text-[13px] transition-colors cursor-pointer ${
                      active
                        ? "bg-[var(--accent-tint)] text-[var(--accent-primary)] font-semibold"
                        : "text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] font-medium"
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon
                        className={`w-4 h-4 shrink-0 ${
                          active ? "text-[var(--accent-primary)]" : "text-[var(--text-muted)]"
                        }`}
                      />
                      {!collapsed && <span className="truncate">{item.label}</span>}
                    </span>

                    {!collapsed && item.badge !== undefined && (
                      <span className="px-1.5 py-0.5 rounded-[4px] bg-[var(--status-error-bg)] text-[var(--status-error)] border border-[var(--status-error-border)] font-mono text-[11px] font-medium tabular-nums">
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
      <div className="px-3.5 py-3 border-t border-[var(--border-default)] flex items-center justify-between text-[12px]">
        {!collapsed ? (
          <>
            <span className="text-[var(--text-secondary)] font-medium">Event Stream</span>
            <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-[var(--text-primary)]">
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  isConnected ? "bg-[var(--status-success)]" : "bg-[var(--status-warning)]"
                }`}
              />
              {isConnected ? "Live WS" : "Adaptive"}
            </span>
          </>
        ) : (
          <span
            className={`w-2 h-2 rounded-full mx-auto ${
              isConnected ? "bg-[var(--status-success)]" : "bg-[var(--status-warning)]"
            }`}
            title={isConnected ? "Event Stream Live" : "Adaptive Query Polling"}
          />
        )}
      </div>
    </aside>
  );
};
