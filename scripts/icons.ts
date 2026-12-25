/** Draws every icon of the app and the website from the brand files: `pnpm icons`. */
import { execFileSync } from "node:child_process";
import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const sharp = createRequire(join(root, "apps/web/package.json"))("sharp");
const app = join(root, "apps/desktop/src-tauri/icons");
const web = join(root, "apps/web/public");

const ink = "#0c0b0a";
const bone = "#f3efe8";
const pulse = "#ff4f2b";
const grey = "#8d867b";

const mark = await readFile(join(root, "assets/brand/mark.svg"), "utf8");
const letter = mark.match(/ d="([^"]+)"/)?.[1];
const dot = mark
  .match(/cx="([\d.]+)" cy="([\d.]+)" r="([\d.]+)"/)
  ?.slice(1)
  .map(Number);
if (!letter || dot?.length !== 3) throw new Error("mark.svg is not one path and one circle");
const [x, y, radius] = dot as [number, number, number];

/** The mark in two colours. While xrpc is paused, the dot is a ring. */
function draw(color: string, accent: string, paused = false): string {
  const line = radius * 0.45;
  const circle = paused
    ? `r="${radius - line / 2}" fill="none" stroke="${accent}" stroke-width="${line}"`
    : `r="${radius}" fill="${accent}"`;
  return `<path d="${letter}" fill="${color}"/><circle cx="${x}" cy="${y}" ${circle}/>`;
}

const svg = (size: number, content: string) => {
  const from = 32 - size / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${from} ${from} ${size} ${size}">${content}</svg>`;
};

/** The mark on ink. `size` is the edge of the tile, next to a mark that is 58 wide. */
const tile = (size: number, corner: number, content: string) => {
  const from = 32 - size / 2;
  const rect = `<rect x="${from}" y="${from}" width="${size}" height="${size}" rx="${size * corner}" fill="${ink}"/>`;
  return svg(size, rect + content);
};

const png = (source: string, size: number, file: string) => {
  const width = Number(source.match(/viewBox="\S+ \S+ (\S+)/)?.[1]);
  return sharp(Buffer.from(source), { density: 72 * Math.ceil(size / width) })
    .resize(size, size)
    .png()
    .toFile(file);
};

// App and installer. The Tauri CLI knows how to pack an .ico and an .icns.
const packed = await mkdtemp(join(tmpdir(), "xrpc-icons-"));
try {
  const source = join(packed, "source.png");
  await png(await readFile(join(root, "assets/brand/icon.svg"), "utf8"), 1024, source);
  execFileSync("pnpm", ["--filter", "@xrpc/desktop", "tauri", "icon", source, "--output", packed], {
    stdio: ["ignore", "ignore", "inherit"],
    shell: process.platform === "win32",
  });
  for (const name of [
    "32x32.png",
    "64x64.png",
    "128x128.png",
    "128x128@2x.png",
    "icon.png",
    "icon.ico",
    "icon.icns",
  ]) {
    await copyFile(join(packed, name), join(app, name));
  }
} finally {
  await rm(packed, { recursive: true, force: true });
}

// Tray. There is little room, so the tile has no margin around it. macOS colours
// template images itself and only looks at their alpha channel.
await png(tile(72, 0.22, draw(bone, pulse)), 64, join(app, "tray.png"));
await png(tile(72, 0.22, draw(grey, grey, true)), 64, join(app, "tray-paused.png"));
await png(svg(64, draw("#000", "#000")), 44, join(app, "tray-template.png"));
await png(svg(64, draw("#000", "#000", true)), 44, join(app, "tray-template-paused.png"));

// Website. Phones round the corners of an icon on the home screen themselves.
const favicon = tile(72, 0.22, draw(bone, pulse));
await writeFile(join(web, "favicon.svg"), `${favicon}\n`);
await png(favicon, 48, join(web, "favicon.png"));
const home = tile(84, 0, draw(bone, pulse));
await png(home, 180, join(web, "apple-touch-icon.png"));
await png(home, 192, join(web, "icon-192.png"));
await png(home, 512, join(web, "icon-512.png"));
