import { describe, it, expect } from "vitest";
import { canAccessPage, getDefaultPageForRole } from "../rbac";

describe("Role-Based UI Access Policy", () => {
  it("scopes customer role strictly to storefront, order, tracking, notifications, and profile", () => {
    expect(canAccessPage("customer", "customer-overview")).toBe(true);
    expect(canAccessPage("customer", "catalog")).toBe(true);
    expect(canAccessPage("customer", "create-order")).toBe(true);
    expect(canAccessPage("customer", "orders")).toBe(true);
    expect(canAccessPage("customer", "order-details")).toBe(true);
    expect(canAccessPage("customer", "notifications")).toBe(true);
    expect(canAccessPage("customer", "profile")).toBe(true);

    expect(canAccessPage("customer", "dashboard")).toBe(false);
    expect(canAccessPage("customer", "analytics")).toBe(false);
    expect(canAccessPage("customer", "inventory")).toBe(false);
    expect(canAccessPage("customer", "fulfillment")).toBe(false);
    expect(canAccessPage("customer", "fraud-review")).toBe(false);
    expect(canAccessPage("customer", "customers")).toBe(false);
    expect(canAccessPage("customer", "exceptions")).toBe(false);
    expect(canAccessPage("customer", "worker-queue")).toBe(false);
    expect(canAccessPage("customer", "audit-logs")).toBe(false);
    expect(canAccessPage("customer", "system-health")).toBe(false);
    expect(canAccessPage("customer", "settings")).toBe(false);
  });

  it("grants fraud_auditor review, risk analytics, audit history, and fulfillment visibility without admin infrastructure", () => {
    expect(canAccessPage("fraud_auditor", "dashboard")).toBe(true);
    expect(canAccessPage("fraud_auditor", "fraud-review")).toBe(true);
    expect(canAccessPage("fraud_auditor", "analytics")).toBe(true);
    expect(canAccessPage("fraud_auditor", "audit-logs")).toBe(true);
    expect(canAccessPage("fraud_auditor", "fulfillment")).toBe(true);
    expect(canAccessPage("fraud_auditor", "exceptions")).toBe(true);

    expect(canAccessPage("fraud_auditor", "worker-queue")).toBe(false);
    expect(canAccessPage("fraud_auditor", "system-health")).toBe(false);
    expect(canAccessPage("fraud_auditor", "customers")).toBe(false);
    expect(canAccessPage("fraud_auditor", "settings")).toBe(false);
  });

  it("grants admin access to all admin workspaces and selects role-specific defaults", () => {
    expect(canAccessPage("admin", "system-health")).toBe(true);
    expect(canAccessPage("admin", "worker-queue")).toBe(true);
    expect(canAccessPage("admin", "customers")).toBe(true);
    expect(canAccessPage("admin", "settings")).toBe(true);
    expect(getDefaultPageForRole("admin")).toBe("dashboard");
    expect(getDefaultPageForRole("fraud_auditor")).toBe("fraud-review");
    expect(getDefaultPageForRole("customer")).toBe("customer-overview");
    expect(getDefaultPageForRole(null)).toBe("catalog");
  });
});
