import { Suspense, lazy, useCallback, useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Lock } from "lucide-react";
import {
  SESSION_EXPIRED_EVENT,
  SESSION_UPDATED_EVENT,
  fetchHeldOrders,
  getStoredSession,
  listCompanyWorkspaces,
  setActiveWorkspace,
  logoutAccount,
  restoreSession,
} from "./api";
import { queryKeys } from "./api/queryClient";
import { AuthDialog } from "./components/AuthDialog";
import { AccountActionDialog, type AccountLink } from "./components/AccountActionDialog";
import { CommandPalette } from "./components/CommandPalette";
import { Header } from "./components/layout/Header";
import { WorkspaceStatus, type StreamStatus } from "./components/layout/WorkspaceStatus";
import { OrderFlowLogo } from "./components/layout/OrderFlowLogo";
import { Sidebar } from "./components/layout/Sidebar";
import { Button, Drawer, Skeleton, ToastProvider, useToast } from "./components/ui";
import { ThemeProvider } from "./context/ThemeContext";
import { useOrderWebSocket } from "./hooks/useOrderWebSocket";
import { AccessPage, PublicLanding, type Portal } from "./pages/PublicEntry";
import { apiConfiguration } from "./api/config";
import type { CartItem } from "./pages/CartPage";
import { workspaceRole, type CompanyWorkspace } from "./types/workspaces";
import {
  ALL_NAV_PAGES,
  PAGE_META,
  canAccessPage,
  getDefaultPageForRole,
  type NavPage,
} from "./utils/rbac";

const StorefrontPage = lazy(() => import("./pages/StorefrontPage"));
const WorkspacesPage = lazy(() => import("./pages/WorkspacesPage"));

const DashboardPage = lazy(() =>
  import("./pages/DashboardPage").then((m) => ({ default: m.DashboardPage })),
);
const CustomerOverviewPage = lazy(() =>
  import("./pages/CustomerOverviewPage").then((m) => ({ default: m.CustomerOverviewPage })),
);
const AnalyticsPage = lazy(() =>
  import("./pages/AnalyticsPage").then((m) => ({ default: m.AnalyticsPage })),
);
const OrderManagementPage = lazy(() =>
  import("./pages/OrderManagementPage").then((m) => ({ default: m.OrderManagementPage })),
);
const CreateOrderPage = lazy(() =>
  import("./pages/CreateOrderPage").then((m) => ({ default: m.CreateOrderPage })),
);
const CatalogPage = lazy(() =>
  import("./pages/CatalogPage").then((m) => ({ default: m.CatalogPage })),
);
const CartPage = lazy(() => import("./pages/CartPage").then((m) => ({ default: m.CartPage })));
const InventoryPage = lazy(() =>
  import("./pages/InventoryPage").then((m) => ({ default: m.InventoryPage })),
);
const FulfillmentCenterPage = lazy(() =>
  import("./pages/FulfillmentCenterPage").then((m) => ({ default: m.FulfillmentCenterPage })),
);
const ExceptionsPage = lazy(() =>
  import("./pages/ExceptionsPage").then((m) => ({ default: m.ExceptionsPage })),
);
const FraudReviewPage = lazy(() =>
  import("./pages/FraudReviewPage").then((m) => ({ default: m.FraudReviewPage })),
);
const CustomersPage = lazy(() =>
  import("./pages/CustomersPage").then((m) => ({ default: m.CustomersPage })),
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
const NotificationsPage = lazy(() =>
  import("./pages/NotificationsPage").then((m) => ({ default: m.NotificationsPage })),
);
const ProfileSettingsPage = lazy(() =>
  import("./pages/ProfileSettingsPage").then((m) => ({ default: m.ProfileSettingsPage })),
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

function readAccountLink(): AccountLink | null {
  const prefix = "#account-action?";
  if (!window.location.hash.startsWith(prefix)) return null;
  const params = new URLSearchParams(window.location.hash.slice(prefix.length));
  const kind = params.get("action");
  const token = params.get("token");
  if ((kind === "customer_invite" || kind === "password_reset") && token?.length === 43) {
    return { kind, token };
  }
  return null;
}

function AppContent() {
  const { pushToast } = useToast();
  const qc = useQueryClient();
  const [identity, setSession] = useState(() => getStoredSession());
  const [workspace, setWorkspace] = useState<CompanyWorkspace | null>(null);
  const [inviteToken, setInviteToken] = useState<string | null>(() => {
    const [page, query] = window.location.hash.split("?");
    return page === "#/join-workspace" ? new URLSearchParams(query).get("token") : null;
  });
  const session = identity && workspace
    ? { ...identity, role: workspaceRole[workspace.role], customer_id: null }
    : identity;
  const companies = useQuery({
    queryKey: ["company-workspaces", identity?.email],
    queryFn: listCompanyWorkspaces,
    enabled: Boolean(identity),
    staleTime: 20_000,
  });

  const initial = parseRouteFromLocation(session?.role);
  const [currentPage, setCurrentPage] = useState<NavPage>(initial.page);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(initial.orderId);
  const [preselectedItem, setPreselectedItem] = useState<{ sku: string; qty: number } | null>(null);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [checkoutItems, setCheckoutItems] = useState<CartItem[]>();
  const [locationHash, setLocationHash] = useState(() => inviteToken ? "#/workspaces" : window.location.hash);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const [authModalOpen, setAuthModalOpen] = useState<boolean>(false);
  const [accountLink, setAccountLink] = useState(readAccountLink);
  const [paletteOpen, setPaletteOpen] = useState<boolean>(false);

  useEffect(() => {
    if (inviteToken) {
      window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}#/workspaces`);
    }
    if (window.location.hash.startsWith("#account-action?")) {
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    }
  }, [inviteToken]);

  useEffect(() => {
    const syncRoute = () => {
      const hash = window.location.hash;
      const [page, query] = hash.split("?");
      if (page === "#/join-workspace") {
        const token = new URLSearchParams(query).get("token");
        if (token) {
          setInviteToken(token);
          window.history.replaceState(null, "", "#/workspaces");
          setLocationHash("#/workspaces");
        }
        return;
      }
      setLocationHash(hash);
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

  useEffect(() => {
    let active = true;
    let currentIdentity = getStoredSession()?.email;
    const onUpdated = () => {
      const next = getStoredSession();
      if (currentIdentity !== next?.email) {
        setActiveWorkspace(null);
        setWorkspace(null);
        qc.clear();
        setCart([]);
        setCheckoutItems(undefined);
        currentIdentity = next?.email;
      }
      setSession(next);
    };
    const onExpired = () => {
      setSession(null);
      setActiveWorkspace(null);
      setWorkspace(null);
      setAuthModalOpen(true);
      pushToast(
        "error",
        "Session Expired",
        "Your authentication session expired. Please sign in again to continue.",
      );
    };
    window.addEventListener(SESSION_UPDATED_EVENT, onUpdated);
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
    void restoreSession().then((restored) => {
      if (active && restored && !window.location.hash && !window.location.search) {
        setCurrentPage(getDefaultPageForRole(getStoredSession()?.role));
      }
    });
    return () => {
      active = false;
      window.removeEventListener(SESSION_UPDATED_EVENT, onUpdated);
      window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
    };
  }, [pushToast, qc]);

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
    qc.invalidateQueries({ queryKey: ["orders"] }).catch(() => { });
    qc.invalidateQueries({ queryKey: queryKeys.dashboardAnalytics }).catch(() => { });
    qc.invalidateQueries({ queryKey: ["analytics"] }).catch(() => { });
    qc.invalidateQueries({ queryKey: queryKeys.notifications }).catch(() => { });
  }, [qc]);

  const { isConnected, reconnecting } = useOrderWebSocket(session ? `${session.email}:${workspace?.id ?? "personal"}` : undefined, handleWsEvent);
  const stream: StreamStatus = !session ? "Sign-in required" : apiConfiguration.problem ? "Unavailable" :
    isConnected ? "Connected" : reconnecting ? "Reconnecting" : "Connecting";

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

  const navigateFilteredOrders = (status: string) => {
    setCurrentPage("orders");
    setMobileMenuOpen(false);
    window.location.hash = `#/orders?status=${encodeURIComponent(status)}`;
  };

  const openOrderDetails = (orderId: string) => {
    setSelectedOrderId(orderId);
    setCurrentPage("order-details");
    setMobileMenuOpen(false);
    window.location.hash = `#/order-details?id=${orderId}`;
  };

  const handleCreateWithSku = (sku: string, qty: number = 1) => {
    if (session?.role === "customer") {
      setCart((items) => items.some((item) => item.sku === sku)
        ? items.map((item) => item.sku === sku ? { ...item, quantity: item.quantity + qty } : item)
        : [...items, { sku, quantity: qty }]);
      navigate("cart");
      return;
    }
    setPreselectedItem({ sku, qty });
    navigate("create-order");
  };

  function switchWorkspace(next: CompanyWorkspace | null) {
    if (identity) {
      const key = `orderflow:workspace:${identity.email}`;
      if (next) window.sessionStorage.setItem(key, next.id);
      else window.sessionStorage.removeItem(key);
    }
    setActiveWorkspace(next?.id ?? null);
    setWorkspace(next);
    qc.clear();
    setSelectedOrderId(null);
    setPreselectedItem(null);
    setCart([]);
    setCheckoutItems(undefined);
    setInviteToken(null);
    navigate(getDefaultPageForRole(next ? workspaceRole[next.role] : identity?.role));
  }

  const workspaceKey = identity ? `orderflow:workspace:${identity.email}` : null;
  const rememberedWorkspace = workspaceKey ? window.sessionStorage.getItem(workspaceKey) : null;

  useEffect(() => {
    if (!companies.data || !workspaceKey || !rememberedWorkspace) return;
    const current = companies.data.find((item) => item.id === rememberedWorkspace) ?? null;
    if (current?.id === workspace?.id && current?.role === workspace?.role) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled || window.sessionStorage.getItem(workspaceKey) !== rememberedWorkspace) return;
      if (!current) window.sessionStorage.removeItem(workspaceKey);
      setActiveWorkspace(current?.id ?? null);
      setWorkspace(current);
      qc.clear();
      setCart([]);
      setCheckoutItems(undefined);
      setSelectedOrderId(null);
      if (!locationHash.startsWith("#/workspaces")) {
        const role = current ? workspaceRole[current.role] : identity?.role;
        const page = parseRouteFromLocation(role).page;
        if (!canAccessPage(role, page)) window.location.hash = `#/${getDefaultPageForRole(role)}`;
      }
    });
    return () => { cancelled = true; };
  }, [workspace, companies.data, qc, identity?.role, workspaceKey, rememberedWorkspace, locationHash]);

  const resetActiveViews = () => { void qc.invalidateQueries(); };
  const authorizedForCurrentPage = canAccessPage(session?.role, currentPage);
  const customer = session?.role === "customer";
  const workspaceHub = locationHash === "#/workspaces";
  const portal: Portal | null = locationHash === "#/sign-in/company" || workspaceHub ? "company" :
    locationHash === "#/sign-in/customer" ? "customer" : null;
  function openPortal(next: Portal) {
    window.location.hash = `#/sign-in/${next}`;
  }

  const storefrontSlug = locationHash.match(/^#\/store\/([a-z0-9]+(?:-[a-z0-9]+)*)$/)?.[1];
  if (storefrontSlug) {
    return <Suspense fallback={<Skeleton className="h-72" />}>
      <StorefrontPage key={storefrontSlug} slug={storefrontSlug} identity={identity?.email} />
    </Suspense>;
  }

  if (!session && !accountLink && portal) {
    return <AccessPage
      key={portal}
      portal={portal}
      onPortal={openPortal}
      onAuthenticated={(next) => {
        if (inviteToken || (portal === "company" && next.role === "customer")) {
          window.location.hash = "#/workspaces";
        } else navigate(getDefaultPageForRole(next.role));
      }}
    />;
  }
  if (identity && rememberedWorkspace && !workspace && !workspaceHub && !companies.isError) {
    return <main className="of-ws"><p role="status">Opening your workspace…</p></main>;
  }
  if (identity && (workspaceHub || (rememberedWorkspace && !workspace && companies.isError))) {
    return <Suspense fallback={<Skeleton className="h-72" />}>
      <WorkspacesPage
        key={workspace?.id ?? "personal"}
        email={identity.email}
        workspaces={companies.data ?? []}
        selected={workspace}
        inviteToken={inviteToken}
        loading={companies.isLoading}
        loadError={companies.error?.message}
        onOpened={switchWorkspace}
        onSaved={(next) => {
          setWorkspace(next);
          void qc.invalidateQueries({ queryKey: ["company-workspaces"] });
        }}
        onBack={() => navigate(getDefaultPageForRole(session?.role))}
        onSignOut={logoutAccount}
      />
    </Suspense>;
  }
  if (!session && !authModalOpen && !accountLink && (!locationHash || locationHash === "#/") && !window.location.search) {
    return <PublicLanding onPortal={openPortal} onCatalog={() => navigate("catalog")} />;
  }

  return (
    <div className="min-h-screen flex bg-[var(--bg-app)] text-[var(--text-primary)] overflow-x-hidden">
      {!customer && <Sidebar
        currentPage={currentPage}
        onNavigate={navigate}
        heldCount={heldOrdersCount}
        stream={stream}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
        userRole={session?.role}
      />}

      <div className="flex-1 flex flex-col min-w-0">
        {customer ? (
          <header className="of-customer-nav">
            <button type="button" onClick={() => navigate("customer-overview")} aria-label="Customer home"><OrderFlowLogo /></button>
            <nav aria-label="Customer portal">
              {[
                ["catalog", "Shop"], ["cart", cart.length ? `Cart (${cart.length})` : "Cart"], ["orders", "My orders"],
                ["notifications", "Updates"], ["profile", "Account"],
              ].map(([page, label]) => (
                <button key={page} type="button" aria-current={page === currentPage ? "page" : undefined} onClick={() => navigate(page as NavPage)}>{label}</button>
              ))}
            </nav>
            <button type="button" className="of-btn of-btn--outline" onClick={() => {
              void logoutAccount().then(() => { window.location.hash = "#/"; }).catch((failure: unknown) => {
                pushToast("error", "Sign-out failed", failure instanceof Error ? failure.message : "Please try again.");
              });
            }}>Sign out</button>
          </header>
        ) : <Header
          currentPage={currentPage}
          onNavigate={navigate}
          onOpenOrder={openOrderDetails}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          onOpenAuthModal={() => setAuthModalOpen(true)}
          onOpenCommandPalette={() => setPaletteOpen(true)}
          session={session}
          status={<WorkspaceStatus role={session?.role} stream={stream} />}
          onSessionChange={() => {
            const next = getStoredSession();
            setSession(next);
            if (!canAccessPage(next?.role, currentPage)) {
              navigate(getDefaultPageForRole(next?.role));
            }
            resetActiveViews();
          }}
          onDataRefresh={resetActiveViews}
        />}

        {identity && <div className="of-ws-switch">
          <label>Workspace
            <select value={workspace?.id ?? ""} onChange={(event) => {
              const id = event.target.value;
              const next = companies.data?.find((item) => item.id === id);
              if (next || !id) switchWorkspace(next ?? null);
            }}>
              <option value="">{identity.role === "customer" ? "Personal storefront" : "Existing operations"}</option>
              {workspace && !companies.data?.some((item) => item.id === workspace.id) && (
                <option value={workspace.id}>{workspace.name}</option>
              )}
              {companies.data?.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          <a className="of-text-action" href="#/workspaces">{workspace ? "Workspace settings" : "Manage workspaces"}</a>
        </div>}

        <main
          className="flex-1 overflow-y-auto overflow-x-hidden p-4 sm:p-6 lg:p-8"
          key={`${workspace?.id ?? "personal"}:${currentPage}`}
        >
          <div className="max-w-7xl mx-auto">
            {!authorizedForCurrentPage ? (
              <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-8 max-w-xl mx-auto mt-8 text-center space-y-4 shadow-[var(--shadow-card)]">
                <div className="w-11 h-11 rounded-[8px] bg-[var(--bg-subtle)] text-[var(--status-warning)] flex items-center justify-center mx-auto">
                  <Lock className="w-5 h-5" />
                </div>
                <div className="space-y-1">
                  <h2 className="text-[16px] font-semibold text-[var(--text-primary)]">
                    {session
                      ? `Access Restricted for Role "${session.role}"`
                      : "Sign in to continue"}
                  </h2>
                  <p className="text-[13px] text-[var(--text-secondary)]">
                    {session ? `Your account does not have access to ${PAGE_META[currentPage].title}.` : `Sign in with your OrderFlow account to open ${PAGE_META[currentPage].title}.`}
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
                    onNavigateToAnalytics={() => navigate("analytics")}
                    onNavigateToInventory={() => navigate("inventory")}
                    onNavigateToCreate={() => navigate("create-order")}
                    onRequireAuth={() => setAuthModalOpen(true)}
                    onFilterOrders={navigateFilteredOrders}
                  />
                )}
                {currentPage === "customer-overview" && (
                  <CustomerOverviewPage
                    onBrowseCatalog={() => navigate("catalog")}
                    onCreateWithSku={(sku) => handleCreateWithSku(sku, 1)}
                    onViewOrder={openOrderDetails}
                    onViewNotifications={() => navigate("notifications")}
                  />
                )}
                {currentPage === "analytics" && (
                  <AnalyticsPage
                    onFilterOrders={navigateFilteredOrders}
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
                    key={preselectedItem ? `${preselectedItem.sku}-${preselectedItem.qty}` : "default-sku"}
                    initialSku={preselectedItem?.sku}
                    initialQty={preselectedItem?.qty}
                    initialItems={checkoutItems}
                    userRole={session?.role}
                    userCustomerId={session?.customer_id}
                    onViewOrderDetails={openOrderDetails}
                    onRequireAuth={() => setAuthModalOpen(true)}
                    onOrderCreated={() => { setCart([]); setCheckoutItems(undefined); }}
                  />
                )}
                {currentPage === "catalog" && (
                  <CatalogPage
                    onAddToOrder={handleCreateWithSku}
                    userRole={session?.role}
                  />
                )}
                {currentPage === "cart" && (
                  <CartPage
                    items={cart}
                    onQuantity={(sku, quantity) => setCart((items) => quantity === 0
                      ? items.filter((item) => item.sku !== sku)
                      : items.map((item) => item.sku === sku ? { ...item, quantity } : item))}
                    onShop={() => navigate("catalog")}
                    onCheckout={() => { setCheckoutItems(cart); navigate("create-order"); }}
                  />
                )}
                {currentPage === "inventory" && (
                  <InventoryPage
                    onCreateWithSku={(sku) => handleCreateWithSku(sku, 1)}
                    onViewOrder={openOrderDetails}
                    userRole={session?.role}
                  />
                )}
                {currentPage === "fulfillment" && (
                  <FulfillmentCenterPage
                    onViewOrder={openOrderDetails}
                    onRequireAuth={() => setAuthModalOpen(true)}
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
                {currentPage === "customers" && (
                  <CustomersPage
                    onViewOrder={openOrderDetails}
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
                {currentPage === "notifications" && (
                  <NotificationsPage
                    onViewOrder={openOrderDetails}
                    onRequireAuth={() => setAuthModalOpen(true)}
                    userRole={session?.role}
                  />
                )}
                {(currentPage === "profile" || currentPage === "settings") && (
                  <ProfileSettingsPage
                    mode={currentPage}
                    session={session}
                    onSessionChange={() => {
                      const next = getStoredSession();
                      setSession(next);
                      if (!canAccessPage(next?.role, currentPage)) {
                        navigate(getDefaultPageForRole(next?.role));
                      }
                      resetActiveViews();
                    }}
                    onOpenAuth={() => setAuthModalOpen(true)}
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
              className={`w-full px-3 py-2 rounded-[6px] text-left text-[13px] font-medium cursor-pointer ${currentPage === id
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
        onCreateWithSku={(sku) => handleCreateWithSku(sku, 1)}
      />

      <AuthDialog
        open={authModalOpen && !accountLink}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={(newSess) => {
          setSession(getStoredSession());
          qc.invalidateQueries().catch(() => { });
          if (!canAccessPage(newSess.role, currentPage)) {
            navigate(getDefaultPageForRole(newSess.role));
          }
          resetActiveViews();
        }}
      />
      {accountLink && (
        <AccountActionDialog
          link={accountLink}
          onClose={() => setAccountLink(null)}
          onComplete={(newSession) => {
            setAccountLink(null);
            if (newSession) {
              navigate(getDefaultPageForRole(newSession.role));
              return;
            }
            pushToast("success", "Password changed", "Sign in with your new password.");
            setAuthModalOpen(true);
            void restoreSession();
          }}
        />
      )}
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
