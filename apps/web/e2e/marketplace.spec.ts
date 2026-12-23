import { expect, test } from "@playwright/test";

test.describe("marketplace", () => {
  test.use({ reducedMotion: "reduce" });

  test("finds plugins by word and by category and keeps the choice", async ({ page }) => {
    await page.goto("/marketplace/");
    const tiles = page.locator("[data-id]:visible");
    const total = await tiles.count();
    expect(total).toBeGreaterThan(10);

    await page.getByRole("searchbox", { name: "Search plugins" }).fill("apple");
    await expect(page.getByRole("heading", { name: "Apple Music" })).toBeVisible();
    expect(await tiles.count()).toBeLessThan(total);
    await expect(page).toHaveURL(/q=apple/);

    await page.reload();
    await expect(page.getByRole("searchbox")).toHaveValue("apple");
    await expect(page.locator('[data-id="dev.xrpc.steam"]')).toBeHidden();

    await page.getByRole("searchbox").fill("no such thing");
    await expect(page.getByText("Nothing here by that name.")).toBeVisible();

    await page.getByRole("searchbox").fill("");
    await page.locator('input[name="category"]').nth(1).check({ force: true });
    const count = await tiles.count();
    expect(count).toBeGreaterThan(0);
    expect(count).toBeLessThan(total);
    await expect(page.locator("[data-count]")).toHaveText(new RegExp(`^${count} plugin`));
  });

  test("sorts", async ({ page }) => {
    await page.goto("/marketplace/");
    const names = page.locator("[data-id] h2");
    const before = await names.allTextContents();
    await page.getByRole("combobox", { name: "Sort" }).selectOption("hue");
    const after = await names.allTextContents();
    expect(after).not.toEqual(before);
    expect(after.toSorted()).toEqual(before.toSorted());
  });
});

test("filtering works while tiles are still moving", async ({ page }) => {
  await page.goto("/marketplace/");
  const search = page.getByRole("searchbox");
  await search.pressSequentially("chess", { delay: 40 });
  await search.fill("");
  await search.pressSequentially("lichess", { delay: 40 });
  await expect(page.locator("[data-id]:visible")).toHaveCount(1);
  await expect(page.locator('[data-id="dev.xrpc.lichess"]')).toHaveCSS("opacity", "1");
});

test("a plugin page offers the file, the link and an editor", async ({ page, request }) => {
  await page.goto("/marketplace/dev.xrpc.apple-music/");
  await expect(page.getByRole("link", { name: "Open in xrpc" })).toHaveAttribute(
    "href",
    "xrpc://install?plugin=dev.xrpc.apple-music",
  );
  const file = await page.getByRole("link", { name: "Download the file" }).getAttribute("href");
  expect((await request.get(new URL(file ?? "", page.url()).pathname)).status()).toBe(200);

  const field = page.getByRole("textbox", { name: "First line" });
  await field.scrollIntoViewIfNeeded();
  await expect(page.locator("astro-island[ssr]").filter({ has: field })).toHaveCount(0);
  await field.fill("Now: {title|upper}");
  await expect(page.getByText("Now: NIGHTS").first()).toBeVisible();
});
