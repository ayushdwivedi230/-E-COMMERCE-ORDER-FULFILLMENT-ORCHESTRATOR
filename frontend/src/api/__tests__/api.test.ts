import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  getAuthHeaders,
  setAuthToken,
  setStoredSession,
  getStoredSession,
  fetchProducts,
  processOrder,
  createAsyncOrder,
  fetchOrdersPaginated,
  overrideHeldOrder,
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
    });
    vi.restoreAllMocks();
  });

  it("manages JWT token and session metadata storage", () => {
    setStoredSession({
      access_token: "jwt-access-1",
      refresh_token: "jwt-refresh-1",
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

    const res = await fetchProducts();
    expect(res).toEqual(mockProducts);
  });

  it("sends Idempotency-Key and Bearer token on processOrder", async () => {
    setAuthToken("jwt-order-tok");
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ order_id: "ORD-1", dispatch_status: "DISPATCHED" }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await processOrder({ customer_id: "CUST-001", items: [] });
    expect(result.dispatch_status).toBe("DISPATCHED");
    const [, init] = fetchMock.mock.calls[0];
    expect(init.headers.Authorization).toBe("Bearer jwt-order-tok");
    expect(typeof init.headers["Idempotency-Key"]).toBe("string");
    expect(init.headers["Idempotency-Key"].length).toBeGreaterThan(5);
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

  it("parses X-Total-Count header in fetchOrdersPaginated", async () => {
    setAuthToken("jwt-list");
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      headers: { get: (name: string) => (name === "X-Total-Count" ? "42" : null) },
      json: async () => [{ order_id: "ORD-10", status: "DISPATCHED" }],
    });
    vi.stubGlobal("fetch", fetchMock);

    const page = await fetchOrdersPaginated({ limit: 15, offset: 0, status: "DISPATCHED" });
    expect(page.total).toBe(42);
    expect(page.items).toHaveLength(1);
    expect(fetchMock.mock.calls[0][0]).toContain("status=DISPATCHED");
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
});
