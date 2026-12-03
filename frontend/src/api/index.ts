import type {
  OrderState,
  Product,
  Customer,
  CustomerHistoryStats,
  OrderSummary,
  DashboardAnalytics,
  AgentsTelemetryResponse,
  FullOrderDetails,
  HeldOrder,
} from "../types";

const API_BASE = import.meta.env.VITE_API_URL
  ? `${import.meta.env.VITE_API_URL.replace(/\/$/, "")}/api`
  : "http://localhost:8000/api";

const TOKEN_STORAGE_KEY = "orderflow_access_token";

export function setAuthToken(token: string | null): void {
  if (typeof window === "undefined") return;
  if (token) {
    window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } else {
    window.localStorage.removeItem(TOKEN_STORAGE_KEY);
  }
}

export function getAuthHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const token = typeof window !== "undefined" ? window.localStorage.getItem(TOKEN_STORAGE_KEY) : null;
  return token ? { Authorization: `Bearer ${token}`, ...extra } : extra;
}

export async function loginAccount(email: string, password: string): Promise<{ access_token: string; role: string }> {
  const res = await fetch(`${API_BASE}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) throw new Error("Invalid credentials");
  const data = await res.json();
  setAuthToken(data.access_token);
  return data;
}

export async function fetchProducts(): Promise<Product[]> {
  const res = await fetch(`${API_BASE}/products`);
  if (!res.ok) throw new Error("Failed to load products");
  return res.json();
}

export async function fetchCustomers(): Promise<Customer[]> {
  const res = await fetch(`${API_BASE}/customers`);
  if (!res.ok) throw new Error("Failed to load customers");
  return res.json();
}

export async function fetchCustomerMemory(customerId: string): Promise<CustomerHistoryStats> {
  const res = await fetch(`${API_BASE}/customers/${customerId}/memory`);
  if (!res.ok) throw new Error("Failed to load customer memory");
  return res.json();
}

export async function processOrder(payload: any): Promise<OrderState> {
  const idempotencyKey =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `ui-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const res = await fetch(`${API_BASE}/orders/process`, {
    method: "POST",
    headers: getAuthHeaders({
      "Content-Type": "application/json",
      "Idempotency-Key": idempotencyKey,
    }),
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    throw new Error(errorData.detail || "Failed to process order pipeline");
  }
  return res.json();
}

export async function fetchOrders(): Promise<OrderSummary[]> {
  const res = await fetch(`${API_BASE}/orders`, { headers: getAuthHeaders() });
  if (!res.ok) throw new Error("Failed to load orders");
  return res.json();
}

export async function fetchOrderDetails(orderId: string): Promise<FullOrderDetails> {
  const res = await fetch(`${API_BASE}/orders/${orderId}`, { headers: getAuthHeaders() });
  if (!res.ok) throw new Error(`Failed to load order details for ${orderId}`);
  return res.json();
}

export async function fetchHeldOrders(): Promise<HeldOrder[]> {
  const res = await fetch(`${API_BASE}/orders/queue/held`, { headers: getAuthHeaders() });
  if (!res.ok) throw new Error("Failed to load held orders");
  return res.json();
}

export async function overrideHeldOrder(orderId: string, notes?: string): Promise<any> {
  const params = notes ? `?auditor_notes=${encodeURIComponent(notes)}` : "";
  const res = await fetch(`${API_BASE}/orders/${orderId}/override-hold${params}`, {
    method: "POST",
    headers: getAuthHeaders(),
  });
  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    throw new Error(errorData.detail || "Failed to override held order");
  }
  return res.json();
}

export async function rejectHeldOrder(orderId: string, reason?: string): Promise<any> {
  const params = reason ? `?rejection_reason=${encodeURIComponent(reason)}` : "";
  const res = await fetch(`${API_BASE}/orders/${orderId}/reject${params}`, {
    method: "POST",
    headers: getAuthHeaders(),
  });
  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    throw new Error(errorData.detail || "Failed to reject held order");
  }
  return res.json();
}

export async function fetchDashboardAnalytics(): Promise<DashboardAnalytics> {
  const res = await fetch(`${API_BASE}/dashboard/analytics`);
  if (!res.ok) throw new Error("Failed to load dashboard analytics");
  return res.json();
}

export async function fetchAgentsInfo(): Promise<any> {
  const res = await fetch(`${API_BASE}/agents/info`);
  if (!res.ok) throw new Error("Failed to load agent info");
  return res.json();
}

export async function fetchAgentsTelemetry(): Promise<AgentsTelemetryResponse> {
  const res = await fetch(`${API_BASE}/agents/telemetry`);
  if (!res.ok) throw new Error("Failed to load agent telemetry");
  return res.json();
}

export async function reseedDatabase(): Promise<any> {
  const res = await fetch(`${API_BASE}/seed`, { method: "POST" });
  if (!res.ok) throw new Error("Failed to reset sample data");
  return res.json();
}
