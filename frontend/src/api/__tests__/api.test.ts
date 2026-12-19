import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  ApiError,
  getAuthHeaders,
  setAuthToken,
  setStoredSession,
  getStoredSession,
  fetchProducts,
  processOrder,
  createAsyncOrder,
  fetchOrdersPaginated,
  overrideHeldOrder,
  fetchDashboardAnalytics,
  fetchAuditEvents,
  fetchOperationsQueue,
  restockProduct,
  retryOrder,
  cancelOrder,
} from "../index";

describe("OrderFlow Frontend API Client", () => {
  beforeEach(() => {
    const store: Record<string, string> = {};
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (k: string) => store[k] ?? null,
        setItem: (k: string, v: string) => {
          store[k] = v;
        },
        removeItem: (k: string) => {
          delete store[k];
        },
      },
      dispatchEvent: vi.fn(),
    });
    vi.restoreAllMocks();
    setAuthToken(null);
  });

  it("keeps the access token and session metadata in memory", () => {
    setStoredSession({
      access_token: "jwt-access-1",
      role: "admin",
      email: "admin@orderflow.local",
      customer_id: null,
    });
    expect(getStoredSession()).toEqual({
      role: "admin",
      email: "admin@orderflow.local",
      customer_id: null,
    });
    expect(getAuthHeaders({ "Content-Type": "application/json" })).toEqual({
      Authorization: "Bearer jwt-access-1",
      "Content-Type": "application/json",
    });
    expect(window.localStorage.getItem("orderflow_access_token")).toBeNull();
    expect(window.localStorage.getItem("orderflow_refresh_token")).toBeNull();

    setAuthToken(null);
    expect(getStoredSession()).toBeNull();
    expect(getAuthHeaders()).toEqual({});
  });

  it("fetches products cleanly on HTTP 200", async () => {
    const mockProducts = [{ id: "PROD-001", sku: "KB-MECH-RGB", price: 99.99 }];
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => mockProducts,
      }),
    );

    const res = await fetchProducts({ q: "KB", stock_status: "IN_STOCK" });
    expect(res).toEqual(mockProducts);
  });

  it("preserves explicit Idempotency-Key across retries on processOrder", async () => {
    setAuthToken("jwt-order-tok");
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ order_id: "ORD-1", dispatch_status: "DISPATCHED" }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await processOrder(
      { customer_id: "CUST-001", items: [] },
      "fixed-idem-key-123",
    );
    expect(result.dispatch_status).toBe("DISPATCHED");
    const [, init] = fetchMock.mock.calls[0];
    expect(init.headers.Authorization).toBe("Bearer jwt-order-tok");
    expect(init.headers["Idempotency-Key"]).toBe("fixed-idem-key-123");
  });

  it("posts async orders to /api/orders with Idempotency-Key", async () => {
    setAuthToken("jwt-async-tok");
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ order_id: "ORD-ASYNC-1", status: "RECEIVED" }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const accepted = await createAsyncOrder({ customer_id: "CUST-001", items: [] });
    expect(accepted.status).toBe("RECEIVED");
    expect(fetchMock.mock.calls[0][0]).toContain("/api/orders");
  });

  it("parses X-Total-Count header and search query in fetchOrdersPaginated", async () => {
    setAuthToken("jwt-list");
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      headers: { get: (name: string) => (name === "X-Total-Count" ? "42" : null) },
      json: async () => [{ order_id: "ORD-10", status: "DISPATCHED" }],
    });
    vi.stubGlobal("fetch", fetchMock);

    const page = await fetchOrdersPaginated({
      limit: 15,
      offset: 0,
      status: "DISPATCHED",
      q: "ORD-10",
    });
    expect(page.total).toBe(42);
    expect(page.items).toHaveLength(1);
    expect(fetchMock.mock.calls[0][0]).toContain("status=DISPATCHED");
    expect(fetchMock.mock.calls[0][0]).toContain("q=ORD-10");
  });

  it("targets /api/fraud-review/{id}/approve when approving held orders", async () => {
    setAuthToken("jwt-auditor");
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ status: "DISPATCHED" }),
    });
    vi.stubGlobal("fetch", fetchMock);

    await overrideHeldOrder("ORD-HELD-1", "Verified via phone");
    expect(fetchMock.mock.calls[0][0]).toContain("/api/fraud-review/ORD-HELD-1/approve");
  });

  it("refreshes credentials without automatically repeating a fraud approval", async () => {
    const session = { access_token: "old-access", role: "fraud_auditor", email: "staff@example.com" };
    setStoredSession(session);
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 401, json: async () => ({ detail: "Expired" }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ...session, access_token: "new-access" }) });
    vi.stubGlobal("fetch", fetchMock);
    await expect(overrideHeldOrder("ORD-HELD-1", "Verified")).rejects.toMatchObject({ status: 401 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toContain("/auth/refresh");
    expect(getAuthHeaders()).toEqual({ Authorization: "Bearer new-access" });
  });

  it("sends Bearer token on protected operational and analytics calls", async () => {
    setAuthToken("jwt-admin");
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      headers: { get: () => "1" },
      json: async () => ({}),
    });
    vi.stubGlobal("fetch", fetchMock);

    await fetchDashboardAnalytics();
    await fetchAuditEvents({ order_id: "ORD-1" });
    await fetchOperationsQueue();
    await restockProduct("KB-MECH-RGB", 5, "Warehouse intake");
    await retryOrder("ORD-RETRY");
    await cancelOrder("ORD-OOS", "Customer cancelled");

    expect(fetchMock).toHaveBeenCalledTimes(6);
    for (const call of fetchMock.mock.calls) {
      expect(call[1].headers.Authorization).toBe("Bearer jwt-admin");
    }
  });

  it("automatically refreshes JWT on 401 and retries original request once", async () => {
    setStoredSession({
      access_token: "expired-access",
      role: "admin",
      email: "admin@orderflow.local",
      customer_id: null,
    });

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 401,
        json: async () => ({ detail: "Token expired" }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          access_token: "fresh-access",
          role: "admin",
          email: "admin@orderflow.local",
          customer_id: null,
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ summary: {}, jobs: [], outbox_events: [] }),
      });

    vi.stubGlobal("fetch", fetchMock);
    await fetchOperationsQueue();

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[1][0]).toContain("/api/auth/refresh");
    expect(fetchMock.mock.calls[1][1]).toMatchObject({
      credentials: "include",
      headers: { "X-OrderFlow-Session": "1" },
    });
    expect(fetchMock.mock.calls[1][1].body).toBeUndefined();
    expect(fetchMock.mock.calls[2][1].headers.Authorization).toBe("Bearer fresh-access");
  });

  it("maps HTTP 403, 409, 413, 429 and network errors into standardized ApiError messages", async () => {
    for (const [status, expectedSubstr] of [
      [403, "Access denied"],
      [409, "Conflict"],
      [413, "exceeds server limit"],
      [429, "Rate limit exceeded"],
    ] as const) {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue({
          ok: false,
          status,
          json: async () => ({}),
        }),
      );
      await expect(fetchOperationsQueue()).rejects.toThrow(expectedSubstr);
    }

    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    await expect(fetchOperationsQueue()).rejects.toBeInstanceOf(ApiError);
  });
});
