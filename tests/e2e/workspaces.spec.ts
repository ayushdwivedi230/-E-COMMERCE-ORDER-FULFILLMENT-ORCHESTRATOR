import { expect, test, type Page } from "@playwright/test";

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
  await product.getByLabel("Starting stock").fill("5");
  await product.getByRole("button", { name: "Add product" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Product added" })).toBeVisible();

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
    await expect(operator.getByText("Workspace-only relay", { exact: true }).first()).toBeVisible();
    await operator.getByRole("combobox", { name: "Workspace", exact: true }).selectOption("");
    await operator.getByRole("button", { name: "Shop", exact: true }).click();
    await expect(operator.getByText("Workspace-only relay", { exact: true })).toHaveCount(0);
  } finally {
    await fresh.close();
  }
});
