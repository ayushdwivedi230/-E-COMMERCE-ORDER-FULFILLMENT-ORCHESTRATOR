import { Suspense, lazy, useCallback, useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Lock } from "lucide-react";
import {
  SESSION_EXPIRED_EVENT,
  SESSION_UPDATED_EVENT,
  fetchHeldOrders,
  getStoredSession,
} from "./api";
import { queryKeys } from "./api/queryClient";
import { AuthDialog } from "./components/AuthDialog";
import { CommandPalette } from "./components/CommandPalette";
import { Header } from "./components/layout/Header";
import { OrderFlowLogo } from "./components/layout/OrderFlowLogo";
import { Sidebar } from "./components/layout/Sidebar";
import { Button, Drawer, Skeleton, ToastProvider, useToast } from "./components/ui";
import { ThemeProvider } from "./context/ThemeContext";
import { useOrderWebSocket } from "./hooks/useOrderWebSocket";
import {
  ALL_NAV_PAGES,
  PAGE_META,
  canAccessPage,
  getDefaultPageForRole,
  type NavPage,
} from "./utils/rbac";

// Route-level lazy loading for split production bundles
const DashboardPage = lazy(() =>
  import("./pages/DashboardPage").then((m) => ({ default: m.DashboardPage })),
);
const OrderManagementPage = lazy(() =>
  import("./pages/OrderManagementPage").then((m) => ({ default: m.OrderManagementPage })),
);
const CreateOrderPage = lazy(() =>
  import("./pages/CreateOrderPage").then((m) => ({ default: m.CreateOrderPage })),
);
const InventoryPage = lazy(() =>
  import("./pages/InventoryPage").then((m) => ({ default: m.InventoryPage })),
);
const ExceptionsPage = lazy(() =>
  import("./pages/ExceptionsPage").then((m) => ({ default: m.ExceptionsPage })),
);
const FraudReviewPage = lazy(() =>
  import("./pages/FraudReviewPage").then((m) => ({ default: m.FraudReviewPage })),
);
const WorkerQueuePage = lazy(() =>
  import("./pages/WorkerQueuePage").then((m) => ({ default: m.WorkerQueuePage })),
);
const AuditLogPage = lazy(() =>
  import("./pages/AuditLogPage").then((m) => ({ default: m.AuditLogPage })),
);
const OrderDetailsPage = lazy(() =>
  import("./pages/OrderDetailsPage").then((m) => ({ default: m.OrderDetailsPage })),
);
const AgentMonitoringPage = lazy(() =>
  import("./pages/AgentMonitoringPage").then((m) => ({ default: m.AgentMonitoringPage })),
);
const SystemHealthPage = lazy(() =>
  import("./pages/SystemHealthPage").then((m) => ({ default: m.SystemHealthPage })),
);

function parseRouteFromLocation(role: string | null | undefined): {
  page: NavPage;
  orderId: string | null;
} {
  if (typeof window === "undefined") {
    return { page: getDefaultPageForRole(role), orderId: null };
  }
  const params = new URLSearchParams(window.location.search);
  const queryPage = params.get("page") as NavPage | null;
  const queryId = params.get("id");
  if (queryPage && ALL_NAV_PAGES.includes(queryPage)) {
    return { page: queryPage, orderId: queryId };
  }

  const rawHash = window.location.hash.replace(/^#\/?/, "");
  if (!rawHash) {
    return { page: getDefaultPageForRole(role), orderId: null };
  }
  const [hashPage, hashQuery = ""] = rawHash.split("?");
  if (hashPage === "order-details") {
    const hParams = new URLSearchParams(hashQuery);
    return { page: "order-details", orderId: hParams.get("id") };
  }
  if (ALL_NAV_PAGES.includes(hashPage as NavPage)) {
    return { page: hashPage as NavPage, orderId: null };
  }
  return { page: getDefaultPageForRole(role), orderId: null };
}

function AppContent() {
  const { pushToast } = useToast();
  const qc = useQueryClient();
  const [session, setSession] = useState(() => getStoredSession());

  const initial = parseRouteFromLocation(session?.role);
  const [currentPage, setCurrentPage] = useState<NavPage>(initial.page);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(initial.orderId);
  const [preselectedSku, setPreselectedSku] = useState<string | null>(null);
  const [viewResetKey, setViewResetKey] = useState<number>(0);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const [authModalOpen, setAuthModalOpen] = useState<boolean>(false);
  const [paletteOpen, setPaletteOpen] = useState<boolean>(false);

  // Sync URL hash changes cleanly (preserving query params on filtered tables)
  useEffect(() => {
    const syncRoute = () => {
      const parsed = parseRouteFromLocation(getStoredSession()?.role);
      setCurrentPage(parsed.page);
      if (parsed.orderId) setSelectedOrderId(parsed.orderId);
    };
    window.addEventListener("hashchange", syncRoute);
    window.addEventListener("popstate", syncRoute);
    return () => {
      window.removeEventListener("hashchange", syncRoute);
      window.removeEventListener("popstate", syncRoute);
    };
  }, []);

  // Listen for automatic refresh updates or expired sessions
  useEffect(() => {
    const onUpdated = () => setSession(getStoredSession());
    const onExpired = () => {
      setSession(null);
      setAuthModalOpen(true);
      pushToast(
        "error",
        "Session Expired",
        "Your authentication session expired. Please sign in again to continue.",
      );
    };
    window.addEventListener(SESSION_UPDATED_EVENT, onUpdated);
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
    return () => {
      window.removeEventListener(SESSION_UPDATED_EVENT, onUpdated);
      window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
    };
  }, [pushToast]);

  // Global Ctrl+K / Cmd+K shortcut for Command Palette
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const canSeeFraudBadge =
    session?.role === "admin" || session?.role === "fraud_auditor";

  const { data: heldOrders = [] } = useQuery({
    queryKey: queryKeys.heldOrders,
    queryFn: ({ signal }) => fetchHeldOrders(signal),
    enabled: canSeeFraudBadge,
    staleTime: 20_000,
  });

  const heldOrdersCount = heldOrders.filter(
    (o) => o.status === "HELD" || o.status === "HELD_FOR_REVIEW",
  ).length;

  const handleWsEvent = useCallback(() => {
    qc.invalidateQueries({ queryKey: ["orders"] }).catch(() => {});
    qc.invalidateQueries({ queryKey: queryKeys.dashboardAnalytics }).catch(() => {});
    qc.invalidateQueries({ queryKey: queryKeys.notifications }).catch(() => {});
  }, [qc]);

  const { isConnected } = useOrderWebSocket(handleWsEvent);

  const navigate = (page: NavPage) => {
    setCurrentPage(page);
    setMobileMenuOpen(false);
    if (page !== "order-details") {
      window.location.hash = `#/${page}`;
    } else if (selectedOrderId) {
      window.location.hash = `#/order-details?id=${selectedOrderId}`;
    } else {
      window.location.hash = "#/order-details";
    }
  };

  const openOrderDetails = (orderId: string) => {
    setSelectedOrderId(orderId);
    setCurrentPage("order-details");
    setMobileMenuOpen(false);
    window.location.hash = `#/order-details?id=${orderId}`;
  };

  const handleCreateWithSku = (sku: string) => {
    setPreselectedSku(sku);
    navigate("create-order");
  };

  const resetActiveViews = () => {
    setViewResetKey((prev) => prev + 1);
  };

  const authorizedForCurrentPage = canAccessPage(session?.role, currentPage);

  return (
    <div className="min-h-screen flex bg-[var(--bg-app)] text-[var(--text-primary)]">
      <Sidebar
        currentPage={currentPage}
        onNavigate={navigate}
        heldCount={heldOrdersCount}
        isConnected={isConnected}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
        userRole={session?.role}
      />

      <div className="flex-1 flex flex-col min-w-0">
        <Header
          currentPage={currentPage}
          onNavigate={navigate}
          onOpenOrder={openOrderDetails}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          onOpenAuthModal={() => setAuthModalOpen(true)}
          onOpenCommandPalette={() => setPaletteOpen(true)}
          session={session}
          onSessionChange={() => {
            const next = getStoredSession();
            setSession(next);
            if (!canAccessPage(next?.role, currentPage)) {
              navigate(getDefaultPageForRole(next?.role));
            }
            resetActiveViews();
          }}
          onDataRefresh={resetActiveViews}
        />

        <main className="flex-1 overflow-y-auto overflow-x-hidden p-4 sm:p-6 lg:p-8" key={`${currentPage}-${viewResetKey}`}>
          <div className="max-w-7xl mx-auto">
            {!authorizedForCurrentPage ? (
              <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[6px] p-8 max-w-xl mx-auto mt-8 text-center space-y-4 shadow-[var(--shadow-subtle)]">
                <div className="w-11 h-11 rounded-[6px] bg-[var(--bg-subtle)] text-[var(--status-warning)] flex items-center justify-center mx-auto">
                  <Lock className="w-5 h-5" />
                </div>
                <div className="space-y-1">
                  <h2 className="text-[16px] font-semibold text-[var(--text-primary)]">
                    {session
                      ? `Access Restricted for Role "${session.role}"`
                      : "Authentication Required"}
                  </h2>
                  <p className="text-[13px] text-[var(--text-secondary)]">
                    {session
                      ? `Your active role (${session.role}) is not permitted to access "${PAGE_META[currentPage].title}". Backend API endpoints enforce this boundary independently.`
                      : `Sign in with an authorized OrderFlow account to access "${PAGE_META[currentPage].title}".`}
                  </p>
                </div>
                <div className="flex items-center justify-center gap-2.5 pt-1">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => navigate(getDefaultPageForRole(session?.role))}
                  >
                    Go to Permitted Workspace
                  </Button>
                  <Button variant="primary" size="sm" onClick={() => setAuthModalOpen(true)}>
                    {session ? "Switch Account" : "Sign In"}
                  </Button>
                </div>
              </div>
            ) : (
              <Suspense fallback={<Skeleton className="h-72 w-full" />}>
                {currentPage === "dashboard" && (
                  <DashboardPage
                    onViewOrder={openOrderDetails}
                    onNavigateToFraud={() => navigate("fraud-review")}
                    onNavigateToExceptions={() => navigate("exceptions")}
                    onRequireAuth={() => setAuthModalOpen(true)}
                  />
                )}
                {currentPage === "orders" && (
                  <OrderManagementPage
                    onViewOrder={openOrderDetails}
                    onNavigateToCreate={() => navigate("create-order")}
                    onRequireAuth={() => setAuthModalOpen(true)}
                    userRole={session?.role}
                  />
                )}
                {currentPage === "create-order" && (
                  <CreateOrderPage
                    key={preselectedSku || "default-sku"}
                    initialSku={preselectedSku}
                    userRole={session?.role}
                    userCustomerId={session?.customer_id}
                    onViewOrderDetails={openOrderDetails}
                    onRequireAuth={() => setAuthModalOpen(true)}
                  />
                )}
                {currentPage === "inventory" && (
                  <InventoryPage
                    onCreateWithSku={handleCreateWithSku}
                    onViewOrder={openOrderDetails}
                    userRole={session?.role}
                  />
                )}
                {currentPage === "exceptions" && (
                  <ExceptionsPage
                    userRole={session?.role}
                    onViewOrder={openOrderDetails}
                    onNavigateToFraud={() => navigate("fraud-review")}
                    onRequireAuth={() => setAuthModalOpen(true)}
                  />
                )}
                {currentPage === "fraud-review" && (
                  <FraudReviewPage
                    onViewOrderDetails={openOrderDetails}
                    onRequireAuth={() => setAuthModalOpen(true)}
                  />
                )}
                {currentPage === "worker-queue" && (
                  <WorkerQueuePage
                    onViewOrder={openOrderDetails}
                    onRequireAuth={() => setAuthModalOpen(true)}
                  />
                )}
                {currentPage === "audit-logs" && (
                  <AuditLogPage
                    onViewOrder={openOrderDetails}
                    onRequireAuth={() => setAuthModalOpen(true)}
                  />
                )}
                {currentPage === "order-details" && (
                  <OrderDetailsPage
                    orderId={selectedOrderId}
                    userRole={session?.role}
                    onSelectOrder={openOrderDetails}
                    onBack={() => navigate("orders")}
                    onRequireAuth={() => setAuthModalOpen(true)}
                  />
                )}
                {currentPage === "agents" && (
                  <AgentMonitoringPage
                    onViewOrder={openOrderDetails}
                    onRequireAuth={() => setAuthModalOpen(true)}
                  />
                )}
                {currentPage === "system-health" && (
                  <SystemHealthPage
                    onViewOrder={openOrderDetails}
                    onRequireAuth={() => setAuthModalOpen(true)}
                    userRole={session?.role}
                  />
                )}
              </Suspense>
            )}
          </div>
        </main>
      </div>

      {/* Mobile Role-Scoped Navigation Drawer */}
      <Drawer
        open={mobileMenuOpen}
        onClose={() => setMobileMenuOpen(false)}
        title="OrderFlow Navigation"
      >
        <div className="mb-4 pb-3 border-b border-[var(--border-default)]">
          <OrderFlowLogo />
        </div>
        <div className="space-y-1">
          {ALL_NAV_PAGES.filter((id) => canAccessPage(session?.role, id)).map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => navigate(id)}
              className={`w-full px-3 py-2 rounded-[6px] text-left text-[13px] font-medium cursor-pointer ${
                currentPage === id
                  ? "bg-[var(--accent-tint)] text-[var(--accent-primary)] font-semibold"
                  : "text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
              }`}
            >
              {PAGE_META[id].title}
            </button>
          ))}
        </div>
      </Drawer>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        userRole={session?.role}
        onNavigate={navigate}
        onOpenOrder={openOrderDetails}
        onCreateWithSku={handleCreateWithSku}
      />

      <AuthDialog
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={(newSess) => {
          setSession(getStoredSession());
          qc.invalidateQueries().catch(() => {});
          if (!canAccessPage(newSess.role, currentPage)) {
            navigate(getDefaultPageForRole(newSess.role));
          }
          resetActiveViews();
        }}
      />
    </div>
  );
}

export function App() {
  return (
    <ThemeProvider>
      <ToastProvider>
        <AppContent />
      </ToastProvider>
    </ThemeProvider>
  );
}

export default App;
