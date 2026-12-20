export type UserRole = "admin" | "fraud_auditor" | "customer" | "operator";

export type NavPage =
  | "dashboard"
  | "customer-overview"
  | "analytics"
  | "orders"
  | "create-order"
  | "catalog"
  | "cart"
  | "inventory"
  | "fulfillment"
  | "fraud-review"
  | "customers"
  | "exceptions"
  | "worker-queue"
  | "audit-logs"
  | "order-details"
  | "agents"
  | "system-health"
  | "notifications"
  | "profile"
  | "settings";

export const ALL_NAV_PAGES: NavPage[] = [
  "dashboard",
  "customer-overview",
  "analytics",
  "orders",
  "create-order",
  "catalog",
  "cart",
  "inventory",
  "fulfillment",
  "fraud-review",
  "customers",
  "exceptions",
  "worker-queue",
  "audit-logs",
  "order-details",
  "agents",
  "system-health",
  "notifications",
  "profile",
  "settings",
];

export const PAGE_ROLE_ALLOWLIST: Record<NavPage, UserRole[] | "PUBLIC"> = {
  dashboard: ["admin", "fraud_auditor", "operator"],
  "customer-overview": ["customer"],
  analytics: ["admin", "fraud_auditor"],
  orders: ["admin", "fraud_auditor", "customer", "operator"],
  "create-order": ["admin", "customer", "operator"],
  catalog: "PUBLIC",
  cart: ["customer"],
  inventory: ["admin", "fraud_auditor"],
  fulfillment: ["admin", "fraud_auditor"],
  "fraud-review": ["admin", "fraud_auditor"],
  customers: ["admin"],
  exceptions: ["admin", "fraud_auditor"],
  "worker-queue": ["admin"],
  "audit-logs": ["admin", "fraud_auditor"],
  "order-details": ["admin", "fraud_auditor", "customer", "operator"],
  agents: ["admin", "fraud_auditor"],
  "system-health": ["admin"],
  notifications: ["admin", "fraud_auditor", "customer"],
  profile: ["customer", "fraud_auditor"],
  settings: ["admin"],
};

export function canAccessPage(role: string | null | undefined, page: NavPage): boolean {
  const rule = PAGE_ROLE_ALLOWLIST[page];
  if (rule === "PUBLIC") return true;
  if (!role) return false;
  return rule.includes(role as UserRole);
}

export function getDefaultPageForRole(role: string | null | undefined): NavPage {
  switch (role) {
    case "admin":
    case "operator":
      return "dashboard";
    case "fraud_auditor":
      return "fraud-review";
    case "customer":
      return "customer-overview";
    default:
      return "catalog";
  }
}

export const PAGE_META: Record<NavPage, { title: string; subtitle: string }> = {
  dashboard: {
    title: "Command Center",
    subtitle: "Real-time fulfillment orchestration, revenue KPIs & active risk alerts",
  },
  "customer-overview": {
    title: "My Workspace",
    subtitle: "Recent orders, active shipments & fast multi-item checkout",
  },
  analytics: {
    title: "Operations & Risk Analytics",
    subtitle: "Throughput trends, stage latencies, reservation outcomes & CSV export",
  },
  orders: {
    title: "Orders Ledger",
    subtitle: "Search, filter, sort & preview every fulfillment lifecycle",
  },
  "create-order": {
    title: "Create Order",
    subtitle: "Visual 5-step catalog ordering with live workflow orchestration",
  },
  catalog: {
    title: "Product Catalog",
    subtitle: "Searchable hardware catalog with live stock indicators & quick add",
  },
  cart: {
    title: "Cart",
    subtitle: "Review the items and quantities in your cart",
  },
  inventory: {
    title: "Warehouse Inventory",
    subtitle: "Stock utilization, atomic reservation ledger & authorized restock",
  },
  fulfillment: {
    title: "Fulfillment Center",
    subtitle: "Grouped pipeline board from intake through verified dispatch",
  },
  "fraud-review": {
    title: "Fraud Intelligence",
    subtitle: "Deterministic risk evidence, AI advisory summaries & review history",
  },
  customers: {
    title: "Customers Directory",
    subtitle: "Customer profiles, risk tiers & historical order statistics",
  },
  exceptions: {
    title: "Exceptions & Recovery",
    subtitle: "Holds, shortages, retries & dead-letter recovery guardrails",
  },
  "worker-queue": {
    title: "Worker & Outbox",
    subtitle: "Celery background task metrics & transactional outbox relay",
  },
  "audit-logs": {
    title: "Audit Explorer",
    subtitle: "Read-only immutable ledger across order_events and outbox",
  },
  "order-details": {
    title: "Order & Workflow Tracking",
    subtitle: "Interactive stage canvas, itemized ledger & status timeline",
  },
  agents: {
    title: "Agent Studio",
    subtitle: "Agent execution metrics, latency stats & registered tool schemas",
  },
  "system-health": {
    title: "Operational Insights",
    subtitle: "Live PostgreSQL, Redis, Celery & Outbox probes plus order inspector",
  },
  notifications: {
    title: "Notifications",
    subtitle: "Delivered & pending outbox customer order notices",
  },
  profile: {
    title: "Profile & Security",
    subtitle: "Active JWT role session, ownership scope & preferences",
  },
  settings: {
    title: "Platform Settings",
    subtitle: "Runtime environment capabilities, security boundaries & demo tools",
  },
};
