/**
 * Packs every official plugin and writes the marketplace into the public
 * folder of the website, next to the JSON Schemas.
 */
import { execFileSync } from "node:child_process";
import { cp, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { type Marketplace, type MarketplaceEntry, marketplaceSchema } from "@xrpc/schema";
import { buildProject, loadProject, PluginError, packFiles } from "../packages/sdk/src/cli/project";

const root = join(import.meta.dirname, "..");
const plugins = join(root, "plugins");
const site = join(root, "apps/web/public");
const out = join(site, "marketplace");

function lastChange(folder: string): string {
  const git = ["log", "-1", "--format=%cI", "--", folder];
  const date = execFileSync("git", git, { cwd: root, encoding: "utf8" }).trim();
  return new Date(date || Date.now()).toISOString();
}

async function add(name: string): Promise<MarketplaceEntry> {
  const project = await loadProject(join(plugins, name));
  const { manifest } = project;
  if (manifest.id !== `dev.xrpc.${name}` && manifest.id.startsWith("dev.xrpc.")) {
    throw new PluginError([`The folder of ${manifest.id} must have the same name`]);
  }
  const files = await buildProject(project);
  const packed = packFiles(manifest, files);
  const icon = `icons/${manifest.id}${extname(manifest.icon)}`;
  const readme = `readmes/${manifest.id}.md`;
  await writeFile(join(out, "packages", packed.file), packed.bytes);
  await writeFile(join(out, icon), files[manifest.icon] ?? "");
  if (files["README.md"]) await writeFile(join(out, readme), files["README.md"]);
  return {
    manifest,
    download: `packages/${packed.file}`,
    sha256: packed.sha256,
    size: packed.bytes.length,
    icon,
    ...(files["README.md"] ? { readme } : {}),
    updatedAt: lastChange(join(plugins, name)),
  };
}

await rm(out, { recursive: true, force: true });
for (const folder of ["packages", "icons", "readmes"]) {
  await mkdir(join(out, folder), { recursive: true });
}
const folders = (await readdir(plugins, { withFileTypes: true }))
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();

const entries: MarketplaceEntry[] = [];
let failed = false;
for (const name of folders) {
  try {
    const entry = await add(name);
    entries.push(entry);
    console.log(`${entry.manifest.id} ${entry.manifest.version}  ${entry.size} bytes`);
  } catch (error) {
    if (!(error instanceof PluginError)) throw error;
    failed = true;
    for (const problem of error.problems) console.error(`✗ ${name}: ${problem}`);
  }
}
if (failed) process.exit(1);

const index: Marketplace = marketplaceSchema.parse({
  $schema: "https://xrpc.niessen.dev/schema/marketplace.v1.json",
  schemaVersion: 1,
  id: "dev.xrpc.official",
  name: "xrpc official",
  description: "Reviewed plugins from the xrpc repository.",
  homepage: "https://xrpc.niessen.dev/marketplace/",
  plugins: entries,
});
await writeFile(join(out, "index.json"), `${JSON.stringify(index)}\n`);
await rm(join(site, "schema"), { recursive: true, force: true });
await cp(join(root, "packages/schema/dist"), join(site, "schema"), { recursive: true });
