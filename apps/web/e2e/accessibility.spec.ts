import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { mockRelease, release } from "./pages";

const paths = [
  "/",
  "/download/",
  "/marketplace/",
  "/marketplace/dev.xrpc.apple-music/",
  "/docs/",
  "/docs/templates/",
  "/docs/plugin-api/",
  "/privacy/",
  "/404.html",
];

test.describe("accessibility", () => {
  test.use({ reducedMotion: "reduce" });

  for (const colorScheme of ["light", "dark"] as const) {
    for (const path of paths) {
      test(`${path} in ${colorScheme}`, async ({ page }) => {
        await page.emulateMedia({ colorScheme });
        await mockRelease(page, { status: 200, body: release });
        await page.goto(path, { waitUntil: "networkidle" });
        const { violations } = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"])
          .analyze();
        expect(
          violations.flatMap(({ id, nodes }) =>
            nodes.map(({ target, any }) => `${id}: ${target.join(" ")} ${any[0]?.message ?? ""}`),
          ),
        ).toEqual([]);
      });
    }
  }
});
