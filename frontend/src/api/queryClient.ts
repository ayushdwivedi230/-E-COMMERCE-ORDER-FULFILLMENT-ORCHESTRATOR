import { QueryClient } from "@tanstack/react-query";
import { isTransientHttpError } from "./index";

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      gcTime: 5 * 60_000,
      refetchOnWindowFocus: false,
      retry: (failureCount, error) => {
        if (!isTransientHttpError(error)) return false;
        return failureCount < 2;
      },
      retryDelay: (attemptIndex) => Math.min(1000 * 2 ** attemptIndex, 8000),
    },
    mutations: {
      retry: 0,
    },
  },
});

export const queryKeys = {
  capabilities: ["auth", "capabilities"] as const,
  products: (params?: { q?: string; stock_status?: string; category?: string }) =>
    ["products", params ?? {}] as const,
  productReservations: (sku: string) => ["products", sku, "reservations"] as const,
  customers: ["customers"] as const,
  customerMemory: (customerId: string) => ["customers", customerId, "memory"] as const,
  orders: (params: Record<string, unknown>) => ["orders", params] as const,
  orderDetails: (orderId: string) => ["orders", "detail", orderId] as const,
  heldOrders: ["orders", "held"] as const,
  dashboardAnalytics: ["dashboard", "analytics"] as const,
  analyticsOverview: (days: number) => ["analytics", "overview", days] as const,
  agentsTelemetry: ["agents", "telemetry"] as const,
  auditEvents: (params: Record<string, unknown>) => ["audit", "events", params] as const,
  operationsQueue: ["operations", "queue"] as const,
  operationsHealth: ["operations", "health"] as const,
  liveness: ["connection", "api"] as const,
  readiness: ["connection", "readiness"] as const,
  notifications: ["notifications"] as const,
  runLogs: (limit: number) => ["operations", "run-logs", limit] as const,
};
