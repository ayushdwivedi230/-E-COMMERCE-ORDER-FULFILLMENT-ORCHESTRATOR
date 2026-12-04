import type {
  OrderState,
  Product,
  Customer,
  CustomerHistoryStats,
  OrderSummary,
  OrdersPageResponse,
  DashboardAnalytics,
  AgentsTelemetryResponse,
  FullOrderDetails,
  HeldOrder,
  AuthSession,
  AsyncOrderAccepted,
  SystemHealthResponse,
  SystemReadyResponse,
  RunLogSummary,
} from "../types";

export const ROOT_BASE = import.meta.env.VITE_API_URL
  ? import.meta.env.VITE_API_URL.replace(/\/$/, "")
  : "http://localhost:8000";

const API_BASE = `${ROOT_BASE}/api`;

const TOKEN_STORAGE_KEY = "orderflow_access_token";
const REFRESH_STORAGE_KEY = "orderflow_refresh_token";
const SESSION_STORAGE_KEY = "orderflow_session_meta";

export function setAuthToken(token: string | null): void {
  if (typeof window === "undefined") return;
  if (token) {
    window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } else {
    window.localStorage.removeItem(TOKEN_STORAGE_KEY);
    window.localStorage.removeItem(REFRESH_STORAGE_KEY);
    window.localStorage.removeItem(SESSION_STORAGE_KEY);
  }
}

export function setStoredSession(session: AuthSession | null): void {
  if (typeof window === "undefined") return;
  if (!session) {
    setAuthToken(null);
    return;
  }
  window.localStorage.setItem(TOKEN_STORAGE_KEY, session.access_token);
  if (session.refresh_token) {
    window.localStorage.setItem(REFRESH_STORAGE_KEY, session.refresh_token);
  }
  window.localStorage.setItem(
    SESSION_STORAGE_KEY,
    JSON.stringify({
      role: session.role,
      email: session.email,
      customer_id: session.customer_id ?? null,
    }),
  );
}

export function getStoredSession(): { role: string; email: string; customer_id?: string | null } | null {
  if (typeof window === "undefined") return null;
  const token = window.localStorage.getItem(TOKEN_STORAGE_KEY);
  const raw = window.localStorage.getItem(SESSION_STORAGE_KEY);
  if (!token || !raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function getAuthHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const token = typeof window !== "undefined" ? window.localStorage.getItem(TOKEN_STORAGE_KEY) : null;
  return token ? { Authorization: `Bearer ${token}`, ...extra } : extra;
}

async function parseError(res: Response, fallback: string): Promise<Error> {
  const errorData = await res.json().catch(() => ({}));
  const detail = typeof errorData?.detail === "string" ? errorData.detail : fallback;
  return new Error(detail);
}

export async function loginAccount(email: string, password: string): Promise<AuthSession> {
  const res = await fetch(`${API_BASE}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) throw await parseError(res, "Invalid email or password");
  const data: AuthSession = await res.json();
  setStoredSession(data);
  return data;
}

export async function registerAccount(
  email: string,
  fullName: string,
  password: string,
): Promise<AuthSession> {
  const res = await fetch(`${API_BASE}/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, full_name: fullName, password }),
  });
  if (!res.ok) throw await parseError(res, "Account registration failed");
  const data: AuthSession = await res.json();
  setStoredSession(data);
  return data;
}

export async function fetchProducts(): Promise<Product[]> {
  const res = await fetch(`${API_BASE}/products`);
  if (!res.ok) throw await parseError(res, "Failed to load product catalog");
  return res.json();
}

export async function fetchCustomers(): Promise<Customer[]> {
  const res = await fetch(`${API_BASE}/customers`);
  if (!res.ok) throw await parseError(res, "Failed to load customers");
  return res.json();
}

export async function fetchCustomerMemory(customerId: string): Promise<CustomerHistoryStats> {
  const res = await fetch(`${API_BASE}/customers/${customerId}/memory`);
  if (!res.ok) throw await parseError(res, "Failed to load customer history");
  return res.json();
}

function generateIdempotencyKey(): string {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `ui-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export async function processOrder(payload: Record<string, unknown>): Promise<OrderState> {
  const res = await fetch(`${API_BASE}/orders/process`, {
    method: "POST",
    headers: getAuthHeaders({
      "Content-Type": "application/json",
      "Idempotency-Key": generateIdempotencyKey(),
    }),
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw await parseError(res, "Failed to process order pipeline");
  return res.json();
}

export async function createAsyncOrder(payload: Record<string, unknown>): Promise<AsyncOrderAccepted> {
  const res = await fetch(`${API_BASE}/orders`, {
    method: "POST",
    headers: getAuthHeaders({
      "Content-Type": "application/json",
      "Idempotency-Key": generateIdempotencyKey(),
    }),
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw await parseError(res, "Failed to queue asynchronous order");
  return res.json();
}

export async function fetchOrders(): Promise<OrderSummary[]> {
  const res = await fetch(`${API_BASE}/orders`, { headers: getAuthHeaders() });
  if (!res.ok) throw await parseError(res, "Failed to load orders");
  return res.json();
}

export async function fetchOrdersPaginated(params: {
  limit?: number;
  offset?: number;
  status?: string;
  sort_by?: "created_at" | "total_amount" | "status" | "fraud_score";
  sort_order?: "asc" | "desc";
}): Promise<OrdersPageResponse> {
  const qs = new URLSearchParams();
  const limit = params.limit ?? 20;
  const offset = params.offset ?? 0;
  qs.set("limit", String(limit));
  qs.set("offset", String(offset));
  if (params.status && params.status !== "ALL") qs.set("status", params.status);
  if (params.sort_by) qs.set("sort_by", params.sort_by);
  if (params.sort_order) qs.set("sort_order", params.sort_order);

  const res = await fetch(`${API_BASE}/orders?${qs.toString()}`, { headers: getAuthHeaders() });
  if (!res.ok) throw await parseError(res, "Failed to load orders");
  const items: OrderSummary[] = await res.json();
  const totalHeader = res.headers.get("X-Total-Count");
  const total = totalHeader ? Number(totalHeader) : items.length;
  return { items, total, limit, offset };
}

export async function fetchOrderDetails(orderId: string): Promise<FullOrderDetails> {
  const res = await fetch(`${API_BASE}/orders/${orderId}`, { headers: getAuthHeaders() });
  if (!res.ok) throw await parseError(res, `Failed to load order details for ${orderId}`);
  return res.json();
}

export async function fetchHeldOrders(): Promise<HeldOrder[]> {
  const res = await fetch(`${API_BASE}/orders/queue/held`, { headers: getAuthHeaders() });
  if (!res.ok) throw await parseError(res, "Failed to load fraud review queue");
  return res.json();
}

export async function overrideHeldOrder(orderId: string, notes?: string): Promise<unknown> {
  const res = await fetch(`${API_BASE}/fraud-review/${orderId}/approve`, {
    method: "POST",
    headers: getAuthHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ reason: notes || "Auditor manual verification passed" }),
  });
  if (!res.ok) throw await parseError(res, "Failed to approve held order");
  return res.json();
}

export async function rejectHeldOrder(orderId: string, reason?: string): Promise<unknown> {
  const res = await fetch(`${API_BASE}/fraud-review/${orderId}/reject`, {
    method: "POST",
    headers: getAuthHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ reason: reason || "Rejected by fraud compliance auditor" }),
  });
  if (!res.ok) throw await parseError(res, "Failed to reject held order");
  return res.json();
}

export async function fetchDashboardAnalytics(): Promise<DashboardAnalytics> {
  const res = await fetch(`${API_BASE}/dashboard/analytics`);
  if (!res.ok) throw await parseError(res, "Failed to load dashboard analytics");
  return res.json();
}

export async function fetchAgentsInfo(): Promise<unknown> {
  const res = await fetch(`${API_BASE}/agents/info`);
  if (!res.ok) throw await parseError(res, "Failed to load agent metadata");
  return res.json();
}

export async function fetchAgentsTelemetry(): Promise<AgentsTelemetryResponse> {
  const res = await fetch(`${API_BASE}/agents/telemetry`);
  if (!res.ok) throw await parseError(res, "Failed to load agent telemetry");
  return res.json();
}

export async function reseedDatabase(): Promise<unknown> {
  const res = await fetch(`${API_BASE}/seed`, { method: "POST" });
  if (!res.ok) throw await parseError(res, "Failed to reset baseline data");
  return res.json();
}

export async function fetchHealthStatus(): Promise<SystemHealthResponse> {
  const res = await fetch(`${ROOT_BASE}/health`);
  if (!res.ok) throw await parseError(res, "Health probe failed");
  return res.json();
}

export async function fetchReadyStatus(): Promise<SystemReadyResponse> {
  const res = await fetch(`${ROOT_BASE}/ready`);
  const body = await res.json().catch(() => null);
  if (!body) throw new Error("Readiness probe unavailable");
  return body;
}

export async function fetchExecutionRunLogs(limit: number = 25): Promise<RunLogSummary[]> {
  const res = await fetch(`${API_BASE}/orders/runs/logs?limit=${limit}`, {
    headers: getAuthHeaders(),
  });
  if (!res.ok) throw await parseError(res, "Failed to load audit run logs");
  return res.json();
}

export async function cleanupExpiredReservations(): Promise<{ released_reservations: number }> {
  const res = await fetch(`${API_BASE}/orders/cleanup-expired-reservations`, {
    method: "POST",
    headers: getAuthHeaders(),
  });
  if (!res.ok) throw await parseError(res, "Failed to release expired reservations");
  return res.json();
}
