#!/usr/bin/env node
import { watch } from "node:fs";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { pluginIdPattern } from "@xrpc/schema";
import { buildProject, loadProject, PluginError, packFiles, writeFiles } from "./project";
import { starterFiles } from "./template";

const help = `Usage: xrpc-plugin <command> [folder]

  init [folder]    Create a new plugin          --id com.example.name  --name "Name"
  validate         Check plugin.json and the presence template
  build            Bundle into dist/, which the app can load as a development folder
  dev              Build again whenever a file changes
  pack             Build a .xrpcplugin file     --out folder
`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    help: { type: "boolean", short: "h" },
    id: { type: "string" },
    name: { type: "string" },
    out: { type: "string" },
  },
});
const [command, folder = "."] = positionals;
const here = (path: string) => relative(process.cwd(), path) || ".";

async function init() {
  const target = resolve(folder);
  const slug = basename(target)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  const id = values.id ?? `com.example.${slug || "plugin"}`;
  if (!pluginIdPattern.test(id)) throw new PluginError([`"${id}" is not a reverse domain name`]);
  await mkdir(target, { recursive: true });
  if ((await readdir(target)).length) throw new PluginError([`${here(target)} is not empty`]);
  const name =
    values.name ?? slug.replace(/(^|-)(\w)/g, (_, dash, c) => (dash ? " " : "") + c.toUpperCase());
  for (const [file, content] of Object.entries(starterFiles(id, name || "Plugin"))) {
    const path = join(target, file);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content);
  }
  console.log(`Created ${id} in ${here(target)}\n\nNext:\n  npm install\n  npm run dev`);
}

async function build() {
  const project = await loadProject(folder);
  for (const warning of project.warnings) console.warn(`! ${warning}`);
  const files = await buildProject(project);
  const target = join(project.folder, "dist");
  await writeFiles(target, files);
  const size = files[project.manifest.main]?.length ?? 0;
  console.log(`Built ${project.manifest.id} (${(size / 1024).toFixed(1)} KB) into ${here(target)}`);
  return { project, files };
}

async function pack() {
  const { project, files } = await build();
  const packed = packFiles(project.manifest, files);
  const target = resolve(values.out ?? project.folder);
  await mkdir(target, { recursive: true });
  await writeFile(join(target, packed.file), packed.bytes);
  console.log(`Packed ${here(join(target, packed.file))}\nsha256 ${packed.sha256}`);
}

async function dev() {
  const attempt = () => build().catch(report);
  await attempt();
  const root = resolve(folder);
  console.log(
    `\nIn xrpc, open Plugins > Add > Development folder and choose\n${join(root, "dist")}\n`,
  );
  let timer: NodeJS.Timeout | undefined;
  watch(root, { recursive: true }, (_, file) => {
    if (!file || /^(dist|node_modules|\.git)([/\\]|$)/.test(file)) return;
    clearTimeout(timer);
    timer = setTimeout(attempt, 100);
  });
}

function report(error: unknown) {
  if (!(error instanceof PluginError)) throw error;
  for (const problem of error.problems) console.error(`✗ ${problem}`);
}

const commands: Record<string, () => Promise<unknown>> = {
  init,
  build,
  dev,
  pack,
  validate: async () => {
    const project = await loadProject(folder);
    for (const warning of project.warnings) console.warn(`! ${warning}`);
    console.log(`${project.manifest.id} ${project.manifest.version} is valid`);
  },
};

const run = command === undefined ? undefined : commands[command];
if (values.help || !run) {
  console.log(help);
  process.exitCode = values.help ? 0 : 1;
} else {
  await run().catch((error: unknown) => {
    report(error);
    process.exitCode = 1;
  });
}
