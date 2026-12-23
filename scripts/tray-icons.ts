/** Draws the tray icons from the brand icon: `pnpm tsx scripts/tray-icons.ts`. */
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const sharp = createRequire(join(root, "apps/web/package.json"))("sharp");
const output = (name: string) => join(root, "apps/desktop/src-tauri/icons", `${name}.png`);

const icon = await readFile(join(root, "assets/brand/icon.svg"), "utf8");
// The margin of the app icon would make it too small for a tray.
const tile = icon.replace('viewBox="0 0 1024 1024"', 'viewBox="64 64 896 896"');
const paused = tile
  .replaceAll("#ff4f2b", "#8d867b")
  .replaceAll("#f3efe8", "#8d867b")
  .replace('stop-opacity=".55"', 'stop-opacity="0"');
// macOS colours template images itself and only looks at their alpha channel.
const template = (
  dot: string,
) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="4 4 56 56" fill="none">
  <path d="M10 10c14 12 14 32 0 44M54 10c-14 12-14 32 0 44" stroke="#000" stroke-width="7" stroke-linecap="round" />
  ${dot}
</svg>`;

const files: [string, string, number][] = [
  ["tray", tile, 64],
  ["tray-paused", paused, 64],
  ["tray-template", template('<circle cx="32" cy="32" r="6" fill="#000" />'), 44],
  ["tray-template-paused", template(""), 44],
];
for (const [name, svg, size] of files) {
  await sharp(Buffer.from(svg), { density: 300 }).resize(size, size).png().toFile(output(name));
}
