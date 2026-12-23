/** What every page has to get right: readable, in reach, inside of the window. */
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const paths = [
  "?#/now",
  "?demo=empty#/now",
  "?demo=offline#/now",
  "?demo=first#/now",
  "?#/presences/bread",
  "?demo=update#/plugins/dev.xrpc.apple-music",
  "?#/plugins/dev.xrpc.apple-music/looks",
  "?#/plugins/dev.xrpc.apple-music/rules",
  "?#/plugins/dev.xrpc.apple-music/permissions",
  "?#/plugins/dev.xrpc.apple-music/log",
  "?#/plugins/dev.xrpc.apple-music/about",
  "?#/marketplace",
  "?#/marketplace/official/dev.xrpc.weather",
  "?#/appearance",
  "?#/settings",
];

test.use({ reducedMotion: "reduce" });

for (const colorScheme of ["light", "dark"] as const) {
  for (const path of paths) {
    test(`${path} is accessible in ${colorScheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await page.goto(path);
      await expect(page.getByRole("heading").filter({ visible: true }).first(), path).toBeVisible();
      const { violations } = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"])
        // Pictures how Discord looks, colours included.
        .exclude(".xp-card")
        .exclude(".xp-member")
        .exclude(".xp-timer")
        .analyze();
      expect(
        violations.flatMap(({ id, nodes }) =>
          nodes.map(({ target, any }) => `${id}: ${target.join(" ")} ${any[0]?.message ?? ""}`),
        ),
      ).toEqual([]);
    });
  }
}

for (const width of [340, 420, 700, 960, 1600]) {
  test(`nothing sticks out at ${width} pixels`, async ({ page }) => {
    await page.setViewportSize({ width, height: 700 });
    for (const path of paths) {
      await page.goto(path);
      await expect(page.getByRole("heading").filter({ visible: true }).first(), path).toBeVisible();
      const wide = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>("main, main *, .onboarding-step *")]
          .filter((element) => {
            const { right, left, width } = element.getBoundingClientRect();
            // What scrolls sideways on purpose may hold more than fits.
            const scrolls = element.parentElement?.closest(".tabs, .editor-values ul");
            return width > 0 && !scrolls && (right > innerWidth + 1 || left < -1);
          })
          .map((element) => `${element.tagName}.${element.className}`),
      );
      expect(wide, path).toEqual([]);
    }
  });
}
