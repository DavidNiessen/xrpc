import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";

const sitemap = readFileSync(
  fileURLToPath(new URL("../dist/sitemap-0.xml", import.meta.url)),
  "utf8",
);

/** Every page of the built site. */
export const paths = [
  ...[...sitemap.matchAll(/<loc>https:\/\/[^/]+([^<]*)<\/loc>/g)].map(([, path]) => path ?? "/"),
  "/404.html",
];

/** Collects what goes wrong on a page and every address outside of the site that it asks for. */
export function watch(page: Page) {
  const errors: string[] = [];
  const foreign: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`${message.text()} ${message.location().url}`);
  });
  page.on("response", (response) => {
    if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`);
  });
  page.on("request", (request) => {
    const { protocol, hostname } = new URL(request.url());
    if (protocol.startsWith("http") && hostname !== "localhost") foreign.push(request.url());
  });
  return { errors, foreign };
}

/** Answers for GitHub, so that no test depends on the network. */
export async function mockRelease(page: Page, answer: { status: number; body?: unknown }) {
  await page.route("https://api.github.com/**", (route) =>
    route.fulfill({
      status: answer.status,
      headers: { "access-control-allow-origin": "*" },
      json: answer.body ?? {},
    }),
  );
}

export const release = {
  tag_name: "v1.2.0",
  published_at: "2026-11-20T10:00:00Z",
  html_url: "https://github.com/DavidNiessen/xrpc/releases/tag/v1.2.0",
  body: "## 1.2.0\n\n### Features\n\n* **app:** add a <b>pin</b> ([1a2b3c](https://github.com/DavidNiessen/xrpc/commit/1a2b3c))",
  assets: [
    // 1.0.0 was published with tools of the build next to the installers.
    "linuxdeploy-07333c6-x86_64.AppImage",
    "linuxdeploy-plugin-appimage.AppImage",
    "xrpc_1.2.0_x64-setup.exe",
    "xrpc_1.2.0_x64-setup.exe.sig",
    "xrpc_1.2.0_x64_en-US.msi",
    "xrpc_1.2.0_aarch64.dmg",
    "xrpc_1.2.0_x64.dmg",
    "xrpc_1.2.0_amd64.AppImage",
    "xrpc_1.2.0_amd64.deb",
    "xrpc-1.2.0-1.x86_64.rpm",
    "latest.json",
  ].map((name, at) => ({
    name,
    size: 9_000_000 + at,
    browser_download_url: `https://github.com/DavidNiessen/xrpc/releases/download/v1.2.0/${name}`,
    digest: `sha256:${String(at).repeat(64)}`,
  })),
};
