import { detectSystem, type System } from "~/lib/system";
import { findInstallers, formatSize, type Installer, latestRelease, renderNotes } from "./release";

const processors: Record<string, Record<Installer["arch"], string>> = {
  windows: { x64: "64-bit", arm64: "ARM", universal: "All processors" },
  macos: { x64: "Intel", arm64: "Apple silicon", universal: "Apple silicon and Intel" },
  linux: { x64: "x86-64", arm64: "ARM", universal: "All processors" },
};

const all = (selector: string, root: ParentNode = document) =>
  root.querySelectorAll<HTMLElement>(selector);

function fillPanel(panel: HTMLElement, installers: Installer[], system: System) {
  const os = panel.dataset.os as Installer["os"];
  const files = installers.filter((file) => file.os === os);
  const button = panel.querySelector<HTMLAnchorElement>("[data-main] a");
  if (!files.length || !button) return;
  const name = processors[os] as Record<Installer["arch"], string>;

  // Browsers on a Mac do not tell the processor, so both get a button of the same size.
  const first = files.filter(({ kind }) => kind === files[0]?.kind);
  const known = first.find(({ arch }) => arch === system.arch) ?? (first.length === 1 && first[0]);
  const main = known ? [known] : os === "macos" ? first : [first.at(-1) as Installer];
  main.forEach((file, at) => {
    const link = at ? (button.cloneNode(true) as HTMLAnchorElement) : button;
    if (at) button.after(link);
    link.href = file.browser_download_url;
    const label = link.querySelector("[data-main-label]");
    if (label) label.textContent = `Download for ${name[file.arch]}`;
  });

  const list = panel.querySelector("[data-files]");
  for (const file of files) {
    const item = document.createElement("li");
    const link = document.createElement("a");
    link.href = file.browser_download_url;
    link.textContent = file.kind;
    const arch = document.createElement("span");
    arch.textContent = name[file.arch];
    const size = document.createElement("span");
    size.textContent = formatSize(file.size);
    item.append(link, arch, size);
    const hash = file.digest?.replace("sha256:", "");
    if (hash) {
      const copy = document.createElement("button");
      copy.type = "button";
      copy.title = "Copy the SHA-256 of this file";
      copy.textContent = hash;
      copy.addEventListener("click", async () => {
        await navigator.clipboard.writeText(hash);
        copy.textContent = "Copied";
        setTimeout(() => {
          copy.textContent = hash;
        }, 1400);
      });
      item.append(copy);
    }
    list?.append(item);
  }
}

export async function startDownload() {
  const page = document.querySelector<HTMLElement>("[data-download]");
  if (!page) return;
  const system = await detectSystem();
  try {
    const release = await latestRelease();
    const installers = findInstallers(release?.assets ?? []);
    if (!release || !installers.length) {
      page.dataset.state = "none";
      return;
    }
    for (const panel of all("[data-os]", page)) fillPanel(panel, installers, system);
    for (const element of all("[data-version]")) {
      element.textContent = release.tag_name.replace(/^.*?v?(?=\d)/, "");
    }
    const date = page.querySelector("time");
    if (date) {
      date.dateTime = release.published_at;
      date.textContent = new Date(release.published_at).toLocaleDateString("en", {
        dateStyle: "long",
      });
    }
    const notes = document.querySelector<HTMLElement>("[data-notes]");
    if (notes && release.body) {
      notes.querySelector("[data-text]")?.append(renderNotes(release.body));
      notes.hidden = false;
    }
    page.dataset.state = "ready";
  } catch {
    page.dataset.state = "failed";
  }
}
