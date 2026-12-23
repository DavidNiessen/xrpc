import { existsSync } from "node:fs";
import { defineConfig } from "@playwright/test";

/** A browser that is already on the machine. Without one, Playwright uses its own. */
const chromium = process.env.CHROMIUM ?? "/opt/pw-browsers/chromium";

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  workers: 2,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: {
    baseURL: "http://localhost:4322",
    viewport: { width: 1280, height: 800 },
    launchOptions: existsSync(chromium) ? { executablePath: chromium } : {},
  },
  webServer: {
    command: "pnpm preview --port 4322 --ignore-lock",
    url: "http://localhost:4322",
    reuseExistingServer: !process.env.CI,
  },
});
