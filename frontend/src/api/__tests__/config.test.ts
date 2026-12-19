import { describe, expect, it } from "vitest";
import { orderStreamUrl, resolveApiConfiguration } from "../config";

describe("deployment API configuration", () => {
  it("normalizes the legacy API suffix and derives a secure stream", () => {
    const result = resolveApiConfiguration(" https://fulfillment.example.com/api/// ", true);
    expect(result).toEqual({ origin: "https://fulfillment.example.com", problem: null });
    expect(orderStreamUrl(result.origin ?? "", "https://shop.example.com")).toBe("wss://fulfillment.example.com/ws/orders");
  });

  it.each([undefined, "http://api.example.com", "https://localhost:8000", "https://api.example.com/other", "https://someone@api.example.com", "https://api.example.com?x=1"])(
    "rejects unavailable or unsafe production config %s",
    (value) => expect(resolveApiConfiguration(value, true).problem).toBeTruthy(),
  );

  it("uses the same-origin reverse proxy when selected", () => {
    expect(resolveApiConfiguration("/", true).origin).toBe("");
    expect(resolveApiConfiguration(undefined, false).origin).toBe("");
    expect(orderStreamUrl("", "http://localhost:5173")).toBe("ws://localhost:5173/ws/orders");
  });
});
