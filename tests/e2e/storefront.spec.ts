import { expect, test } from "@playwright/test";
import { join } from "node:path";

const password = "StorefrontBrowserTest-24!";
const app = process.env.E2E_FRONTEND_URL ?? "http://localhost:5173";
const api = process.env.E2E_API_URL ?? "http://localhost:8000";
const browserHeaders = { Origin: app, "X-OrderFlow-Session": "1" };

test("a shopper checks out from the published tenant and tracks the merchant dispatch", async ({ page, request }) => {
  const stamp = Date.now();
  const slug = `market-${stamp}`;
  const owner = await request.post(`${api}/api/auth/register`, {
    headers: browserHeaders,
    data: { email: `merchant-${stamp}@storefront.test`, full_name: "Storefront test owner", password },
  });
  expect(owner.status(), await owner.text()).toBe(201);
  const headers = { ...browserHeaders, Authorization: `Bearer ${(await owner.json()).access_token}` };
  const workspace = await request.post(`${api}/api/workspaces`, {
    headers, data: { name: "Juniper Supply", industry: "Retail", slug },
  });
  expect(workspace.status(), await workspace.text()).toBe(201);
  const scope = { ...headers, "X-OrderFlow-Workspace": (await workspace.json()).id };
  const profile = await request.put(`${api}/api/storefronts/manage/workspaces/${(await workspace.json()).id}`, {
    headers, data: {
      published: true, description: "Everyday equipment for small businesses.", country: "US",
      business_address: "25 Example Way, Portland", timezone: "UTC", accent: "#2C624F",
      shipping_fee: "4.00", tax_percent: "5.00",
    },
  });
  expect(profile.status(), await profile.text()).toBe(200);
  const product = await request.post(`${api}/api/products`, {
    headers: scope, data: { sku: "RELAY", name: "Workshop relay", price: "20.00", stock_quantity: 3 },
  });
  expect(product.status(), await product.text()).toBe(201);
  const listed = await request.patch(`${api}/api/storefronts/manage/products/RELAY`, { headers: scope, data: { visible: true } });
  expect(listed.status()).toBe(200);

  await page.goto(`/#/store/${slug}`);
  await expect(page.getByRole("heading", { name: "Juniper Supply" })).toBeVisible();
  await page.getByRole("button", { name: "Add to cart", exact: true }).click();
  await expect(page.getByText("$25.00", { exact: true })).toBeVisible();
  if (process.env.ORDERFLOW_PHASE_SCREENSHOT_DIR) {
    await page.screenshot({ path: join(process.env.ORDERFLOW_PHASE_SCREENSHOT_DIR, "merchant-storefront.png"), fullPage: true });
  }

  await page.getByRole("button", { name: "Create an account", exact: true }).click();
  await page.getByLabel("Full name").fill("Storefront test buyer");
  await page.getByLabel("Email address").fill(`buyer-${stamp}@storefront.test`);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Create account", exact: true }).click();
  await page.getByLabel("Street address").fill("75 Example Lane");
  await page.getByLabel("City", { exact: true }).fill("Portland");
  await page.getByLabel("State", { exact: true }).fill("OR");
  await page.getByLabel("ZIP code").fill("97201");
  await page.getByRole("button", { name: "Place cash-on-delivery order" }).click();
  await expect(page.getByRole("heading", { name: "Order received" })).toBeVisible();
  await expect(page.getByText("Stock held", { exact: true })).toBeVisible();
  const orders = await request.get(`${api}/api/storefronts/manage/checkout/orders`, { headers: scope });
  expect(orders.status()).toBe(200);
  const [order] = await orders.json();
  const dispatch = await request.post(`${api}/api/storefronts/manage/checkout/orders/${order.order_id}/dispatch`, {
    headers: scope, data: { carrier: "Example Courier", tracking_reference: `E2E-${stamp}` },
  });
  expect(dispatch.status(), await dispatch.text()).toBe(200);
  await page.getByRole("button", { name: "Check for updates" }).click();
  await expect(page.getByText(`Carrier reference E2E-${stamp}`, { exact: false })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("heading", { name: "Juniper Supply" })).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  if (process.env.ORDERFLOW_PHASE_SCREENSHOT_DIR) {
    await page.screenshot({ path: join(process.env.ORDERFLOW_PHASE_SCREENSHOT_DIR, "merchant-order-tracking-mobile.png"), fullPage: true });
  }
});
