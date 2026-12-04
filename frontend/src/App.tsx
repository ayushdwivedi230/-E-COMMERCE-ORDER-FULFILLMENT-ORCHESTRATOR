import { useCallback, useEffect, useState } from "react";
import { ThemeProvider } from "./context/ThemeContext";
import { AuthDialog } from "./components/AuthDialog";
import { Header } from "./components/layout/Header";
import { OrderFlowLogo } from "./components/layout/OrderFlowLogo";
import { Sidebar } from "./components/layout/Sidebar";
import type { NavPage } from "./components/layout/Sidebar";
import { Drawer, ToastProvider } from "./components/ui";
import { AgentMonitoringPage } from "./pages/AgentMonitoringPage";
import { CreateOrderPage } from "./pages/CreateOrderPage";
import { DashboardPage } from "./pages/DashboardPage";
import { FraudReviewPage } from "./pages/FraudReviewPage";
import { InventoryPage } from "./pages/InventoryPage";
import { OrderDetailsPage } from "./pages/OrderDetailsPage";
import { OrderManagementPage } from "./pages/OrderManagementPage";
import { SystemHealthPage } from "./pages/SystemHealthPage";
import { useOrderWebSocket } from "./hooks/useOrderWebSocket";
import { fetchHeldOrders, getStoredSession } from "./api";

const VALID_PAGES: NavPage[] = [
  "dashboard",
  "orders",
  "create-order",
  "inventory",
  "fraud-review",
  "order-details",
  "agents",
  "system-health",
];

function getInitialRoute(): { page: NavPage; orderId: string | null } {
  if (typeof window === "undefined") return { page: "dashboard", orderId: null };
  const params = new URLSearchParams(window.location.search);
  const queryPage = params.get("page") as NavPage | null;
  const queryId = params.get("id");
  if (queryPage && VALID_PAGES.includes(queryPage)) {
    return { page: queryPage, orderId: queryId };
  }
  const hash = window.location.hash.replace("#/", "").replace("#", "");
  if (hash.startsWith("order-details")) {
    const queryIdx = hash.indexOf("?id=");
    const id = queryIdx !== -1 ? hash.substring(queryIdx + 4) : null;
    return { page: "order-details", orderId: id };
  }
  if (VALID_PAGES.includes(hash as NavPage)) {
    return { page: hash as NavPage, orderId: null };
  }
  return { page: "dashboard", orderId: null };
}

function AppContent() {
  const initial = getInitialRoute();
  const [currentPage, setCurrentPage] = useState<NavPage>(initial.page);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(initial.orderId);
  const [preselectedSku, setPreselectedSku] = useState<string | null>(null);
  const [heldOrdersCount, setHeldOrdersCount] = useState<number>(0);
  const [refreshTrigger, setRefreshTrigger] = useState<number>(0);
  const [viewResetKey, setViewResetKey] = useState<number>(0);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const [authModalOpen, setAuthModalOpen] = useState<boolean>(false);
  const [session, setSession] = useState(() => getStoredSession());

  useEffect(() => {
    const syncRoute = () => {
      const params = new URLSearchParams(window.location.search);
      const queryPage = params.get("page") as NavPage | null;
      const queryId = params.get("id");
      if (queryId) setSelectedOrderId(queryId);
      if (queryPage && VALID_PAGES.includes(queryPage)) {
        setCurrentPage(queryPage);
        return;
      }

      const hash = window.location.hash.replace("#/", "").replace("#", "");
      if (hash.startsWith("order-details")) {
        setCurrentPage("order-details");
        const queryIdx = hash.indexOf("?id=");
        if (queryIdx !== -1) {
          const id = hash.substring(queryIdx + 4);
          if (id) setSelectedOrderId(id);
        }
      } else if (VALID_PAGES.includes(hash as NavPage)) {
        setCurrentPage(hash as NavPage);
      }
    };
    window.addEventListener("hashchange", syncRoute);
    window.addEventListener("popstate", syncRoute);
    return () => {
      window.removeEventListener("hashchange", syncRoute);
      window.removeEventListener("popstate", syncRoute);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchHeldOrders()
      .then((held) => {
        if (!cancelled) setHeldOrdersCount(held.length);
      })
      .catch(() => {
        if (!cancelled) setHeldOrdersCount(0);
      });
    return () => {
      cancelled = true;
    };
  }, [refreshTrigger, session]);

  const handleWsEvent = useCallback(() => {
    setRefreshTrigger((prev) => prev + 1);
  }, []);

  const { isConnected } = useOrderWebSocket(handleWsEvent);

  const navigate = (page: NavPage) => {
    setCurrentPage(page);
    setMobileMenuOpen(false);
    if (page !== "order-details") {
      window.location.hash = `#/${page}`;
    } else if (selectedOrderId) {
      window.location.hash = `#/order-details?id=${selectedOrderId}`;
    } else {
      window.location.hash = `#/order-details`;
    }
  };

  const openOrderDetails = (orderId: string) => {
    setSelectedOrderId(orderId);
    setCurrentPage("order-details");
    window.location.hash = `#/order-details?id=${orderId}`;
  };

  const handleCreateWithSku = (sku: string) => {
    setPreselectedSku(sku);
    navigate("create-order");
  };

  const refreshAll = () => setRefreshTrigger((prev) => prev + 1);
  const resetActiveViews = () => {
    setRefreshTrigger((prev) => prev + 1);
    setViewResetKey((prev) => prev + 1);
  };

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
          session={session}
          onSessionChange={() => {
            setSession(getStoredSession());
            resetActiveViews();
          }}
          onDataRefresh={resetActiveViews}
        />

        <main className="flex-1 overflow-y-auto p-6 lg:p-8" key={`${currentPage}-${viewResetKey}`}>
          <div className="max-w-7xl mx-auto">
            {currentPage === "dashboard" && (
              <DashboardPage
                onViewOrder={openOrderDetails}
                onNavigateToFraud={() => navigate("fraud-review")}
              />
            )}
            {currentPage === "orders" && (
              <OrderManagementPage
                onViewOrder={openOrderDetails}
                onNavigateToCreate={() => navigate("create-order")}
                onRequireAuth={() => setAuthModalOpen(true)}
              />
            )}
            {currentPage === "create-order" && (
              <CreateOrderPage
                initialSku={preselectedSku}
                onOrderCreated={() => refreshAll()}
                onViewOrderDetails={openOrderDetails}
                onRequireAuth={() => setAuthModalOpen(true)}
              />
            )}
            {currentPage === "inventory" && (
              <InventoryPage onCreateWithSku={handleCreateWithSku} />
            )}
            {currentPage === "fraud-review" && (
              <FraudReviewPage
                onViewOrderDetails={openOrderDetails}
                onRefreshMetrics={refreshAll}
                onRequireAuth={() => setAuthModalOpen(true)}
              />
            )}
            {currentPage === "order-details" && (
              <OrderDetailsPage
                orderId={selectedOrderId}
                onSelectOrder={openOrderDetails}
                onBack={() => navigate("orders")}
                onRequireAuth={() => setAuthModalOpen(true)}
              />
            )}
            {currentPage === "agents" && <AgentMonitoringPage />}
            {currentPage === "system-health" && (
              <SystemHealthPage onViewOrder={openOrderDetails} userRole={session?.role} />
            )}
          </div>
        </main>
      </div>

      {/* Mobile Navigation Drawer */}
      <Drawer
        open={mobileMenuOpen}
        onClose={() => setMobileMenuOpen(false)}
        title="OrderFlow Navigation"
      >
        <div className="mb-4 pb-3 border-b border-[var(--border-default)]">
          <OrderFlowLogo />
        </div>
        <div className="space-y-1">
          {(
            [
              ["dashboard", "Overview"],
              ["orders", "Orders"],
              ["create-order", "Create Order"],
              ["inventory", "Inventory"],
              ["fraud-review", "Fraud Review"],
              ["order-details", "Order Details"],
              ["agents", "Agent Telemetry"],
              ["system-health", "System Health"],
            ] as Array<[NavPage, string]>
          ).map(([id, label]) => (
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
              {label}
            </button>
          ))}
        </div>
      </Drawer>

      <AuthDialog
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={() => {
          setSession(getStoredSession());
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
