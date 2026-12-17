import { test, expect, type APIRequestContext, type Page } from "@playwright/test";

const API_URL = process.env.E2E_API_URL || "http://localhost:8000";

async function loginApi(
  request: APIRequestContext,
  email: string,
  password: string,
): Promise<{
  access_token: string;
  role: string;
  email: string;
  customer_id?: string | null;
}> {
  const res = await request.post(`${API_URL}/api/auth/login`, {
    headers: { "X-OrderFlow-Session": "1" },
    data: { email, password },
  });
  expect(res.ok()).toBeTruthy();
  return res.json();
}

async function injectSession(page: Page, request: APIRequestContext) {
  const { cookies } = await request.storageState();
  await page.context().addCookies(cookies.filter((cookie) => cookie.name === "orderflow_refresh"));
}

test.describe("OrderFlow End-to-End Fulfillment Flows", () => {
  test("Customer places a multi-item order, sees clean fulfillment timeline, and is blocked from internal routes", async ({
    page,
    request,
  }) => {
    await loginApi(
      request,
      "customer@orderflow.local",
      "CustomerPassword123!",
    );
    await injectSession(page, request);

    await page.goto("/#/create-order");
    await expect(page.locator("form")).toBeVisible();

    // Multi-item preset adds 2 SKUs cleanly
    await page.getByRole("button", { name: /Multi-Item Order/i }).click();

    const submitBtn = page.locator('button[type="submit"]');
    await expect(submitBtn).toBeEnabled();
    await submitBtn.click();

    await expect(page.getByText(/DISPATCHED/i).first()).toBeVisible();
    await expect(page.getByText(/TRK-/).first()).toBeVisible();

    // Navigate to Order Details and verify customer-safe fulfillment timeline (no internal agent dumps)
    const detailsBtn = page.getByRole("button", { name: "Track order", exact: true });
    await expect(detailsBtn).toBeVisible();
    await detailsBtn.click();

    await expect(page.getByRole("heading", { name: "Delivery progress" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Items in this order" })).toBeVisible();
    await expect(page.getByText(/Agent Execution Logs/i)).toHaveCount(0);

    // Direct navigation to restricted admin route shows role access guard
    await page.goto("/#/system-health");
    await expect(page.getByText(/Access Restricted for Role/i)).toBeVisible();
  });

  test("Public entry opens customer sign-in and the cart carries two quantities into checkout", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: /Every order/ })).toBeVisible();
    await page.getByRole("button", { name: "Reserve", exact: true }).click();
    await expect(page.getByText(/Hold available stock/)).toBeVisible();
    await page.getByRole("button", { name: "Track my orders" }).click();
    await page.getByLabel("Email address").fill("customer@orderflow.local");
    await page.getByLabel("Password", { exact: true }).fill("CustomerPassword123!");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Shop and track." })).toBeVisible();
    await page.getByRole("button", { name: "Add to cart", exact: true }).first().click();
    await expect(page.getByRole("heading", { name: "Your cart" })).toBeVisible();
    await page.getByRole("button", { name: /^Increase .* quantity$/ }).click();
    await expect(page.getByLabel("Quantity 2")).toBeVisible();
    await page.getByRole("button", { name: "Continue to checkout" }).click();
    await expect(page.getByRole("heading", { name: "Checkout", exact: true })).toBeVisible();
    await expect(page.getByText(/Shipping Details/i).first()).toBeVisible();
  });

  test("Auditor reviews and approves a held high-risk order with deterministic vs AI separation", async ({
    page,
    request,
  }) => {
    const adminSession = await loginApi(
      request,
      "admin@orderflow.local",
      "AdminPassword123!",
    );

    const idemKey = `e2e-held-${Date.now()}`;
    const createHeldRes = await request.post(`${API_URL}/api/orders/process`, {
      headers: {
        Authorization: `Bearer ${adminSession.access_token}`,
        "Idempotency-Key": idemKey,
      },
      data: {
        customer_id: "CUST-003",
        items: [{ sku: "MON-4K-27", quantity: 1 }],
        shipping_address: {
          street: "PO Box 9999",
          city: "Key West",
          state: "FL",
          postal_code: "33040",
          country: "USA",
        },
        payment_information: {
          payment_method: "CREDIT_CARD",
          payment_status: "AUTHORIZED",
          transaction_token: "tok_e2e_fraud",
          billing_address: {
            street: "PO Box 111",
            city: "Anchorage",
            state: "AK",
            postal_code: "99501",
            country: "USA",
          },
        },
        simulate_recent_failed_attempts: 2,
      },
    });
    expect(createHeldRes.ok()).toBeTruthy();
    const heldOrder = await createHeldRes.json();
    expect(heldOrder.dispatch_status).toBe("HELD");

    const auditorSession = await loginApi(
      request,
      "auditor@orderflow.local",
      "AuditorPassword123!",
    );
    await injectSession(page, request);

    await page.goto("/#/fraud-review");
    await expect(page.getByText(heldOrder.order_id).first()).toBeVisible();
    await page.getByText(heldOrder.order_id).first().click();

    await expect(page.getByText(/Deterministic Risk Evidence/i)).toBeVisible();
    await expect(page.getByText(/ADVISORY ONLY/i)).toBeVisible();

    const approveBtn = page.getByRole("button", {
      name: /Approve & Resume Fulfillment/i,
    });
    await expect(approveBtn).toBeEnabled();
    await approveBtn.click();

    await expect(
      page.getByText(/approved\. Resumed pipeline/i).first(),
    ).toBeVisible();

    const verifyRes = await request.get(
      `${API_URL}/api/orders/${heldOrder.order_id}`,
      {
        headers: { Authorization: `Bearer ${auditorSession.access_token}` },
      },
    );
    expect(verifyRes.ok()).toBeTruthy();
    const finalOrder = await verifyRes.json();
    expect(finalOrder.status).toBe("DISPATCHED");
    expect(finalOrder.tracking_id).toMatch(/^TRK-/);
  });

  test("Admin inspects Inventory Drawer, Audit Explorer, Worker Queue, and System Health", async ({
    page,
    request,
  }) => {
    const adminSession = await loginApi(
      request,
      "admin@orderflow.local",
      "AdminPassword123!",
    );
    await injectSession(page, request);

    // Ensure seeded demo fixtures exist for deterministic UI verification
    const demoRes = await request.post(`${API_URL}/api/demo/load-fixtures`, {
      headers: { Authorization: `Bearer ${adminSession.access_token}` },
    });
    expect(demoRes.ok()).toBeTruthy();

    await page.goto("/#/inventory");
    await expect(page.locator("table").getByText("KB-MECH-RGB").first()).toBeVisible();
    await page.locator("table").getByText("HUB-USBC-8P").first().click();
    await expect(page.getByText(/Reservation Ledger/i)).toBeVisible();

    await page.goto("/#/audit-logs");
    await expect(page.getByText(/Audit Log Explorer/i)).toBeVisible();
    await page.getByRole("textbox", { name: "Order ID", exact: true }).fill("ORD-DEMO-DISP1");
    await expect(page.getByText(/ORD-DEMO-DISP1/i).first()).toBeVisible();
    await page.getByText(/ORD-DEMO-DISP1/i).first().locator("xpath=ancestor::tr").click();
    await expect(page.getByText(/Sanitized Event Payload/i)).toBeVisible();

    await page.goto("/#/worker-queue");
    await expect(page.getByText(/Worker & Outbox Queue/i)).toBeVisible();

    await page.goto("/#/system-health");
    await expect(page.getByText(/FastAPI API/i)).toBeVisible();
    await expect(page.getByText(/PostgreSQL \/ Primary DB/i)).toBeVisible();

    await page.goto("/#/analytics");
    await expect(page.getByRole("heading", { name: /Operations & Risk Analytics/i })).toBeVisible();

    await page.goto("/#/fulfillment");
    await expect(page.getByText(/Fulfillment Center/i).first()).toBeVisible();
  });
});
