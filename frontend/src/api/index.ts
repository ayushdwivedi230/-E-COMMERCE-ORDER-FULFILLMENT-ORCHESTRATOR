import type {
  AgentsTelemetryResponse,
  AnalyticsOverviewResponse,
  AppNotification,
  AsyncOrderAccepted,
  AuditEventRecord,
  AuditEventsPageResponse,
  AuthCapabilities,
  AuthSession,
  Customer,
  CustomerHistoryStats,
  DashboardAnalytics,
  FullOrderDetails,
  HeldOrder,
  OperationsHealthSummary,
  OperationsQueueResponse,
  OrderState,
  OrderSummary,
  OrdersPageResponse,
  Product,
  ProductReservationsResponse,
  RunLogSummary,
  SystemHealthResponse,
  SystemReadyResponse,
} from "../types";

export const ROOT_BASE = import.meta.env.VITE_API_URL
  ? import.meta.env.VITE_API_URL.replace(/\/$/, "")
  : "http://localhost:8000";

const API_BASE = `${ROOT_BASE}/api`;
const DEFAULT_TIMEOUT_MS = 15_000;

const TOKEN_STORAGE_KEY = "orderflow_access_token";
const REFRESH_STORAGE_KEY = "orderflow_refresh_token";
const SESSION_STORAGE_KEY = "orderflow_session_meta";

export const SESSION_UPDATED_EVENT = "orderflow:session-updated";
export const SESSION_EXPIRED_EVENT = "orderflow:session-expired";

export class ApiError extends Error {
  status: number;
  isNetworkError: boolean;
  isTimeout: boolean;

  constructor(
    message: string,
    opts: { status?: number; isNetworkError?: boolean; isTimeout?: boolean } = {},
  ) {
    super(message);
    this.name = "ApiError";
    this.status = opts.status ?? 0;
    this.isNetworkError = Boolean(opts.isNetworkError);
    this.isTimeout = Boolean(opts.isTimeout);
  }
}

export function isTransientHttpError(err: unknown): boolean {
  if (err instanceof ApiError) {
    if (err.isNetworkError || err.isTimeout) return true;
    return err.status >= 500;
  }
  return false;
}

function notifySessionEvent(name: string): void {
  if (
    typeof window !== "undefined" &&
    typeof window.dispatchEvent === "function" &&
    typeof CustomEvent === "function"
  ) {
    window.dispatchEvent(new CustomEvent(name));
  }
}

export function setAuthToken(token: string | null): void {
  if (typeof window === "undefined") return;
  if (token) {
    window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } else {
    window.localStorage.removeItem(TOKEN_STORAGE_KEY);
    window.localStorage.removeItem(REFRESH_STORAGE_KEY);
    window.localStorage.removeItem(SESSION_STORAGE_KEY);
    window.localStorage.removeItem("orderflow_active_role");
  }
  notifySessionEvent(SESSION_UPDATED_EVENT);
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
  notifySessionEvent(SESSION_UPDATED_EVENT);
}

export function getStoredSession(): {
  role: string;
  email: string;
  customer_id?: string | null;
} | null {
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
  const token =
    typeof window !== "undefined" ? window.localStorage.getItem(TOKEN_STORAGE_KEY) : null;
  return token ? { Authorization: `Bearer ${token}`, ...extra } : extra;
}

export function createIdempotencyKey(): string {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `ui-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function mapStatusMessage(status: number, rawDetail: string | undefined, fallback: string): string {
  const cleanDetail =
    rawDetail && rawDetail.length < 320 && !rawDetail.includes("Traceback")
      ? rawDetail
      : undefined;

  switch (status) {
    case 400:
      return cleanDetail || "Bad request. Verify the submitted parameters.";
    case 401:
      return cleanDetail || "Authentication required or session expired. Please sign in again.";
    case 403:
      return cleanDetail || "Access denied. Your current role does not permit this operation.";
    case 404:
      return cleanDetail || "Requested record was not found.";
    case 409:
      return cleanDetail || "Conflict: record state changed concurrently or violates idempotency.";
    case 413:
      return "Request payload exceeds server limit (1 MiB).";
    case 422:
      return cleanDetail || "Validation error. Check required fields and numeric constraints.";
    case 429:
      return "Rate limit exceeded. Wait briefly before retrying.";
    default:
      if (status >= 500) {
        return "Service encountered an internal error. Check System Health or retry safely.";
      }
      return cleanDetail || fallback;
  }
}

async function parseError(res: Response, fallback: string): Promise<ApiError> {
  const errorData = await res.json().catch(() => ({}));
  const rawDetail =
    typeof errorData?.detail === "string"
      ? errorData.detail
      : Array.isArray(errorData?.detail) && errorData.detail[0]?.msg
        ? String(errorData.detail[0].msg)
        : undefined;
  return new ApiError(mapStatusMessage(res.status, rawDetail, fallback), { status: res.status });
}

let refreshPromise: Promise<boolean> | null = null;

async function attemptTokenRefresh(): Promise<boolean> {
  if (typeof window === "undefined") return false;
  const refreshToken = window.localStorage.getItem(REFRESH_STORAGE_KEY);
  if (!refreshToken) return false;

  if (refreshPromise) return refreshPromise;

  refreshPromise = (async () => {
    try {
      const res = await fetch(`${API_BASE}/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refresh_token: refreshToken }),
      });
      if (!res.ok) {
        setAuthToken(null);
        notifySessionEvent(SESSION_EXPIRED_EVENT);
        return false;
      }
      const nextSession: AuthSession = await res.json();
      setStoredSession(nextSession);
      return true;
    } catch {
      return false;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

interface RequestOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  auth?: boolean;
  fallbackError?: string;
}

async function apiRequest(url: string, opts: RequestOptions = {}): Promise<Response> {
  const {
    method = "GET",
    headers = {},
    body,
    signal,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    auth = true,
    fallbackError = "Request failed",
  } = opts;

  const execOnce = async (): Promise<Response> => {
    const controller = new AbortController();
    const timeoutHandle = setTimeout(() => controller.abort("timeout"), timeoutMs);
    const onCallerAbort = () => controller.abort(signal?.reason);

    if (signal) {
      if (signal.aborted) {
        clearTimeout(timeoutHandle);
        throw new DOMException("Aborted", "AbortError");
      }
      signal.addEventListener("abort", onCallerAbort, { once: true });
    }

    try {
      const mergedHeaders = auth ? getAuthHeaders(headers) : headers;
      return await fetch(url, {
        method,
        headers: mergedHeaders,
        body,
        signal: controller.signal,
      });
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === "AbortError") {
        if (controller.signal.reason === "timeout") {
          throw new ApiError("Request timed out while waiting for OrderFlow API.", {
            isTimeout: true,
          });
        }
        throw err;
      }
      throw new ApiError(
        "Unable to reach OrderFlow API. Verify backend availability or network connection.",
        { isNetworkError: true },
      );
    } finally {
      clearTimeout(timeoutHandle);
      if (signal) signal.removeEventListener("abort", onCallerAbort);
    }
  };

  let res = await execOnce();
  if (
    res.status === 401 &&
    auth &&
    typeof window !== "undefined" &&
    window.localStorage.getItem(TOKEN_STORAGE_KEY)
  ) {
    const refreshed = await attemptTokenRefresh();
    if (refreshed) {
      res = await execOnce();
    } else {
      setAuthToken(null);
      notifySessionEvent(SESSION_EXPIRED_EVENT);
    }
  }

  if (!res.ok) {
    throw await parseError(res, fallbackError);
  }
  return res;
}

export async function loginAccount(email: string, password: string): Promise<AuthSession> {
  const res = await apiRequest(`${API_BASE}/auth/login`, {
    method: "POST",
    auth: false,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
    fallbackError: "Invalid email or password",
  });
  const data: AuthSession = await res.json();
  setStoredSession(data);
  return data;
}

export async function registerAccount(
  email: string,
  fullName: string,
  password: string,
): Promise<AuthSession> {
  const res = await apiRequest(`${API_BASE}/auth/register`, {
    method: "POST",
    auth: false,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, full_name: fullName, password }),
    fallbackError: "Account registration failed",
  });
  const data: AuthSession = await res.json();
  setStoredSession(data);
  return data;
}

export async function fetchAuthCapabilities(): Promise<AuthCapabilities> {
  const res = await apiRequest(`${API_BASE}/auth/capabilities`, {
    auth: false,
    fallbackError: "Failed to check workspace capabilities",
  });
  return res.json();
}

export async function fetchProducts(params?: {
  q?: string;
  stock_status?: string;
  category?: string;
  signal?: AbortSignal;
}): Promise<Product[]> {
  const qs = new URLSearchParams();
  if (params?.q?.trim()) qs.set("q", params.q.trim());
  if (params?.stock_status && params.stock_status !== "ALL") {
    qs.set("stock_status", params.stock_status);
  }
  if (params?.category && params.category !== "ALL") qs.set("category", params.category);
  const suffix = qs.toString() ? `?${qs.toString()}` : "";

  const res = await apiRequest(`${API_BASE}/products${suffix}`, {
    auth: false,
    signal: params?.signal,
    fallbackError: "Failed to load product catalog",
  });
  return res.json();
}

export async function fetchProductReservations(
  sku: string,
  signal?: AbortSignal,
): Promise<ProductReservationsResponse> {
  const res = await apiRequest(`${API_BASE}/products/${encodeURIComponent(sku)}/reservations`, {
    signal,
    fallbackError: `Failed to load reservations for ${sku}`,
  });
  return res.json();
}

export async function restockProduct(
  sku: string,
  quantity: number,
  reason: string,
): Promise<Product> {
  const res = await apiRequest(`${API_BASE}/products/${encodeURIComponent(sku)}/restock`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ quantity, reason }),
    fallbackError: `Failed to restock SKU ${sku}`,
  });
  return res.json();
}

export async function fetchCustomers(signal?: AbortSignal): Promise<Customer[]> {
  const res = await apiRequest(`${API_BASE}/customers`, {
    signal,
    fallbackError: "Failed to load customer accounts",
  });
  return res.json();
}

export async function fetchCustomerMemory(
  customerId: string,
  signal?: AbortSignal,
): Promise<CustomerHistoryStats> {
  const res = await apiRequest(`${API_BASE}/customers/${encodeURIComponent(customerId)}/memory`, {
    signal,
    fallbackError: "Failed to load customer risk history",
  });
  return res.json();
}

export async function processOrder(
  payload: Record<string, unknown>,
  idempotencyKey?: string,
): Promise<OrderState> {
  const res = await apiRequest(`${API_BASE}/orders/process`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": idempotencyKey || createIdempotencyKey(),
    },
    body: JSON.stringify(payload),
    timeoutMs: 30_000,
    fallbackError: "Failed to process order pipeline",
  });
  return res.json();
}

export async function createAsyncOrder(
  payload: Record<string, unknown>,
  idempotencyKey?: string,
): Promise<AsyncOrderAccepted> {
  const res = await apiRequest(`${API_BASE}/orders`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": idempotencyKey || createIdempotencyKey(),
    },
    body: JSON.stringify(payload),
    fallbackError: "Failed to queue asynchronous order",
  });
  return res.json();
}

export async function fetchOrdersPaginated(params: {
  limit?: number;
  offset?: number;
  status?: string;
  q?: string;
  sort_by?: "created_at" | "total_amount" | "status" | "fraud_score";
  sort_order?: "asc" | "desc";
  signal?: AbortSignal;
}): Promise<OrdersPageResponse> {
  const qs = new URLSearchParams();
  const limit = params.limit ?? 20;
  const offset = params.offset ?? 0;
  qs.set("limit", String(limit));
  qs.set("offset", String(offset));
  if (params.status && params.status !== "ALL") qs.set("status", params.status);
  if (params.q?.trim()) qs.set("q", params.q.trim());
  if (params.sort_by) qs.set("sort_by", params.sort_by);
  if (params.sort_order) qs.set("sort_order", params.sort_order);

  const res = await apiRequest(`${API_BASE}/orders?${qs.toString()}`, {
    signal: params.signal,
    fallbackError: "Failed to load orders",
  });
  const items: OrderSummary[] = await res.json();
  const totalHeader = res.headers.get("X-Total-Count");
  const total = totalHeader ? Number(totalHeader) : items.length;
  return { items, total, limit, offset };
}

export async function fetchOrders(): Promise<OrderSummary[]> {
  const page = await fetchOrdersPaginated({ limit: 50, offset: 0 });
  return page.items;
}

export async function fetchOrderDetails(
  orderId: string,
  signal?: AbortSignal,
): Promise<FullOrderDetails> {
  const res = await apiRequest(`${API_BASE}/orders/${encodeURIComponent(orderId)}`, {
    signal,
    fallbackError: `Failed to load order details for ${orderId}`,
  });
  return res.json();
}

export async function retryOrder(
  orderId: string,
): Promise<{ order_id: string; status: string; message: string }> {
  const res = await apiRequest(`${API_BASE}/orders/${encodeURIComponent(orderId)}/retry`, {
    method: "POST",
    fallbackError: `Failed to queue retry for ${orderId}`,
  });
  return res.json();
}

export async function cancelOrder(
  orderId: string,
  reason: string,
): Promise<{ order_id: string; status: string; message: string }> {
  const res = await apiRequest(`${API_BASE}/orders/${encodeURIComponent(orderId)}/cancel`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ reason }),
    fallbackError: `Failed to cancel order ${orderId}`,
  });
  return res.json();
}

export async function fetchHeldOrders(signal?: AbortSignal): Promise<HeldOrder[]> {
  const res = await apiRequest(`${API_BASE}/orders/queue/held`, {
    signal,
    fallbackError: "Failed to load fraud review queue",
  });
  return res.json();
}

export async function overrideHeldOrder(orderId: string, notes?: string): Promise<unknown> {
  const res = await apiRequest(`${API_BASE}/fraud-review/${encodeURIComponent(orderId)}/approve`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ reason: notes || "Auditor manual verification passed" }),
    fallbackError: "Failed to approve held order",
  });
  return res.json();
}

export async function rejectHeldOrder(orderId: string, reason?: string): Promise<unknown> {
  const res = await apiRequest(`${API_BASE}/fraud-review/${encodeURIComponent(orderId)}/reject`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ reason: reason || "Rejected by fraud compliance auditor" }),
    fallbackError: "Failed to reject held order",
  });
  return res.json();
}

export async function fetchDashboardAnalytics(
  signal?: AbortSignal,
): Promise<DashboardAnalytics> {
  const res = await apiRequest(`${API_BASE}/dashboard/analytics`, {
    signal,
    fallbackError: "Failed to load dashboard analytics",
  });
  return res.json();
}

export async function fetchAnalyticsOverview(
  days: number = 30,
  signal?: AbortSignal,
): Promise<AnalyticsOverviewResponse> {
  const res = await apiRequest(`${API_BASE}/analytics/overview?days=${days}`, {
    signal,
    fallbackError: "Failed to load aggregated analytics",
  });
  return res.json();
}

export async function fetchAgentsInfo(signal?: AbortSignal): Promise<unknown> {
  const res = await apiRequest(`${API_BASE}/agents/info`, {
    auth: false,
    signal,
    fallbackError: "Failed to load agent metadata",
  });
  return res.json();
}

export async function fetchAgentsTelemetry(
  signal?: AbortSignal,
): Promise<AgentsTelemetryResponse> {
  const res = await apiRequest(`${API_BASE}/agents/telemetry`, {
    signal,
    fallbackError: "Failed to load agent telemetry",
  });
  return res.json();
}

export async function fetchAuditEvents(params: {
  limit?: number;
  offset?: number;
  order_id?: string;
  event_type?: string;
  actor?: string;
  correlation_id?: string;
  to_status?: string;
  date_from?: string;
  date_to?: string;
  signal?: AbortSignal;
}): Promise<AuditEventsPageResponse> {
  const qs = new URLSearchParams();
  const limit = params.limit ?? 30;
  const offset = params.offset ?? 0;
  qs.set("limit", String(limit));
  qs.set("offset", String(offset));
  if (params.order_id?.trim()) qs.set("order_id", params.order_id.trim());
  if (params.event_type && params.event_type !== "ALL") qs.set("event_type", params.event_type);
  if (params.actor?.trim()) qs.set("actor", params.actor.trim());
  if (params.correlation_id?.trim()) qs.set("correlation_id", params.correlation_id.trim());
  if (params.to_status && params.to_status !== "ALL") qs.set("to_status", params.to_status);
  if (params.date_from) qs.set("date_from", params.date_from);
  if (params.date_to) qs.set("date_to", params.date_to);

  const res = await apiRequest(`${API_BASE}/audit/events?${qs.toString()}`, {
    signal: params.signal,
    fallbackError: "Failed to load audit events",
  });
  const items: AuditEventRecord[] = await res.json();
  const totalHeader = res.headers.get("X-Total-Count");
  const total = totalHeader ? Number(totalHeader) : items.length;
  return { items, total, limit, offset };
}

export async function fetchOperationsQueue(
  signal?: AbortSignal,
): Promise<OperationsQueueResponse> {
  const res = await apiRequest(`${API_BASE}/operations/queue`, {
    signal,
    fallbackError: "Failed to load worker & outbox queue",
  });
  return res.json();
}

export async function triggerOutboxRelay(): Promise<{
  relayed_count: Record<string, number> | number;
}> {
  const res = await apiRequest(`${API_BASE}/operations/outbox/relay`, {
    method: "POST",
    fallbackError: "Failed to execute outbox relay",
  });
  return res.json();
}

export async function fetchOperationsHealthSummary(
  signal?: AbortSignal,
): Promise<OperationsHealthSummary> {
  const res = await apiRequest(`${API_BASE}/operations/health-summary`, {
    signal,
    fallbackError: "Failed to load live service health summary",
  });
  return res.json();
}

export async function fetchNotifications(
  limit: number = 25,
  signal?: AbortSignal,
): Promise<AppNotification[]> {
  const res = await apiRequest(`${API_BASE}/notifications?limit=${limit}`, {
    signal,
    fallbackError: "Failed to load notifications",
  });
  return res.json();
}

export async function reseedDatabase(): Promise<unknown> {
  const res = await apiRequest(`${API_BASE}/seed`, {
    method: "POST",
    fallbackError: "Failed to reset baseline data",
  });
  return res.json();
}

export async function loadDemoFixtures(): Promise<{ loaded_fixtures: string[]; count: number }> {
  const res = await apiRequest(`${API_BASE}/demo/load-fixtures`, {
    method: "POST",
    fallbackError: "Failed to load demonstration order fixtures",
  });
  return res.json();
}

export async function fetchHealthStatus(signal?: AbortSignal): Promise<SystemHealthResponse> {
  const res = await apiRequest(`${ROOT_BASE}/health`, {
    auth: false,
    signal,
    fallbackError: "Health probe failed",
  });
  return res.json();
}

export async function fetchReadyStatus(signal?: AbortSignal): Promise<SystemReadyResponse> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort("timeout"), DEFAULT_TIMEOUT_MS);
  if (signal) signal.addEventListener("abort", () => controller.abort(), { once: true });
  try {
    const res = await fetch(`${ROOT_BASE}/ready`, { signal: controller.signal });
    const body = await res.json().catch(() => null);
    if (!body) throw new ApiError("Readiness probe unavailable", { status: res.status });
    return body;
  } catch (err: unknown) {
    if (err instanceof ApiError) throw err;
    throw new ApiError("Unable to reach readiness endpoint.", { isNetworkError: true });
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchExecutionRunLogs(
  limit: number = 25,
  signal?: AbortSignal,
): Promise<RunLogSummary[]> {
  const res = await apiRequest(`${API_BASE}/orders/runs/logs?limit=${limit}`, {
    signal,
    fallbackError: "Failed to load audit run logs",
  });
  return res.json();
}

export async function cleanupExpiredReservations(): Promise<{ released_reservations: number }> {
  const res = await apiRequest(`${API_BASE}/orders/cleanup-expired-reservations`, {
    method: "POST",
    fallbackError: "Failed to release expired reservations",
  });
  return res.json();
}
