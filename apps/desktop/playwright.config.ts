import { existsSync } from "node:fs";
import { defineConfig } from "@playwright/test";

/** A browser that is already on the machine. Without one, Playwright uses its own. */
const chromium = process.env.CHROMIUM ?? "/opt/pw-browsers/chromium";

/** Runs against `pnpm build:demo`, where the Rust part is played by `src/lib/demo.ts`. */
export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  workers: 2,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: {
    baseURL: "http://localhost:5184",
    viewport: { width: 1120, height: 780 },
    colorScheme: "dark",
    launchOptions: existsSync(chromium) ? { executablePath: chromium } : {},
  },
  webServer: {
    command: "pnpm preview:demo",
    url: "http://localhost:5184",
    reuseExistingServer: !process.env.CI,
  },
});
