import { createHash } from "node:crypto";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  manifestSchema,
  type PluginManifest,
  type PresenceTemplate,
  parseTemplate,
  templateVariables,
} from "@xrpc/schema";
import { build as bundle } from "esbuild";
import { zipSync } from "fflate";

export const MAX_PACKED = 5 * 1024 * 1024;
const builtins = new Set(["time", "date", "weekday", "hostname", "os", "username", "app.version"]);

export class PluginError extends Error {
  constructor(readonly problems: string[]) {
    super(problems.join("\n"));
  }
}

export interface PluginProject {
  folder: string;
  manifest: PluginManifest;
  /** Things that work but are probably not intended. */
  warnings: string[];
}

const exists = (path: string) =>
  stat(path).then(
    (entry) => entry.isFile(),
    () => false,
  );

function templateTexts(presence: PresenceTemplate): [path: string, text: string][] {
  const visit = (value: unknown, path: string): [string, string][] => {
    if (typeof value === "string") return [[path, value]];
    if (typeof value !== "object" || value === null) return [];
    return Object.entries(value).flatMap(([key, inner]) => visit(inner, `${path}.${key}`));
  };
  return visit(presence, "presence");
}

/** Reads and checks a plugin folder. Throws `PluginError` with every problem at once. */
export async function loadProject(input: string): Promise<PluginProject> {
  const folder = resolve(input);
  const problems: string[] = [];
  const warnings: string[] = [];
  let json: unknown;
  try {
    json = JSON.parse(await readFile(join(folder, "plugin.json"), "utf8"));
  } catch (error) {
    throw new PluginError([`plugin.json: ${(error as Error).message}`]);
  }
  const parsed = manifestSchema.safeParse(json);
  if (!parsed.success) {
    throw new PluginError(
      parsed.error.issues.map((issue) => `plugin.json: ${issue.path.join(".")}: ${issue.message}`),
    );
  }
  const manifest = parsed.data;
  if (!(await exists(join(folder, manifest.icon)))) problems.push(`${manifest.icon} is missing`);
  if (!(await exists(join(folder, "README.md")))) {
    warnings.push("README.md is missing. The marketplace shows it on the page of the plugin.");
  }
  const variables = new Set(manifest.variables.map((variable) => variable.key));
  for (const [path, text] of templateTexts(manifest.presence)) {
    for (const issue of parseTemplate(text).issues) problems.push(`${path}: ${issue.message}`);
    for (const name of templateVariables(text)) {
      if (!variables.has(name) && !builtins.has(name)) {
        problems.push(`${path}: "${name}" is not listed in variables`);
      }
    }
  }
  if (problems.length) throw new PluginError(problems);
  return { folder, manifest, warnings };
}

async function entryPoint(folder: string): Promise<string> {
  for (const name of ["src/index.ts", "src/index.js"]) {
    const path = join(folder, name);
    if (await exists(path)) return path;
  }
  throw new PluginError(["src/index.ts is missing"]);
}

/** Bundles the plugin and returns every file of the package. */
export async function buildProject(project: PluginProject): Promise<Record<string, Uint8Array>> {
  const { folder, manifest } = project;
  const result = await bundle({
    entryPoints: [await entryPoint(folder)],
    bundle: true,
    write: false,
    format: "esm",
    // The app runs plugins in QuickJS, which has the language but no Node.js or browser APIs.
    platform: "neutral",
    target: "es2023",
    mainFields: ["module", "main"],
    charset: "utf8",
    legalComments: "inline",
    logLevel: "silent",
    loader: { ".json": "json" },
  }).catch((error: { errors?: { text: string; location?: { file: string; line: number } }[] }) => {
    throw new PluginError(
      error.errors?.map(({ text, location }) =>
        location ? `${location.file}:${location.line}: ${text}` : text,
      ) ?? [String(error)],
    );
  });
  const code = result.outputFiles[0]?.contents ?? new Uint8Array();
  const files: Record<string, Uint8Array> = {
    "plugin.json": await readFile(join(folder, "plugin.json")),
    [manifest.main]: code,
    [manifest.icon]: await readFile(join(folder, manifest.icon)),
  };
  if (await exists(join(folder, "README.md"))) {
    files["README.md"] = await readFile(join(folder, "README.md"));
  }
  return files;
}

export async function writeFiles(folder: string, files: Record<string, Uint8Array>) {
  await rm(folder, { recursive: true, force: true });
  await mkdir(folder, { recursive: true });
  for (const [name, content] of Object.entries(files)) await writeFile(join(folder, name), content);
}

export interface PackedPlugin {
  file: string;
  bytes: Uint8Array;
  sha256: string;
}

/** The same input always gives the same bytes, so checksums can be compared. */
export function packFiles(
  manifest: PluginManifest,
  files: Record<string, Uint8Array>,
): PackedPlugin {
  const sorted = Object.fromEntries(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : 1)));
  // Zip stores local time without a zone, so the date is built from local parts.
  const bytes = zipSync(sorted, { level: 9, mtime: new Date(2000, 0, 1) });
  if (bytes.length > MAX_PACKED) {
    throw new PluginError(["The package is larger than the limit of 5 MB"]);
  }
  return {
    file: `${manifest.id}-${manifest.version}.xrpcplugin`,
    bytes,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
}
