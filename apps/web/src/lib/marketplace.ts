import { readFileSync } from "node:fs";
import { join } from "node:path";
import { marketplaceSchema } from "@xrpc/schema";
import { REPO } from "./site";

const folder = join(process.cwd(), "public/marketplace");

function readIndex() {
  try {
    return marketplaceSchema.parse(JSON.parse(readFileSync(join(folder, "index.json"), "utf8")));
  } catch (error) {
    throw new Error("Run `pnpm build:plugins` in the root of the repository first", {
      cause: error,
    });
  }
}

export const plugins = readIndex()
  .plugins.map((entry) => ({
    ...entry,
    id: entry.manifest.id,
    accent: entry.manifest.accent ?? "#ff4f2b",
    icon: `/marketplace/${entry.icon}`,
    download: `/marketplace/${entry.download}`,
    page: `/marketplace/${entry.manifest.id}/`,
    source: `${REPO}/tree/main/plugins/${entry.manifest.id.split(".").pop()}`,
  }))
  .sort((a, b) => a.manifest.name.localeCompare(b.manifest.name));

export type Plugin = (typeof plugins)[number];

/** An official plugin that the texts of the site rely on. */
export function plugin(slug: string): Plugin {
  const found = plugins.find(({ id }) => id === `dev.xrpc.${slug}`);
  if (!found) throw new Error(`There is no plugin "${slug}"`);
  return found;
}

export function readme(entry: Plugin): string {
  return entry.readme ? readFileSync(join(folder, entry.readme), "utf8") : "";
}
