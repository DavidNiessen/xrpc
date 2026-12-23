import { expect, test } from "@playwright/test";

test.beforeEach(({ page }) => {
  page.on("pageerror", (error) => {
    throw error;
  });
});

test("the introduction leads to the first plugin", async ({ page }) => {
  await page.goto("?demo=first");
  await expect(page.getByRole("heading", { name: "Say it on your profile" })).toBeVisible();
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("button", { name: "Tidal" }).click();
  await expect(page.getByRole("button", { name: "Tidal" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("button", { name: /Pick a plugin/ }).click();
  await expect(page.getByRole("heading", { name: "Marketplace", level: 1 })).toBeVisible();
});

test("a presence can be written, seen, and deleted with a way back", async ({ page }) => {
  await page.goto("?#/presences");
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /^Blank/ })
    .click();
  const line = page.getByLabel("First line");
  await line.fill("It is {weekday|up");
  await page.keyboard.press("Enter");
  await expect(line).toHaveValue("It is {weekday|upper}");
  await expect(page.locator(".xp-card, .now-stage").first()).toContainText(/It is [A-Z]+DAY/);

  const before = await page.locator(".split-item").count();
  await page.getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.locator(".split-item")).toHaveCount(before);
});

test("a plugin is installed only after its permissions were seen", async ({ page }) => {
  await page.goto("?#/marketplace");
  await page.getByRole("searchbox").fill("weather");
  await page
    .getByRole("link", { name: /Weather/ })
    .first()
    .click();
  await page.getByRole("button", { name: "Install" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("api.open-meteo.com");
  await dialog.getByRole("button", { name: "Install" }).click();
  await expect(page).toHaveURL(/#\/plugins\/dev\.xrpc\.weather/);
  await page.getByRole("link", { name: "Now" }).click();
  await expect(page.getByRole("main")).toContainText("Weather");
});

test("the palette goes anywhere without the mouse", async ({ page }) => {
  await page.goto("?#/now");
  await expect(page.getByRole("heading", { name: "On air" })).toBeVisible();
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("combobox", { name: "Search and commands" })).toBeFocused();
  await page.keyboard.type("appear");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Appearance", level: 1 })).toBeVisible();
});

test("the order can be changed with the keyboard", async ({ page }) => {
  await page.goto("?#/now");
  const names = () => page.locator(".queue-entry strong").allTextContents();
  await expect(page.locator(".queue-entry")).not.toHaveCount(0);
  const [first, second] = await names();
  await page.getByRole("button", { name: `${first}, position 1` }).focus();
  await page.keyboard.press("ArrowDown");
  await expect.poll(async () => (await names()).slice(0, 2)).toEqual([second, first]);
});

test("pausing empties the profile", async ({ page }) => {
  await page.goto("?#/now");
  await page.getByRole("main").getByRole("button", { name: "Pause" }).click();
  await expect(page.locator(".xp-card, .now-stage").first()).toContainText(
    "Nothing is shown right now",
  );
  await page.getByRole("main").getByRole("button", { name: "Go on" }).click();
  await expect(page.locator(".xp-card, .now-stage").first()).toContainText("Nights");
});

test("a look changes the whole app at once", async ({ page }) => {
  await page.goto("?#/appearance");
  const accent = () =>
    page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--x-accent"));
  const before = await accent();
  await page.getByRole("button", { name: "Orchid" }).click();
  await expect.poll(accent).not.toBe(before);
});

test("a style sheet of the user has the last word, until it is thrown out", async ({ page }) => {
  await page.goto("?#/appearance");
  const accent = () =>
    page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue("--x-accent").trim(),
    );
  await expect(page.getByRole("heading", { name: "Appearance", level: 1 })).toBeVisible();
  const before = await accent();
  await page.getByLabel(/CSS/).fill(":root { --x-accent: #ffd400; }");
  await expect.poll(accent).toBe("#ffd400");
  await page.keyboard.press("Shift+F8");
  await expect.poll(accent).toBe(before);
});

for (const os of ["windows", "macos", "linux"]) {
  test(`the title bar belongs to ${os}`, async ({ page }) => {
    await page.goto(`?os=${os}#/now`);
    const close = page.getByRole("banner").getByRole("button", { name: "Close" });
    // macOS draws its own three lights.
    await expect(close).toHaveCount(os === "macos" ? 0 : 1);
  });
}

test("the log can be opened and left again", async ({ page }) => {
  await page.goto("?#/plugins/dev.xrpc.apple-music/log");
  await expect(page.locator(".log")).toBeVisible();
  await page.getByRole("tab", { name: "About" }).click();
  await expect(page.getByRole("tabpanel")).toBeVisible();
  await page.getByRole("link", { name: "Settings" }).first().click();
  await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
});
