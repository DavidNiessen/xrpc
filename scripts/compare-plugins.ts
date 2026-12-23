/**
 * Compares the plugins with those of another commit: whoever changes one has to
 * raise its version, and new permissions must not slip through a review.
 *
 *   tsx scripts/compare-plugins.ts origin/main
 */
import { execFileSync } from "node:child_process";
import { appendFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { explainPermissions, type PluginManifest } from "@xrpc/schema";

const root = join(import.meta.dirname, "..");
const git = (...options: string[]) =>
  execFileSync("git", options, {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });

const base = git("merge-base", process.argv[2] ?? "origin/main", "HEAD").trim();
const changed = git("diff", "--name-only", base, "HEAD", "--", "plugins").split("\n");

/** Neither tests nor the setup for tools end up in the package. */
const isShipped = (path: string) =>
  !/^plugins\/[^/]+\/(test\/|package\.json$|tsconfig\.json$)/.test(path);
const folders = new Set(
  changed.filter((path) => path && isShipped(path)).map((path) => path.split("/")[1] as string),
);

const read = <T>(load: () => T): T | null => {
  try {
    return load();
  } catch {
    return null;
  }
};
/** Compares the numbers only, which is all that official plugins use. */
const isNewer = (a: string, b: string) =>
  a.localeCompare(b, "en", { numeric: true, sensitivity: "base" }) > 0;

const explain = ({ permissions = {}, settings = [] }: PluginManifest) =>
  explainPermissions({ permissions, settings }).map(({ title }) => title);

const problems: string[] = [];
const rows: string[] = [];
for (const folder of [...folders].sort()) {
  const path = `plugins/${folder}/plugin.json`;
  const source = await readFile(join(root, path), "utf8").catch(() => null);
  const old = read(() => JSON.parse(git("show", `${base}:${path}`)) as PluginManifest);
  if (!source) {
    rows.push(`| ${folder} | removed | |`);
    continue;
  }
  const now = JSON.parse(source) as PluginManifest;
  const wants = explain(now);
  const had = old ? explain(old) : [];
  const added = wants.filter((title) => !had.includes(title));
  rows.push(
    `| ${now.name} | ${old ? `${old.version} → ${now.version}` : `new, ${now.version}`} | ${added.join("<br>") || "nothing new"} |`,
  );
  if (old && !isNewer(now.version, old.version)) {
    problems.push(
      `${path}: raise the version above ${old.version}, otherwise nobody gets the change`,
    );
  }
}

const table = rows.length
  ? ["| Plugin | Version | Wants in addition |", "| --- | --- | --- |", ...rows].join("\n")
  : "No plugin was changed.";
console.log(table);
if (process.env.GITHUB_STEP_SUMMARY) {
  await appendFile(process.env.GITHUB_STEP_SUMMARY, `## Plugins\n\n${table}\n`);
}
for (const problem of problems) {
  console.error(process.env.GITHUB_ACTIONS ? `::error::${problem}` : `✗ ${problem}`);
}
if (problems.length) process.exit(1);
