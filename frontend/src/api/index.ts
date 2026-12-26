import type { StorefrontCatalog, StorefrontCheckout, StorefrontProfile, StorefrontPurchase } from "../types/storefront";
import type { CompanyWorkspace, WorkspaceInput, WorkspaceInvitation, WorkspaceMember, WorkspaceRole } from "../types/workspaces";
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
import { apiConfiguration } from "./config";

export const ROOT_BASE = apiConfiguration.origin ?? "";

const API_BASE = `${ROOT_BASE}/api`;
const DEFAULT_TIMEOUT_MS = 15_000;

const TOKEN_STORAGE_KEY = "orderflow_access_token";
const REFRESH_STORAGE_KEY = "orderflow_refresh_token";
const SESSION_STORAGE_KEY = "orderflow_session_meta";
const SESSION_HEADERS = { "X-OrderFlow-Session": "1" };
type SessionMetadata = Omit<AuthSession, "access_token">;
let accessToken: string | null = null;
let activeWorkspace: string | null = null;

export function setActiveWorkspace(id: string | null): void {
  activeWorkspace = id;
}
let sessionMetadata: SessionMetadata | null = null;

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
  accessToken = token;
  if (!token) {
    sessionMetadata = null;
    activeWorkspace = null;
  }
  notifySessionEvent(SESSION_UPDATED_EVENT);
}

export function setStoredSession(session: AuthSession | null): void {
  sessionMetadata = session && { role: session.role, email: session.email, customer_id: session.customer_id ?? null };
  setAuthToken(session?.access_token ?? null);
}

export function getStoredSession(): SessionMetadata | null {
  return sessionMetadata;
}

export function getAuthHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return accessToken ? { ...extra, Authorization: `Bearer ${accessToken}` } : extra;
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

async function attemptTokenRefresh(notifyExpiry = true): Promise<boolean> {
  if (apiConfiguration.problem) return false;
  if (refreshPromise) return refreshPromise;
  const expectedIdentity = sessionMetadata?.email;
  const refresh = async () => {
    try {
      const res = await fetch(`${API_BASE}/auth/refresh`, {
        method: "POST",
        headers: SESSION_HEADERS,
        credentials: "include",
        signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
      });
      if (!res.ok) {
        if (res.status === 401 && accessToken) {
          setAuthToken(null);
          if (notifyExpiry) notifySessionEvent(SESSION_EXPIRED_EVENT);
        }
        return false;
      }
      const nextSession: AuthSession = await res.json();
      if (expectedIdentity && expectedIdentity !== nextSession.email) {
        setAuthToken(null);
        if (notifyExpiry) notifySessionEvent(SESSION_EXPIRED_EVENT);
        return false;
      }
      setStoredSession(nextSession);
      return true;
    } catch {
      return false;
    }
  };
  refreshPromise = withSessionLock(refresh).finally(() => { refreshPromise = null; });
  return refreshPromise;
}

function withSessionLock<T>(operation: () => Promise<T>): Promise<T> {
  if (typeof navigator !== "undefined" && navigator.locks) {
    return navigator.locks.request("orderflow-browser-session", operation);
  }
  return operation();
}

export function restoreSession(): Promise<boolean> {
  window.localStorage.removeItem(TOKEN_STORAGE_KEY);
  window.localStorage.removeItem(REFRESH_STORAGE_KEY);
  window.localStorage.removeItem(SESSION_STORAGE_KEY);
  return attemptTokenRefresh(false);
}

interface RequestOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  auth?: boolean;
  sessionCookie?: boolean;
  acceptDegraded?: boolean;
  workspaceScoped?: boolean;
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
    sessionCookie = false,
    acceptDegraded = false,
    workspaceScoped = auth,
    fallbackError = "Request failed",
  } = opts;
  if (apiConfiguration.problem) throw new ApiError(apiConfiguration.problem);

  const requestWorkspace = workspaceScoped ? activeWorkspace : null;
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
      const scope: Record<string, string> = requestWorkspace ? { "X-OrderFlow-Workspace": requestWorkspace } : {};
      const mergedHeaders = auth ? getAuthHeaders({ ...headers, ...scope }) : headers;
      return await fetch(url, {
        method,
        headers: mergedHeaders,
        body,
        signal: controller.signal,
        ...(sessionCookie ? { credentials: "include" as const } : {}),
      });
    } catch {
      if (controller.signal.reason === "timeout") {
        throw new ApiError("Request timed out while waiting for OrderFlow API.", { isTimeout: true });
      }
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      throw new ApiError(
        "Unable to reach OrderFlow API. Verify backend availability or network connection.",
        { isNetworkError: true },
      );
    } finally {
      clearTimeout(timeoutHandle);
      if (signal) signal.removeEventListener("abort", onCallerAbort);
    }
  };

  const requestToken = accessToken;
  const requestEmail = sessionMetadata?.email;
  let res = await execOnce();
  if (res.status === 401 && auth && requestToken && accessToken && sessionMetadata?.email === requestEmail) {
    const replayable = method === "GET" || method === "HEAD" ||
      Object.keys(headers).some((key) => key.toLowerCase() === "idempotency-key");
    const refreshed = requestToken !== accessToken || await attemptTokenRefresh();
    if (refreshed && replayable && sessionMetadata?.email === requestEmail &&
        (!workspaceScoped || requestWorkspace === activeWorkspace)) res = await execOnce();
  }

  if (workspaceScoped && requestWorkspace !== activeWorkspace) throw new DOMException("Workspace switched", "AbortError");

  if (!res.ok && !(acceptDegraded && res.status === 503)) {
    throw await parseError(res, fallbackError);
  }
  return res;
}

export async function loginAccount(email: string, password: string): Promise<AuthSession> {
  return withSessionLock(async () => {
    const res = await apiRequest(`${API_BASE}/auth/login`, {
      method: "POST",
      auth: false,
      sessionCookie: true,
      headers: { "Content-Type": "application/json", ...SESSION_HEADERS },
      body: JSON.stringify({ email, password }),
      fallbackError: "Invalid email or password",
    });
    const data: AuthSession = await res.json();
    setStoredSession(data);
    return data;
  });
}

export async function registerAccount(
  email: string,
  fullName: string,
  password: string,
): Promise<AuthSession> {
  return withSessionLock(async () => {
    const res = await apiRequest(`${API_BASE}/auth/register`, {
      method: "POST",
      auth: false,
      sessionCookie: true,
      headers: { "Content-Type": "application/json", ...SESSION_HEADERS },
      body: JSON.stringify({ email, full_name: fullName, password }),
      fallbackError: "Account registration failed",
    });
    const data: AuthSession = await res.json();
    setStoredSession(data);
    return data;
  });
}

export async function logoutAccount(allDevices = false): Promise<void> {
  const identity = sessionMetadata?.email;
  await withSessionLock(async () => {
    if (allDevices && (!accessToken || identity !== sessionMetadata?.email)) {
      throw new ApiError("Sign in again before revoking other devices.");
    }
    await apiRequest(`${API_BASE}/auth/${allDevices ? "logout-all" : "logout"}`, {
      method: "POST",
      auth: false,
      sessionCookie: true,
      headers: allDevices ? getAuthHeaders(SESSION_HEADERS) : SESSION_HEADERS,
    });
    setAuthToken(null);
  });
}

export async function fetchOrderStreamTicket(): Promise<string> {
  const res = await apiRequest(`${API_BASE}/auth/ws-ticket`, { method: "POST" });
  const data: { ticket: string } = await res.json();
  return data.ticket;
}

export type AccountActionKind = "customer_invite" | "password_reset";

export async function redeemAccountAction(
  action: AccountActionKind,
  token: string,
  password: string,
): Promise<AuthSession | null> {
  return withSessionLock(async () => {
    const endpoint = action === "customer_invite" ? "accept-invitation" : "password-reset";
    const res = await apiRequest(`${API_BASE}/auth/${endpoint}`, {
      method: "POST",
      auth: false,
      sessionCookie: true,
      headers: { "Content-Type": "application/json", ...SESSION_HEADERS },
      body: JSON.stringify({ token, password }),
      fallbackError: "Unable to use this account link.",
    });
    if (action === "password_reset") return null;
    const data: AuthSession = await res.json();
    setStoredSession(data);
    return data;
  });
}

export async function fetchAuthCapabilities(): Promise<AuthCapabilities> {
  const res = await apiRequest(`${API_BASE}/auth/capabilities`, {
    auth: activeWorkspace !== null,
    workspaceScoped: true,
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
    auth: activeWorkspace !== null,
    workspaceScoped: true,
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
  const res = await apiRequest(`${ROOT_BASE}/ready`, { auth: false, signal, acceptDegraded: true });
  const body = await res.json().catch(() => null);
  if (typeof body?.checks?.database !== "string" || typeof body?.checks?.redis !== "string") {
    throw new ApiError("Readiness probe returned an invalid response.", { status: res.status });
  }
  return body;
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


async function workspaceRequest<T>(path: string, method = "GET", data?: unknown): Promise<T> {
  const response = await apiRequest(`${API_BASE}/workspaces${path}`, {
    method,
    workspaceScoped: false,
    headers: { "Content-Type": "application/json", ...SESSION_HEADERS },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  return response.status === 204 ? undefined as T : response.json();
}

export const listCompanyWorkspaces = () => workspaceRequest<CompanyWorkspace[]>("");
export const createCompanyWorkspace = (data: WorkspaceInput) => workspaceRequest<CompanyWorkspace>("", "POST", data);
export const joinCompanyWorkspace = (token: string) => workspaceRequest<CompanyWorkspace>("/join", "POST", { token });
export const updateCompanyWorkspace = (id: string, data: WorkspaceInput) =>
  workspaceRequest<CompanyWorkspace>(`/${id}`, "PATCH", data);
export const listCompanyMembers = (id: string) => workspaceRequest<WorkspaceMember[]>(`/${id}/members`);
export const listCompanyInvitations = (id: string) => workspaceRequest<WorkspaceInvitation[]>(`/${id}/invitations`);
export const inviteCompanyMember = (id: string, email: string, role: WorkspaceRole) =>
  workspaceRequest<{ token: string; expires_at: string }>(`/${id}/invitations`, "POST", { email, role });
export const changeCompanyRole = (id: string, member: string, role: WorkspaceRole) =>
  workspaceRequest<void>(`/${id}/members/${member}`, "PATCH", { role });
export const removeCompanyMember = (id: string, member: string) =>
  workspaceRequest<void>(`/${id}/members/${member}`, "DELETE");
export const revokeCompanyInvitation = (id: string, invitation: string) =>
  workspaceRequest<void>(`/${id}/invitations/${invitation}`, "DELETE");

type ProductDetails = { name: string; price: string; description: string; category: string };

export async function createWorkspaceProduct(data: ProductDetails & { sku: string; stock_quantity: number }) {
  await apiRequest(`${API_BASE}/products`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
  });
}

export async function editWorkspaceProduct(sku: string, data: ProductDetails & { is_active: boolean }) {
  await apiRequest(`${API_BASE}/products/${encodeURIComponent(sku)}`, storefrontWrite("PUT", data, true));
}

export async function duplicateWorkspaceProduct(sku: string, newSku: string) {
  await apiRequest(`${API_BASE}/products/${encodeURIComponent(sku)}/duplicate`, storefrontWrite("POST", { sku: newSku }, true));
}

export async function createWorkspaceCustomer(data: { name: string; email: string; address: string }) {
  await apiRequest(`${API_BASE}/customers`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
  });
}

async function storefrontRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const response = await apiRequest(`${API_BASE}/storefronts${path}`, options);
  return response.json();
}

function storefrontWrite(method: string, value: unknown, workspaceScoped: boolean, extra?: Record<string, string>): RequestOptions {
  return {
    method, workspaceScoped, headers: { ...SESSION_HEADERS, "Content-Type": "application/json", ...extra },
    body: JSON.stringify(value),
  };
}

export const fetchStorefront = (slug: string, signal?: AbortSignal) =>
  storefrontRequest<StorefrontCatalog>(`/${encodeURIComponent(slug)}`, { auth: false, signal });
export const placeStorefrontOrder = (slug: string, value: StorefrontCheckout, key: string) =>
  storefrontRequest<StorefrontPurchase>(`/${encodeURIComponent(slug)}/checkout`,
    storefrontWrite("POST", value, false, { "Idempotency-Key": key }));
export const fetchMyStorefrontOrders = (slug: string, signal?: AbortSignal) =>
  storefrontRequest<StorefrontPurchase[]>(`/${encodeURIComponent(slug)}/orders`, { workspaceScoped: false, signal });
export const fetchStorefrontProfile = (id: string, signal?: AbortSignal) =>
  storefrontRequest<StorefrontProfile | null>(`/manage/workspaces/${encodeURIComponent(id)}`, { workspaceScoped: false, signal });
export const saveStorefrontProfile = (id: string, value: StorefrontProfile) =>
  storefrontRequest<StorefrontProfile>(`/manage/workspaces/${encodeURIComponent(id)}`, storefrontWrite("PUT", value, false));
export const updateStorefrontVisibility = (sku: string, visible: boolean) =>
  storefrontRequest<{ visible: boolean }>(`/manage/products/${encodeURIComponent(sku)}`,
    storefrontWrite("PATCH", { visible }, true));
export const fetchMerchantOrders = (signal?: AbortSignal) =>
  storefrontRequest<StorefrontPurchase[]>("/manage/checkout/orders", { signal });
export const dispatchMerchantOrder = (orderId: string, carrier: string, tracking_reference: string) =>
  storefrontRequest<StorefrontPurchase>(`/manage/checkout/orders/${encodeURIComponent(orderId)}/dispatch`,
    storefrontWrite("POST", { carrier, tracking_reference }, true));
