import React, { useState } from "react";
import {
  ChevronDown,
  ExternalLink,
  LogIn,
  LogOut,
  Menu,
  Moon,
  Plus,
  RotateCcw,
  Sun,
  UserCheck,
} from "lucide-react";
import { useTheme } from "../../context/ThemeContext";
import { ROOT_BASE, loginAccount, reseedDatabase, setAuthToken } from "../../api";
import type { NavPage } from "./Sidebar";
import {
  Badge,
  Button,
  ConfirmDialog,
  DropdownMenu,
  IconButton,
  SearchField,
  useToast,
} from "../ui";

interface HeaderProps {
  currentPage: NavPage;
  onNavigate: (page: NavPage) => void;
  onOpenOrder: (orderId: string) => void;
  onOpenMobileMenu: () => void;
  onOpenAuthModal: () => void;
  session: { role: string; email: string; customer_id?: string | null } | null;
  onSessionChange: () => void;
  onDataRefresh?: () => void;
}

const PAGE_TITLES: Record<NavPage, string> = {
  dashboard: "Overview",
  orders: "Orders",
  "create-order": "Create Order",
  inventory: "Inventory",
  "fraud-review": "Fraud Review",
  "order-details": "Order Details",
  agents: "Agent Telemetry",
  "system-health": "System Health",
};

export const Header: React.FC<HeaderProps> = ({
  currentPage,
  onNavigate,
  onOpenOrder,
  onOpenMobileMenu,
  onOpenAuthModal,
  session,
  onSessionChange,
  onDataRefresh,
}) => {
  const { theme, toggleTheme } = useTheme();
  const { pushToast } = useToast();
  const [quickOrderQuery, setQuickOrderQuery] = useState("");
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [resetting, setResetting] = useState(false);

  const handleQuickLookup = () => {
    const trimmed = quickOrderQuery.trim().toUpperCase();
    if (!trimmed) return;
    onOpenOrder(trimmed);
    setQuickOrderQuery("");
  };

  const handleConfirmReset = async () => {
    setResetting(true);
    try {
      await reseedDatabase();
      pushToast("success", "Baseline Data Restored", "Catalog SKUs, customers, and sample history re-seeded.");
      if (onDataRefresh) onDataRefresh();
      setConfirmResetOpen(false);
    } catch (err: unknown) {
      pushToast(
        "error",
        "Reset Failed",
        err instanceof Error ? err.message : "Could not re-seed database",
      );
    } finally {
      setResetting(false);
    }
  };

  const handleQuickRoleSwitch = async (email: string, password: string, label: string) => {
    try {
      const res = await loginAccount(email, password);
      window.localStorage.setItem("orderflow_active_role", `${label} (${res.role})`);
      onSessionChange();
      pushToast("success", "Signed In", `${res.email} (${res.role})`);
      if (onDataRefresh) onDataRefresh();
    } catch (err: unknown) {
      pushToast("error", "Sign-In Failed", err instanceof Error ? err.message : "Invalid credentials");
    }
  };

  const handleSignOut = () => {
    setAuthToken(null);
    window.localStorage.removeItem("orderflow_active_role");
    onSessionChange();
    pushToast("info", "Signed Out", "Cleared JWT session from browser storage.");
    if (onDataRefresh) onDataRefresh();
  };

  return (
    <>
      <header className="h-14 shrink-0 bg-[var(--bg-surface)] border-b border-[var(--border-default)] px-4 sm:px-6 flex items-center justify-between gap-4 sticky top-0 z-20">
        {/* Left: Mobile Menu + Breadcrumb + Quick Lookup */}
        <div className="flex items-center gap-3 min-w-0">
          <div className="md:hidden">
            <IconButton label="Open navigation" onClick={onOpenMobileMenu}>
              <Menu className="w-4 h-4" />
            </IconButton>
          </div>
          <div className="hidden sm:flex items-center gap-2 text-[13px]">
            <span className="text-[var(--text-muted)]">OrderFlow</span>
            <span className="text-[var(--text-muted)]">/</span>
            <span className="font-semibold text-[var(--text-primary)]">
              {PAGE_TITLES[currentPage]}
            </span>
          </div>
          <div className="w-48 lg:w-64 hidden md:block ml-2">
            <SearchField
              value={quickOrderQuery}
              onChange={setQuickOrderQuery}
              onSubmit={handleQuickLookup}
              placeholder="Jump to order ID (ORD-...)"
            />
          </div>
        </div>

        {/* Right: Actions & Session */}
        <div className="flex items-center gap-2">
          {currentPage !== "create-order" && (
            <Button
              variant="primary"
              size="sm"
              leftIcon={<Plus className="w-3.5 h-3.5" />}
              onClick={() => onNavigate("create-order")}
            >
              Create Order
            </Button>
          )}

          <Button
            variant="secondary"
            size="sm"
            leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
            onClick={() => setConfirmResetOpen(true)}
            className="hidden lg:inline-flex"
          >
            Reset Seed
          </Button>

          <a
            href={`${ROOT_BASE}/docs`}
            target="_blank"
            rel="noreferrer"
            className="hidden xl:inline-flex items-center gap-1.5 h-8 px-2.5 rounded-[6px] border border-[var(--border-default)] text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors"
          >
            <span>OpenAPI</span>
            <ExternalLink className="w-3 h-3" />
          </a>

          <IconButton
            label={theme === "light" ? "Switch to dark theme" : "Switch to light theme"}
            variant="secondary"
            size="sm"
            onClick={toggleTheme}
          >
            {theme === "light" ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
          </IconButton>

          {/* Session / Role Switcher */}
          {session ? (
            <DropdownMenu
              trigger={
                <Button variant="secondary" size="sm" rightIcon={<ChevronDown className="w-3.5 h-3.5" />}>
                  <UserCheck className="w-3.5 h-3.5 text-[var(--status-success)]" />
                  <span className="hidden sm:inline max-w-[120px] truncate">{session.email}</span>
                  <Badge tone="accent" mono>
                    {session.role}
                  </Badge>
                </Button>
              }
              items={[
                {
                  id: "switch-admin",
                  label: "Switch to Admin",
                  onSelect: () => handleQuickRoleSwitch("admin@orderflow.local", "AdminPassword123!", "Admin"),
                },
                {
                  id: "switch-auditor",
                  label: "Switch to Fraud Auditor",
                  onSelect: () =>
                    handleQuickRoleSwitch("auditor@orderflow.local", "AuditorPassword123!", "Auditor"),
                },
                {
                  id: "switch-customer",
                  label: "Switch to Customer (CUST-001)",
                  onSelect: () =>
                    handleQuickRoleSwitch("customer@orderflow.local", "CustomerPassword123!", "Customer"),
                },
                {
                  id: "open-auth",
                  label: "Credentials Login / Register...",
                  onSelect: onOpenAuthModal,
                },
                {
                  id: "sign-out",
                  label: "Sign Out",
                  icon: <LogOut className="w-3.5 h-3.5" />,
                  danger: true,
                  onSelect: handleSignOut,
                },
              ]}
            />
          ) : (
            <div className="flex items-center gap-1.5">
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<LogIn className="w-3.5 h-3.5" />}
                onClick={onOpenAuthModal}
              >
                Sign In
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => handleQuickRoleSwitch("admin@orderflow.local", "AdminPassword123!", "Admin")}
                className="hidden xl:inline-flex"
              >
                Admin
              </Button>
            </div>
          )}
        </div>
      </header>

      <ConfirmDialog
        open={confirmResetOpen}
        onClose={() => setConfirmResetOpen(false)}
        onConfirm={handleConfirmReset}
        title="Reset Baseline Catalog & Customers"
        message="Re-seeds sample customers, products, historical orders, and demo RBAC accounts idempotently without dropping tables."
        confirmLabel="Reset Baseline Data"
        loading={resetting}
      />
    </>
  );
};
