import React, { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bell,
  ChevronDown,
  Command,
  DatabaseZap,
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
import {
  ROOT_BASE,
  fetchAuthCapabilities,
  fetchNotifications,
  loadDemoFixtures,
  reseedDatabase,
  logoutAccount,
} from "../../api";
import { queryKeys } from "../../api/queryClient";
import { useTheme } from "../../context/themeStore";
import { PAGE_META, canAccessPage, type NavPage } from "../../utils/rbac";
import {
  Badge,
  Button,
  ConfirmDialog,
  DropdownMenu,
  IconButton,
  SearchField,
  StatusBadge,
  useToast,
} from "../ui";

interface HeaderProps {
  currentPage: NavPage;
  onNavigate: (page: NavPage) => void;
  onOpenOrder: (orderId: string) => void;
  onOpenMobileMenu: () => void;
  onOpenAuthModal: () => void;
  onOpenCommandPalette: () => void;
  session: { role: string; email: string; customer_id?: string | null } | null;
  onSessionChange: () => void;
  onDataRefresh?: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  currentPage,
  onNavigate,
  onOpenOrder,
  onOpenMobileMenu,
  onOpenAuthModal,
  onOpenCommandPalette,
  session,
  onSessionChange,
  onDataRefresh,
}) => {
  const { theme, toggleTheme } = useTheme();
  const { pushToast } = useToast();
  const qc = useQueryClient();
  const [quickOrderQuery, setQuickOrderQuery] = useState("");
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [loadingFixtures, setLoadingFixtures] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const notifRef = useRef<HTMLDivElement>(null);

  const isAdmin = session?.role === "admin";
  const isStaff = session?.role === "admin" || session?.role === "fraud_auditor";

  const { data: capabilities } = useQuery({
    queryKey: queryKeys.capabilities,
    queryFn: fetchAuthCapabilities,
    staleTime: 60_000,
  });

  const { data: notifications = [] } = useQuery({
    queryKey: queryKeys.notifications,
    queryFn: ({ signal }) => fetchNotifications(20, signal),
    enabled: Boolean(session),
    refetchInterval: session ? 30_000 : false,
  });

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
    };
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, []);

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
      await qc.invalidateQueries();
      pushToast("success", "Baseline Data Restored", "Catalog SKUs, customers, and accounts verified.");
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

  const handleLoadFixtures = async () => {
    setLoadingFixtures(true);
    try {
      const res = await loadDemoFixtures();
      await qc.invalidateQueries();
      pushToast(
        "success",
        "Demo Scenarios Loaded",
        res.count > 0
          ? `Added ${res.count} synthetic lifecycle records (dispatched, held, OOS, retrying, failed).`
          : "All deterministic demo fixtures are already loaded.",
      );
      if (onDataRefresh) onDataRefresh();
    } catch (err: unknown) {
      pushToast(
        "error",
        "Demo Fixture Load Failed",
        err instanceof Error ? err.message : "Failed to load demo fixtures",
      );
    } finally {
      setLoadingFixtures(false);
    }
  };

  const handleSignOut = async () => {
    try {
      await logoutAccount();
      qc.clear();
      onSessionChange();
      pushToast("info", "Signed Out", "This device's session has ended.");
      if (onDataRefresh) onDataRefresh();
    } catch (error) {
      pushToast("error", "Sign-out failed", (error as Error).message);
    }
  };

  const pendingOrUnreadCount = notifications.filter(
    (n) => n.delivery_status !== "DELIVERED",
  ).length;

  return (
    <>
      <header className="h-14 shrink-0 bg-[var(--bg-surface)] border-b border-[var(--border-default)] px-3 sm:px-6 flex items-center justify-between gap-2 sm:gap-3 sticky top-0 z-20">
        {/* Left: Mobile Menu + Breadcrumb + Quick Order Jump */}
        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
          <div className="md:hidden shrink-0">
            <IconButton label="Open navigation" onClick={onOpenMobileMenu}>
              <Menu className="w-4 h-4" />
            </IconButton>
          </div>
          <div className="hidden lg:flex items-center gap-2 text-[13px] min-w-0">
            <span className="text-[var(--text-muted)] shrink-0">OrderFlow AI</span>
            <span className="text-[var(--text-muted)] shrink-0">/</span>
            <span className="font-semibold text-[var(--text-primary)] truncate max-w-[180px]">
              {PAGE_META[currentPage]?.title || currentPage}
            </span>
          </div>
          <div className="flex sm:hidden text-[13px] font-semibold text-[var(--text-primary)] truncate">
            {PAGE_META[currentPage]?.title || currentPage}
          </div>

          {session && (
            <div className="w-40 xl:w-44 hidden xl:block ml-1 shrink-0">
              <SearchField
                value={quickOrderQuery}
                onChange={setQuickOrderQuery}
                onSubmit={handleQuickLookup}
                placeholder="Jump to order"
              />
            </div>
          )}

          <button
            type="button"
            onClick={onOpenCommandPalette}
            title="Open Command Palette (Ctrl+K)"
            className="hidden md:inline-flex items-center gap-2 h-8 px-2.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-hover)] text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <span className="hidden 2xl:inline">Quick jump...</span>
            <span className="inline-flex items-center gap-0.5 font-mono text-[10px] px-1 py-0.5 rounded-[4px] bg-[var(--bg-surface)] border border-[var(--border-default)]">
              <Command className="w-2.5 h-2.5" />K
            </span>
          </button>
        </div>

        {/* Right: Contextual Actions, Notifications, Theme & Account */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {capabilities?.demo_mode && <Badge tone="warning">Demo</Badge>}
          {canAccessPage(session?.role, "create-order") && currentPage !== "create-order" && (
            <span className="hidden sm:inline-flex">
              <Button
                variant="primary"
                size="sm"
                leftIcon={<Plus className="w-3.5 h-3.5" />}
                onClick={() => onNavigate("create-order")}
              >
                Create Order
              </Button>
            </span>
          )}

          {isAdmin && capabilities?.demo_mode && (
            <span className="hidden xl:inline-flex">
              <DropdownMenu
                trigger={
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={loadingFixtures}
                    leftIcon={<DatabaseZap className="w-3.5 h-3.5" />}
                  >
                    Demo Tools
                  </Button>
                }
                items={[
                  {
                    id: "load-demo-fixtures",
                    label: "Load 6 Lifecycle Scenarios",
                    icon: <DatabaseZap className="w-3.5 h-3.5" />,
                    onSelect: handleLoadFixtures,
                  },
                  {
                    id: "reset-seed",
                    label: "Reset Baseline Seed",
                    icon: <RotateCcw className="w-3.5 h-3.5" />,
                    onSelect: () => setConfirmResetOpen(true),
                  },
                ]}
              />
            </span>
          )}

          {isStaff && (
            <a
              href={`${ROOT_BASE}/docs`}
              target="_blank"
              rel="noreferrer"
              className="hidden 2xl:inline-flex items-center gap-1.5 h-8 px-2.5 rounded-[6px] border border-[var(--border-default)] text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors whitespace-nowrap"
            >
              <span>OpenAPI</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          )}

          {/* Real Notifications Popover */}
          {session && (
            <div className="relative" ref={notifRef}>
              <button
                type="button"
                aria-label="Notifications"
                onClick={() => setNotifOpen((v) => !v)}
                className="relative w-8 h-8 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] inline-flex items-center justify-center transition-colors cursor-pointer"
              >
                <Bell className="w-4 h-4" />
                {pendingOrUnreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-[var(--status-error)] text-white font-mono text-[10px] font-semibold flex items-center justify-center">
                    {pendingOrUnreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-1.5 w-80 sm:w-96 rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-default)] shadow-[var(--shadow-popover)] z-40 overflow-hidden">
                  <div className="px-3.5 py-2.5 border-b border-[var(--border-default)] flex items-center justify-between">
                    <span className="text-[12px] font-semibold text-[var(--text-primary)]">
                      Order Notifications ({notifications.length})
                    </span>
                    <span className="text-[11px] font-mono text-[var(--text-muted)]">
                      Outbox + Delivered
                    </span>
                  </div>
                  <div className="max-h-72 overflow-y-auto divide-y divide-[var(--border-default)]">
                    {notifications.length === 0 ? (
                      <div className="p-5 text-center text-[12px] text-[var(--text-secondary)]">
                        No order notifications recorded for your scope yet.
                      </div>
                    ) : (
                      notifications.map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => {
                            setNotifOpen(false);
                            onOpenOrder(n.order_id);
                          }}
                          className="w-full text-left px-3.5 py-2.5 hover:bg-[var(--bg-hover)] transition-colors cursor-pointer space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-[11px] font-semibold text-[var(--accent-primary)]">
                              {n.order_id}
                            </span>
                            <StatusBadge status={n.delivery_status} />
                          </div>
                          <div className="text-[12px] font-medium text-[var(--text-primary)] truncate">
                            {n.subject}
                          </div>
                          <div className="text-[11px] text-[var(--text-secondary)] line-clamp-2">
                            {n.body}
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          <IconButton
            label={theme === "light" ? "Switch to dark theme" : "Switch to light theme"}
            variant="secondary"
            size="sm"
            onClick={toggleTheme}
          >
            {theme === "light" ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
          </IconButton>

          {/* Session Menu (zero embedded credentials) */}
          {session ? (
            <DropdownMenu
              trigger={
                <Button variant="secondary" size="sm" rightIcon={<ChevronDown className="w-3.5 h-3.5" />}>
                  <UserCheck className="w-3.5 h-3.5 text-[var(--status-success)]" />
                  <span className="hidden lg:inline max-w-[120px] truncate">{session.email}</span>
                  <span className="hidden xl:inline-flex">
                    <Badge tone="accent" mono>
                      {session.role}
                    </Badge>
                  </span>
                </Button>
              }
              items={[
                {
                  id: "open-auth",
                  label: "Switch Account / Sign In...",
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
            <Button
              variant="primary"
              size="sm"
              leftIcon={<LogIn className="w-3.5 h-3.5" />}
              onClick={onOpenAuthModal}
            >
              Sign In
            </Button>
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
