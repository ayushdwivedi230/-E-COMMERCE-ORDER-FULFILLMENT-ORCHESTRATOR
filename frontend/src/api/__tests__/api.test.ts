import { describe, it, expect, beforeEach, vi } from "vitest";
import { getAuthHeaders, setAuthToken, fetchProducts, processOrder } from "../index";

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

  it("attaches Bearer token header when auth token is stored", () => {
    setAuthToken("jwt-test-token");
    expect(getAuthHeaders({ "Content-Type": "application/json" })).toEqual({
      Authorization: "Bearer jwt-test-token",
      "Content-Type": "application/json",
    });

    setAuthToken(null);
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
});
