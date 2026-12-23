import { expect, test } from "@playwright/test";
import { mockRelease, paths, release, watch } from "./pages";

const widths = [320, 390, 768, 1280, 1920];

test.describe("every page", () => {
  test.use({ reducedMotion: "reduce" });

  for (const path of paths) {
    test(`${path} loads, fits and is complete`, async ({ page }) => {
      const { errors, foreign } = watch(page);
      await mockRelease(page, { status: 200, body: release });
      await page.goto(path, { waitUntil: "networkidle" });

      await expect(page.locator("h1")).toHaveCount(1);
      await expect(page.locator('meta[name="description"]')).toHaveAttribute("content", /\w{3}/);
      const picture = await page.locator('meta[property="og:image"]').getAttribute("content");
      expect((await page.request.get(new URL(picture ?? "").pathname)).status()).toBe(200);
      expect(
        await page.evaluate(
          () =>
            [...document.images].filter((image) => image.complete && !image.naturalWidth).length,
        ),
      ).toBe(0);

      for (const width of widths) {
        await page.setViewportSize({ width, height: 800 });
        const wide = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(wide, `overflow at ${width} px`).toBeLessThanOrEqual(0);
      }
      expect(errors).toEqual([]);
      expect(foreign.filter((url) => !url.startsWith("https://api.github.com/"))).toEqual([]);
    });
  }

  test("internal links and anchors lead somewhere", async ({ page, request }) => {
    test.slow();
    const targets = new Set<string>();
    for (const path of paths) {
      await page.goto(path);
      const links = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLAnchorElement>("a[href]")]
          .filter(({ origin }) => origin === location.origin)
          .map(({ pathname, hash }) => pathname + hash),
      );
      for (const link of links) targets.add(link);
    }
    const pages = new Map<string, string>();
    for (const target of targets) {
      const [path = "", anchor] = target.split("#");
      if (!pages.has(path)) {
        const response = await request.get(path);
        expect(response.status(), path).toBe(200);
        pages.set(path, /\.(?!html)\w+$/.test(path) ? "" : await response.text());
      }
      if (anchor) expect(pages.get(path), target).toContain(`id="${decodeURIComponent(anchor)}"`);
    }
  });
});

test("the opening plays once and any key skips it", async ({ page }) => {
  await page.goto("/", { waitUntil: "commit" });
  await expect(page.locator("html.intro")).toBeAttached();
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-intro]")).toHaveCount(0);
  await page.reload();
  await expect(page.locator("html.intro")).toHaveCount(0);
});

test("the landing page scrolls to the end without errors", async ({ page }) => {
  test.slow();
  const { errors } = watch(page);
  await page.goto("/");
  await page.keyboard.press("Escape");
  const height = await page.evaluate(() => document.body.scrollHeight);
  for (let y = 0; y < height; y += 1600) {
    await page.evaluate((top) => scrollTo({ top, behavior: "instant" }), y);
    await page.waitForTimeout(80);
  }
  await expect(page.locator("footer")).toBeVisible();
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(wide).toBeLessThanOrEqual(0);
  expect(errors).toEqual([]);
});

test("scrolling writes the presence line by line", async ({ page }) => {
  await page.goto("/");
  await page.keyboard.press("Escape");
  const active = page.locator('.assembly dt[data-state="active"]');
  await page.evaluate(() => {
    const scene = document.querySelector(".assembly")?.closest("section");
    scrollTo({ top: scene?.offsetTop ?? 0, behavior: "instant" });
  });
  await expect(active).toHaveText("type");
  await page.evaluate(() => scrollBy({ top: innerHeight * 4.1, behavior: "instant" }));
  await expect(active).toHaveText("buttons");
});

test("the colours of the theme studio paint the whole site", async ({ page }) => {
  await page.goto("/");
  await page.keyboard.press("Escape");
  await page.locator("#theme").scrollIntoViewIfNeeded();
  await expect(page.locator(".studio").locator("xpath=ancestor::astro-island[@ssr]")).toHaveCount(
    0,
  );
  await page.locator(".studio").getByText("Moss").click();
  await page.getByRole("button", { name: "Paint this page as well" }).click();
  const accent = () =>
    page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--pulse"));
  const painted = await accent();
  expect(painted).not.toBe("#ff4f2b");
  await page.goto("/privacy/");
  expect(await accent()).toBe(painted);
});

test("the header leads through the site", async ({ page }) => {
  await mockRelease(page, { status: 404 });
  await page.goto("/privacy/");
  const main = page.getByRole("navigation", { name: "Main" });
  await main.getByRole("link", { name: "Marketplace" }).click();
  await expect(page).toHaveURL(/\/marketplace\/$/);
  await main.getByRole("link", { name: "Docs" }).click();
  await expect(page).toHaveURL(/\/docs\/$/);
  await main.getByRole("link", { name: "Download" }).click();
  await expect(page).toHaveURL(/\/download\/$/);
  await expect(main.getByRole("link", { name: "Download" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await page.getByRole("link", { name: "xrpc, home" }).click();
  await expect(page).toHaveURL(/\/$/);
});

test("the menu of a phone opens, closes and navigates", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto("/privacy/");
  const toggle = page.getByRole("button", { name: "Menu" });
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.click();
  await page.getByRole("navigation", { name: "Menu" }).getByRole("link", { name: "Docs" }).click();
  await expect(page).toHaveURL(/\/docs\/$/);
});

test("the site is readable without JavaScript", async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto("/");
  await expect(page.locator("[data-intro]")).toBeHidden();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  for (const heading of await page.getByRole("heading", { level: 2 }).all()) {
    await expect(heading).toBeVisible();
  }
  await page.goto("/download/");
  await expect(page.getByRole("link", { name: "releases page" }).first()).toBeVisible();
  await context.close();
});

test("reduced motion shows the finished scenes", async ({ browser }) => {
  const context = await browser.newContext({ reducedMotion: "reduce" });
  const page = await context.newPage();
  await page.goto("/");
  await expect(page.locator("html.motion")).toHaveCount(0);
  await expect(page.locator("html.intro")).toHaveCount(0);
  expect(await page.evaluate(() => getComputedStyle(document.body).position)).toBe("static");
  const moving = await page.evaluate(
    () => document.getAnimations().filter(({ playState }) => playState === "running").length,
  );
  expect(moving).toBe(0);
  await context.close();
});
