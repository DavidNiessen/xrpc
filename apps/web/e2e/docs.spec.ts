import { expect, test } from "@playwright/test";

test("the search finds a section", async ({ page }) => {
  await page.goto("/docs/");
  await page.keyboard.press("/");
  const dialog = page.getByRole("dialog", { name: "Search the docs" });
  await dialog.getByRole("textbox").fill("custom css");
  const first = dialog.getByRole("listitem").first().getByRole("link");
  await expect(first).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await expect(first).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/docs\/.+/);
});

test("the search says when there is nothing", async ({ page }) => {
  await page.goto("/docs/");
  await page.getByRole("button", { name: "Search the docs" }).click();
  await page.getByRole("dialog").getByRole("textbox").fill("qqxzzy");
  await expect(page.getByText("Nothing about “qqxzzy”")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
});

test("the template playground uses the real renderer", async ({ page }) => {
  await page.goto("/docs/templates/");
  const result = page.getByRole("status", { name: "Result" });
  await result.scrollIntoViewIfNeeded();
  await expect(result).toHaveText("Midnight City by M83");
  await page.getByRole("textbox", { name: "artist" }).fill("");
  await expect(result).toHaveText("Midnight City");
  await page.getByRole("textbox", { name: "Template" }).fill("{title|upper}!");
  await expect(result).toHaveText("MIDNIGHT CITY!");
});

test("code can be copied", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/docs/plugins/");
  const button = page.getByRole("button", { name: "Copy" }).first();
  await button.click();
  await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).not.toBe("");
});

test("pages link to their neighbours and to their source", async ({ page }) => {
  await page.goto("/docs/templates/");
  await expect(page.locator(".prose > footer nav a")).toHaveCount(2);
  await expect(page.getByRole("link", { name: "Improve this page on GitHub" })).toHaveAttribute(
    "href",
    /apps\/web\/src\/content\/docs\/templates\.mdx$/,
  );
});
