import { expect, test, type Page } from "@playwright/test";
import { join } from "node:path";

async function signUpCompany(page: Page, email: string) {
  await page.getByRole("button", { name: "New to OrderFlow? Create an account" }).click();
  await page.getByLabel("Full name").fill("Workspace browser tester");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill("WorkspaceTestPassword-2026!");
  await page.getByRole("button", { name: "Create account", exact: true }).click();
}

test("owner creates a workspace and an invited operator joins its private catalog", async ({ page, browser }) => {
  const stamp = Date.now();
  const name = `Workspace ${stamp}`;
  const member = `operator-${stamp}@workspaces.test`;
  await page.goto("/#/sign-in/company");
  await signUpCompany(page, `owner-${stamp}@workspaces.test`);
  await expect(page.getByRole("heading", { name: "Choose a workspace" })).toBeVisible();
  await page.getByLabel("Company name").fill(name);
  await page.getByLabel("Industry").fill("Distribution");
  await page.getByRole("button", { name: "Create workspace", exact: true }).click();
  await expect(page.getByRole("combobox", { name: "Workspace", exact: true })).toHaveValue(/[a-f0-9]{32}/);
  await page.getByRole("link", { name: "Workspace settings", exact: true }).click();

  const product = page.getByRole("heading", { name: "Add a product" }).locator("..");
  await product.getByLabel("Product name").fill("Workspace-only relay");
  await product.getByLabel("SKU").fill("WORKSPACE-RELAY");
  await product.getByLabel("Unit price").fill("12.50");
  await product.getByLabel("Category").fill("Workshop supplies");
  await product.getByLabel("Starting stock").fill("5");
  await product.getByRole("button", { name: "Add product" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Product added" })).toBeVisible();

  await page.getByRole("button", { name: "Edit WORKSPACE-RELAY", exact: true }).click();
  const editor = page.getByRole("heading", { name: "Edit WORKSPACE-RELAY", exact: true }).locator("..");
  await editor.getByLabel("Product name").fill("Workspace-only relay v2");
  await editor.getByLabel("Unit price").fill("13.00");
  await editor.getByRole("button", { name: "Save product" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Product updated" })).toBeVisible();
  await page.getByRole("button", { name: "Edit WORKSPACE-RELAY", exact: true }).click();
  await editor.getByLabel("SKU for copy").fill("WORKSPACE-COPY");
  await editor.getByRole("button", { name: "Duplicate product" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Product duplicated" })).toBeVisible();
  await page.getByRole("button", { name: "Edit WORKSPACE-COPY", exact: true }).click();
  const copy = page.getByRole("heading", { name: "Edit WORKSPACE-COPY", exact: true }).locator("..");
  await expect(copy.getByLabel("Category")).toHaveValue("Workshop supplies");
  await copy.getByLabel("Product status").selectOption("archived");
  if (process.env.ORDERFLOW_PHASE_SCREENSHOT_DIR) {
    await copy.locator("..").screenshot({ path: join(process.env.ORDERFLOW_PHASE_SCREENSHOT_DIR, "merchant-product-editor.png") });
  }
  await copy.getByRole("button", { name: "Save product" }).click();
  await expect(page.getByText("WORKSPACE-COPY · Archived", { exact: true })).toBeVisible();

  await page.getByLabel("Work email").fill(member);
  await page.getByRole("button", { name: "Create invitation link" }).click();
  const link = await page.getByLabel("Private invitation link").inputValue();
  const fresh = await browser.newContext();
  try {
    const operator = await fresh.newPage();
    await operator.goto(link);
    await signUpCompany(operator, member);
    await operator.getByRole("button", { name: "Accept invitation" }).click();
    await expect(operator.getByRole("combobox", { name: "Workspace", exact: true })).toHaveValue(/[a-f0-9]{32}/);
    await operator.getByText("Product Catalog", { exact: true }).first().click();
    await expect(operator.getByText("Workspace-only relay v2", { exact: true }).first()).toBeVisible();
    await expect(operator.getByText("WORKSPACE-COPY", { exact: true })).toHaveCount(0);
    await operator.getByRole("combobox", { name: "Workspace", exact: true }).selectOption("");
    await operator.getByRole("button", { name: "Shop", exact: true }).click();
    await expect(operator.getByText("Workspace-only relay v2", { exact: true })).toHaveCount(0);
  } finally {
    await fresh.close();
  }
});
