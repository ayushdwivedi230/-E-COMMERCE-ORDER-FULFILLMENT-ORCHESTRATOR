export type UserRole = "admin" | "fraud_auditor" | "customer";

export type NavPage =
  | "dashboard"
  | "orders"
  | "create-order"
  | "inventory"
  | "exceptions"
  | "fraud-review"
  | "worker-queue"
  | "audit-logs"
  | "order-details"
  | "agents"
  | "system-health";

export const ALL_NAV_PAGES: NavPage[] = [
  "dashboard",
  "orders",
  "create-order",
  "inventory",
  "exceptions",
  "fraud-review",
  "worker-queue",
  "audit-logs",
  "order-details",
  "agents",
  "system-health",
];

export const PAGE_ROLE_ALLOWLIST: Record<NavPage, UserRole[] | "PUBLIC"> = {
  dashboard: ["admin", "fraud_auditor"],
  orders: ["admin", "fraud_auditor", "customer"],
  "create-order": ["admin", "customer"],
  inventory: "PUBLIC",
  exceptions: ["admin", "fraud_auditor"],
  "fraud-review": ["admin", "fraud_auditor"],
  "worker-queue": ["admin"],
  "audit-logs": ["admin", "fraud_auditor"],
  "order-details": ["admin", "fraud_auditor", "customer"],
  agents: ["admin", "fraud_auditor"],
  "system-health": ["admin"],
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
      return "dashboard";
    case "fraud_auditor":
      return "fraud-review";
    case "customer":
      return "orders";
    default:
      return "inventory";
  }
}

export const PAGE_META: Record<NavPage, { title: string; subtitle: string }> = {
  dashboard: { title: "Overview", subtitle: "Operational KPIs, fulfillment distribution & risk telemetry" },
  orders: { title: "Orders", subtitle: "Filter, search, sort & inspect fulfillment lifecycles" },
  "create-order": { title: "Create Order", subtitle: "Submit synchronous or asynchronous multi-item orders" },
  inventory: { title: "Inventory", subtitle: "Available, reserved & on-hand stock ledger" },
  exceptions: { title: "Fulfillment Exceptions", subtitle: "Holds, shortages, retries & dead-letter recovery" },
  "fraud-review": { title: "Fraud Review", subtitle: "Deterministic risk flags & compliance review queue" },
  "worker-queue": { title: "Worker & Outbox Queue", subtitle: "Celery jobs, retries & transactional outbox relay" },
  "audit-logs": { title: "Audit Explorer", subtitle: "Immutable state-machine & outbox event ledger" },
  "order-details": { title: "Order Details", subtitle: "Timeline, items, shipment & operational audit" },
  agents: { title: "Agent Telemetry", subtitle: "Agent pipeline latency & tool definitions" },
  "system-health": { title: "System Health", subtitle: "Live PostgreSQL, Redis, Celery & Outbox probes" },
};
