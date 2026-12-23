/**
 * Turns what Tauri has built into the files of a release.
 *
 *   collect <bundle folder> <out>   takes the installers out of the folders of Tauri
 *   describe <out> <tag> <notes>    writes latest.json for the updater and the checksums
 */
import { createHash } from "node:crypto";
import { copyFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";

const repository = "https://github.com/DavidNiessen/xrpc";
const wanted = /\.(exe|msi|dmg|AppImage|deb|rpm|app\.tar\.gz)(\.sig)?$/;

const [command, ...options] = process.argv.slice(2);

function option(index: number): string {
  const value = options[index];
  if (!value) throw new Error("An argument is missing, see the top of this file");
  return value;
}

async function collect(from: string, out: string) {
  const { version } = JSON.parse(await readFile("apps/desktop/package.json", "utf8"));
  const files = await readdir(from, { recursive: true, withFileTypes: true });
  await mkdir(out, { recursive: true });
  let count = 0;
  for (const { name, parentPath } of files.filter((file) => file.isFile())) {
    // The insides of an .app or an AppDir are not files to download.
    if (!wanted.test(name) || /\.(app|AppDir)[\\/]/.test(`${parentPath}/`)) continue;
    // The only one that Tauri names without version and processor.
    const target = name.replace(/^xrpc\.app/, `xrpc_${version}_universal.app`);
    await copyFile(join(parentPath, name), join(out, target));
    console.log(target);
    count += 1;
  }
  if (!count) throw new Error(`There is nothing to install in ${from}`);
}

/** How the updater names a system. The first one of each is also used without its kind. */
const kinds: [ending: RegExp, os: string, kind: string][] = [
  [/-setup\.exe$/, "windows", "nsis"],
  [/\.msi$/, "windows", "msi"],
  [/\.app\.tar\.gz$/, "darwin", "app"],
  [/\.AppImage$/, "linux", "appimage"],
  [/\.deb$/, "linux", "deb"],
  [/\.rpm$/, "linux", "rpm"],
];

function processors(name: string): string[] {
  if (name.includes("universal")) return ["aarch64", "x86_64"];
  return [/arm64|aarch64/.test(name) ? "aarch64" : "x86_64"];
}

async function describe(out: string, tag: string, notes: string) {
  const files = (await readdir(out)).filter((name) => name !== "SHA256SUMS").sort();
  const platforms: Record<string, { signature: string; url: string }> = {};
  for (const [ending, os, kind] of kinds) {
    for (const name of files.filter((name) => ending.test(name))) {
      const signature = await readFile(join(out, `${name}.sig`), "utf8");
      const url = `${repository}/releases/download/${tag}/${encodeURIComponent(name)}`;
      for (const processor of processors(name)) {
        platforms[`${os}-${processor}-${kind}`] = { signature, url };
        platforms[`${os}-${processor}`] ??= { signature, url };
      }
    }
  }
  for (const os of ["windows", "darwin", "linux"]) {
    for (const processor of ["x86_64", "aarch64"]) {
      if (!platforms[`${os}-${processor}`]) throw new Error(`No update for ${os}-${processor}`);
    }
  }
  const latest = {
    version: tag.replace(/^v/, ""),
    notes: (await readFile(notes, "utf8")).trim(),
    pub_date: new Date().toISOString(),
    platforms,
  };
  await writeFile(join(out, "latest.json"), `${JSON.stringify(latest, null, 2)}\n`);

  const lines: string[] = [];
  for (const name of files.filter((name) => !name.endsWith(".sig") && name !== "latest.json")) {
    const hash = createHash("sha256").update(await readFile(join(out, name)));
    lines.push(`${hash.digest("hex")}  ${basename(name)}`);
  }
  await writeFile(join(out, "SHA256SUMS"), `${lines.join("\n")}\n`);
  console.log(Object.keys(platforms).join("\n"));
}

if (command === "collect") await collect(option(0), option(1));
else if (command === "describe") await describe(option(0), option(1), option(2));
else throw new Error(`Unknown command: ${command}`);
