import { expect, type Page, test } from "@playwright/test";
import { mockRelease, release } from "./pages";

const agents = {
  windows: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140 Safari/537.36",
  macos:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15",
  linux: "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0",
};
const panel = (page: Page, os: string) => page.locator(`[data-os="${os}"]`);

for (const [os, userAgent] of Object.entries(agents)) {
  test.describe(os, () => {
    test.use({ userAgent });

    test("gets its own installer first", async ({ page }) => {
      // Hides what Chromium says about the machine of the test.
      await page.addInitScript(() =>
        Object.defineProperty(Navigator.prototype, "userAgentData", { value: undefined }),
      );
      await mockRelease(page, { status: 200, body: release });
      await page.goto("/download/");
      const own = panel(page, os);
      await expect(own).toHaveAttribute("open", "");
      await expect(page.locator("details[data-os][open]")).toHaveCount(1);
      await expect(page.getByText("Version 1.2.0 from November 20, 2026")).toBeVisible();

      const endings = {
        windows: ["x64-setup.exe"],
        macos: ["aarch64.dmg", "x64.dmg"],
        linux: ["amd64.AppImage"],
      }[os] as string[];
      const buttons = own.getByRole("link", { name: /^Download for/ });
      await expect(buttons).toHaveCount(endings.length);
      for (const [at, ending] of endings.entries()) {
        await expect(buttons.nth(at)).toHaveAttribute("href", new RegExp(`${ending}$`));
      }
    });
  });
}

test("a tool of the build is never the download", async ({ page }) => {
  await page.addInitScript(() => {
    const userAgentData = {
      platform: "Linux",
      mobile: false,
      getHighEntropyValues: async () => ({ architecture: "x86" }),
    };
    Object.defineProperties(Navigator.prototype, {
      userAgent: { value: "Mozilla/5.0 (X11; Linux x86_64) Chrome/140 Safari/537.36" },
      userAgentData: { value: userAgentData },
    });
  });
  await mockRelease(page, { status: 200, body: release });
  await page.goto("/download/");
  const button = panel(page, "linux").getByRole("link", { name: /^Download for/ });
  await expect(button).toHaveAttribute("href", /\/xrpc_1\.2\.0_amd64\.AppImage$/);
});

test("lists files with checksums and writes the notes as text", async ({ page }) => {
  await mockRelease(page, { status: 200, body: release });
  await page.goto("/download/");
  await expect(panel(page, "linux").locator("[data-files] li")).toHaveCount(3);
  await expect(panel(page, "windows").locator("[data-files] li")).toHaveCount(2);
  await expect(page.locator("[data-files]").getByText(".sig")).toHaveCount(0);
  await expect(page.getByText("add a <b>pin</b>")).toBeVisible();
});

test("says that there is no release yet", async ({ page }) => {
  await mockRelease(page, { status: 404 });
  await page.goto("/download/");
  await expect(page.getByText("The first version is not out yet.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Releases on GitHub" }).first()).toBeVisible();
});

test("points to GitHub when the API fails", async ({ page }) => {
  await mockRelease(page, { status: 403 });
  await page.goto("/download/");
  await expect(page.getByText("GitHub does not answer.")).toBeVisible();
  await expect(
    page.getByRole("link", { name: "All files are on the releases page" }),
  ).toBeVisible();
});
