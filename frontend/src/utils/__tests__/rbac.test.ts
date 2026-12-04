import { describe, it, expect } from "vitest";
import { canAccessPage, getDefaultPageForRole } from "../rbac";

describe("Role-Based UI Access Policy", () => {
  it("restricts customer role from internal ops, fraud, audit, worker, and health routes", () => {
    expect(canAccessPage("customer", "orders")).toBe(true);
    expect(canAccessPage("customer", "create-order")).toBe(true);
    expect(canAccessPage("customer", "order-details")).toBe(true);
    expect(canAccessPage("customer", "inventory")).toBe(true);

    expect(canAccessPage("customer", "dashboard")).toBe(false);
    expect(canAccessPage("customer", "fraud-review")).toBe(false);
    expect(canAccessPage("customer", "exceptions")).toBe(false);
    expect(canAccessPage("customer", "worker-queue")).toBe(false);
    expect(canAccessPage("customer", "audit-logs")).toBe(false);
    expect(canAccessPage("customer", "agents")).toBe(false);
    expect(canAccessPage("customer", "system-health")).toBe(false);
  });

  it("grants fraud_auditor compliance/audit access without admin worker/health controls", () => {
    expect(canAccessPage("fraud_auditor", "fraud-review")).toBe(true);
    expect(canAccessPage("fraud_auditor", "audit-logs")).toBe(true);
    expect(canAccessPage("fraud_auditor", "exceptions")).toBe(true);
    expect(canAccessPage("fraud_auditor", "dashboard")).toBe(true);

    expect(canAccessPage("fraud_auditor", "worker-queue")).toBe(false);
    expect(canAccessPage("fraud_auditor", "system-health")).toBe(false);
    expect(canAccessPage("fraud_auditor", "create-order")).toBe(false);
  });

  it("grants admin access to all routes and selects tailored default pages", () => {
    expect(canAccessPage("admin", "system-health")).toBe(true);
    expect(canAccessPage("admin", "worker-queue")).toBe(true);
    expect(getDefaultPageForRole("admin")).toBe("dashboard");
    expect(getDefaultPageForRole("fraud_auditor")).toBe("fraud-review");
    expect(getDefaultPageForRole("customer")).toBe("orders");
    expect(getDefaultPageForRole(null)).toBe("inventory");
  });
});
