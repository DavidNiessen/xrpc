import type { Os } from "~/lib/system";

export interface Asset {
  name: string;
  size: number;
  browser_download_url: string;
  /** `sha256:…`, computed by GitHub. */
  digest?: string | null;
}

export interface Release {
  tag_name: string;
  published_at: string;
  html_url: string;
  body: string | null;
  assets: Asset[];
}

export interface Installer extends Asset {
  os: Os;
  arch: "arm64" | "x64" | "universal";
  kind: string;
}

const LATEST = "https://api.github.com/repos/DavidNiessen/xrpc/releases/latest";

/** `null` means that nothing has been released yet. */
export async function latestRelease(): Promise<Release | null> {
  const response = await fetch(LATEST, {
    headers: { accept: "application/vnd.github+json" },
    signal: AbortSignal.timeout(10_000),
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`GitHub answered with ${response.status}`);
  return response.json();
}

/** Best choice first. The rest of a name does not matter, so new names for the files break nothing. */
const kinds: [ending: RegExp, os: Os, kind: string][] = [
  [/\.exe$/i, "windows", "Setup, .exe"],
  [/\.msi$/i, "windows", "Package, .msi"],
  [/\.dmg$/i, "macos", "Disk image, .dmg"],
  [/\.appimage$/i, "linux", "AppImage, runs anywhere"],
  [/\.deb$/i, "linux", "Debian and Ubuntu, .deb"],
  [/\.rpm$/i, "linux", "Fedora and openSUSE, .rpm"],
];

/** Leaves out what is not xrpc: 1.0.0 was published with tools of the build among its files. */
export function findInstallers(assets: Asset[]): Installer[] {
  return kinds.flatMap(([ending, os, kind]) =>
    assets
      .filter(({ name }) => /^xrpc[_-]/i.test(name) && ending.test(name))
      .map((asset) => ({ ...asset, os, kind, arch: architecture(asset.name) }))
      .sort((a, b) => a.arch.localeCompare(b.arch)),
  );
}

function architecture(name: string): Installer["arch"] {
  if (/universal/i.test(name)) return "universal";
  return /arm64|aarch64/i.test(name) ? "arm64" : "x64";
}

export const formatSize = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/** Writes the few forms of Markdown that release notes use, without going through HTML. */
export function renderNotes(source: string): DocumentFragment {
  const out = document.createDocumentFragment();
  let list: HTMLUListElement | null = null;
  for (const line of source.split(/\r?\n/)) {
    const item = /^\s*[*-] (.*)/.exec(line)?.[1];
    if (item) {
      list ??= out.appendChild(document.createElement("ul"));
      inline(list.appendChild(document.createElement("li")), item);
      continue;
    }
    list = null;
    const [, marks, title] = /^(#+) (.*)/.exec(line) ?? [];
    if (title)
      inline(out.appendChild(document.createElement(marks === "###" ? "h4" : "h3")), title);
    else if (line.trim()) inline(out.appendChild(document.createElement("p")), line);
  }
  return out;
}

function inline(target: HTMLElement, text: string) {
  const pattern = /\[([^\]]+)\]\((https:\/\/[^)\s]+)\)|\*\*([^*]+)\*\*|`([^`]+)`/g;
  let end = 0;
  for (const match of text.matchAll(pattern)) {
    const [all, label, href, strong, code] = match;
    target.append(text.slice(end, match.index));
    if (href) {
      target.append(Object.assign(document.createElement("a"), { href, textContent: label }));
    } else {
      const element = document.createElement(strong ? "strong" : "code");
      element.textContent = strong ?? code ?? "";
      target.append(element);
    }
    end = match.index + all.length;
  }
  target.append(text.slice(end));
}
