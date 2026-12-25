import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { APIRoute, GetStaticPaths } from "astro";
import satori from "satori";
import sharp from "sharp";
import { textOn } from "~/lib/color";
import { type Plugin, plugins } from "~/lib/marketplace";
import { lineLength } from "~/lib/type";

interface Picture {
  lines: string[];
  text: string;
  background: string;
  color: string;
  dot: string;
  icon?: string;
}

/** The x of the mark, as in assets/brand/mark.svg. */
const letter =
  "M4 7H24.5L32 17 39.5 7H60L44 28.333 47.648 33.197A14 14 0 0 0 36.086 45.448L32 40 23.75 51H3L20 28.333Z";

const ink = { background: "#0c0b0a", color: "#f3efe8", dot: "#ff4f2b" };
const pulse = { background: "#ff4f2b", color: "#0c0b0a", dot: "#0c0b0a" };
const bone = { background: "#f3efe8", color: "#0c0b0a", dot: "#ff4f2b" };

const pages: Record<string, Picture> = {
  home: { ...ink, lines: ["Say", "anything"], text: "Write your own Discord rich presence" },
  download: { ...pulse, lines: ["Get xrpc"], text: "Free for Windows, macOS and Linux" },
  marketplace: { ...ink, lines: ["Pick a", "channel"], text: `${plugins.length} official plugins` },
  docs: { ...bone, lines: ["Docs"], text: "Presences, templates, themes and plugins" },
};

const forPlugin = ({ manifest, accent, icon }: Plugin): Picture => ({
  lines: manifest.name.split(" "),
  text: manifest.description,
  background: accent,
  color: textOn(accent),
  dot: textOn(accent),
  icon,
});

export const getStaticPaths = (() => [
  ...Object.entries(pages).map(([name, picture]) => ({ params: { name }, props: { picture } })),
  ...plugins.map((plugin) => ({
    params: { name: `plugin-${plugin.id}` },
    props: { picture: forPlugin(plugin) },
  })),
]) satisfies GetStaticPaths;

const font = (name: string) => readFileSync(join(process.cwd(), "src/fonts", `${name}.ttf`));
const fonts = [
  { name: "Anybody", data: font("anybody-wide") },
  { name: "Geist", data: font("geist") },
];

const box = (style: Record<string, string | number>, children?: unknown) => ({
  type: "div",
  props: { style: { display: "flex", ...style }, children },
});

async function draw({ lines, text, background, color, dot, icon }: Picture): Promise<Buffer> {
  const room = 1072;
  const shown = lines.map((line) => line.toUpperCase());
  const longest = Math.max(...shown.map((line) => lineLength(line, 125)));
  const size = Math.min(room / longest, shown.length > 1 ? 180 : 320);
  const mark = {
    type: "svg",
    props: {
      width: 84,
      height: 84,
      viewBox: "0 0 64 64",
      children: [
        { type: "path", props: { d: letter, fill: color } },
        { type: "circle", props: { cx: 50, cy: 47, r: 10, fill: dot } },
      ],
    },
  };
  const picture = icon && {
    type: "img",
    props: {
      width: 84,
      height: 84,
      src: `data:image/${icon.endsWith("png") ? "png" : "svg+xml"};base64,${readFileSync(
        join(process.cwd(), "public", icon),
      ).toString("base64")}`,
    },
  };
  const svg = await satori(
    box(
      {
        flexDirection: "column",
        justifyContent: "space-between",
        boxSizing: "border-box",
        width: 1200,
        height: 630,
        padding: "56px 64px",
        color,
        backgroundColor: background,
      },
      [
        box({ alignItems: "center", justifyContent: "space-between" }, [mark, picture || box({})]),
        box(
          { flexDirection: "column", fontFamily: "Anybody", fontSize: size },
          shown.map((line) => box({ height: size * 0.79, lineHeight: 0.8 }, line)),
        ),
        box({ fontFamily: "Geist", fontSize: 38, lineHeight: 1.25, letterSpacing: -0.8 }, text),
      ],
    ) as Parameters<typeof satori>[0],
    { width: 1200, height: 630, fonts },
  );
  return sharp(Buffer.from(svg)).png({ palette: true }).toBuffer();
}

export const GET: APIRoute<{ picture: Picture }> = async ({ props: { picture } }) =>
  new Response(new Uint8Array(await draw(picture)), { headers: { "content-type": "image/png" } });
