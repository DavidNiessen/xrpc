import { findLanguage } from "./languages";

/** What a window title says. Empty texts mean that nothing of that kind is open. */
export interface Opened {
  file: string;
  project: string;
  /** Every folder name in the title, so that hidden projects are found in paths too. */
  folders: string[];
}

export type TitleParser = (title: string) => Opened | null;

const nothing: Opened = { file: "", project: "", folders: [] };

const looksLikeFile = (name: string) =>
  findLanguage(name) !== null || /^[^\s]+\.[a-z0-9_-]{1,12}$/i.test(name);

const splitParts = (title: string, separator = /\s+[-–—]\s+/) =>
  title
    .split(separator)
    .map((part) => part.trim())
    .filter(Boolean);

/** Names that say more about the layout of a project than about the project. */
const commonFolders =
  /^(src|source|sources|lib|libs|app|apps|test|tests|spec|docs|include|bin|scripts|packages|main|java|kotlin|public|components|pages|utils)$/i;

/** Splits "~/code/shop/src/main.rs" into file, folders and a likely project. */
function readPath(path: string): Opened {
  const parts = path.split(/[\\/]+/).filter((part) => part && !/^([a-z]:|~|\.\.\.|…)$/i.test(part));
  const file = parts.pop() ?? "";
  // The folder of a user is named after a person, so it never counts as a project.
  const home = /^([a-z]:)?[\\/](users|home)[\\/]/i.test(path) ? 2 : 0;
  const folders = parts.slice(home);
  const project = folders.findLast((folder) => !commonFolders.test(folder)) ?? "";
  return { file, project, folders };
}

const withoutBrackets = (text: string) => text.replace(/\s*\[[^\]]*\]$/, "").trim();

const codeApps =
  "Visual Studio Code(?: - Insiders)?|Code - OSS(?: Dev)?|VSCodium(?: - Insiders)?|Cursor|Windsurf(?: - Next)?";
const codeSuffix = new RegExp(`(?:^|\\s+[-—]\\s+)(${codeApps})(?:\\s*\\[[^\\]]*\\])?$`);
const codeTabs =
  /^(welcome|settings|user settings|keyboard shortcuts|get started|walkthrough\b.*|extensions?\b.*|release notes\b.*|running extensions|profiles|search|chat\b.*|new chat|cursor\b.*|windsurf\b.*|workspace trust|output|terminal\b.*)$/i;

/** Which of the VS Code family wrote this title. macOS leaves the name out. */
export const codeAppIn = (title: string) => codeSuffix.exec(title.trim())?.[1] ?? null;

/** "● index.ts - shop - Visual Studio Code", "index.ts — shop" on macOS. */
export const parseCode: TitleParser = (title) => {
  const parts = splitParts(
    title
      .trim()
      .replace(/^\[Extension Development Host\]\s*/, "")
      .replace(/^[●•]\s*/, "")
      .replace(codeSuffix, ""),
  );
  const [first = ""] = parts;
  if (!first) return nothing;

  const readTab = (tab: string) => {
    const text =
      tab
        .replace(/^Preview:?\s+/, "")
        .split(" ↔ ")
        .at(-1) ?? "";
    const plain = text.replace(/(\s+\([^)]*\))+$/, "");
    return looksLikeFile(plain) ? plain : null;
  };
  let file = "";
  let project = parts[1] ?? "";
  // A file name can contain the separator itself.
  const end = parts.findIndex((_, i) => readTab(parts.slice(0, i + 1).join(" - ")));
  if (end >= 0) {
    file = readTab(parts.slice(0, end + 1).join(" - ")) ?? "";
    project = parts[end + 1] ?? "";
  } else if (/^untitled-\d+$/i.test(first)) {
    file = first;
  } else if (parts.length === 1) {
    project = codeTabs.test(first) ? "" : first;
  } else if (!/\s/.test(first) && !codeTabs.test(first)) {
    file = first;
  }
  project = withoutBrackets(project).replace(/\s+\(Workspace\)$/, "");
  if (/[\\/]/.test(file)) file = readPath(file).file;
  return { file, project, folders: [] };
};

const jetbrainsDialogs =
  /^(settings|preferences|project structure|commit|find in files|replace in files|search everywhere|run\/debug configurations|new project|open file or project|plugins|rename|tip of the day|evaluate|git|log|merge|conflicts|push commits.*|confirm.*|add file to git)$/i;

/** "shop – Cart.java", with "[~/code/shop]" after the project and "[shop.main]" after the file. */
export const parseJetbrains: TitleParser = (title) => {
  const text = title
    .trim()
    .replace(
      /\s+[-–—]\s+(IntelliJ IDEA|PyCharm|WebStorm|PhpStorm|CLion|GoLand|(JetBrains )?Rider|RubyMine|DataGrip|DataSpell|RustRover|Android Studio)\b.*$/,
      "",
    );
  const parts = splitParts(text, text.includes(" – ") ? /\s+–\s+/ : undefined);
  const [first = "", second = ""] = parts;
  if (parts.length < 2) {
    if (!first || jetbrainsDialogs.test(first)) return null;
    if (/^welcome to\b/i.test(first)) return nothing;
  }
  const folder = /\[([^\]]*)\]$/.exec(first)?.[1];
  const path = readPath(withoutBrackets(second));
  return {
    file: path.file,
    project: withoutBrackets(first),
    folders: [...(folder ? readPath(`${folder}/x`).folders : []), ...path.folders],
  };
};

/** "shop - Microsoft Visual Studio", with the file in front in some versions and layouts. */
export const parseVisualStudio: TitleParser = (title) => {
  const text = title.trim();
  const inner = text.replace(/(^|\s+[-–—]\s+)Microsoft Visual Studio\b.*$/, "");
  // Tool windows and dialogs that float on their own do not name the app.
  if (inner === text) return null;
  const parts = splitParts(inner).map((part) => part.replace(/(\s+\([^)]*\))+$|\*+$/g, ""));
  const isProject = (part: string) => /\.(sln|slnx|slnf|\w+proj)$/i.test(part);
  const file = parts.find((part) => looksLikeFile(part) && !isProject(part)) ?? "";
  const project = parts.find((part) => part !== file) ?? "";
  return { file, project: project.replace(/\.(sln|slnx|slnf|\w+proj)$/i, ""), folders: [] };
};

/** "~/code/shop/cart.py • (shop) - Sublime Text", "cart.py — shop" on macOS. */
export const parseSublime: TitleParser = (title) => {
  const text = title
    .trim()
    .replace(/(^|\s+[-—]\s+)Sublime Text\b.*$/, "")
    .replace(/\s*•\s*/, " ")
    .trim();
  if (!text) return nothing;
  const match = /^(.*?)(?:\s+\(([^)]+)\)|\s+—\s+(.+))$/.exec(text);
  const path = readPath(match?.[1] ?? text);
  return { ...path, project: match?.[2] ?? match?.[3] ?? path.project };
};

/** "shop — cart.rs" */
export const parseZed: TitleParser = (title) => {
  const parts = splitParts(
    title.replace(/\s*[↙↗]\s*$/, "").replace(/\s+[-—]\s+Zed( Preview)?$/, ""),
    /\s+—\s+/,
  );
  if (/^(zed\b.*|)$/i.test(parts.join(""))) return nothing;
  // The order can be changed in Zed's settings.
  const [first = "", second = ""] = parts;
  const swapped = parts.length > 1 && looksLikeFile(first) && !looksLikeFile(second);
  const [projects, file] = swapped ? [second, first] : [first, second];
  const names = projects === "empty project" ? [] : projects.split(", ");
  return { file: readPath(file).file, project: names[0] ?? "", folders: names };
};

/** A full path from Neovide, "cart.lua (~/code/shop) - Nvim" from Neovim itself. */
export const parseNeovim: TitleParser = (title) => {
  const text = title.trim().replace(/(^|\s+-\s+)(neovide|n?vim)\d*$/i, "");
  if (!text || /^\[No Name\]|^(term|oil|neo-tree|NvimTree)\b/i.test(text)) return nothing;
  const match = /^(.+?)(?:\s+[+=-]+)?\s+\((.+)\)$/.exec(text);
  return readPath(match ? `${match[2]}/${match[1]}` : text);
};

/** "shop — Cart.swift", with "Edited" at the end while there are changes. */
export const parseXcode: TitleParser = (title) => {
  const parts = splitParts(title, /\s+[–—]\s+/).filter((part) => part !== "Edited");
  if (parts.length < 2 && /^(welcome to xcode|xcode|organizer|devices.*|)$/i.test(parts[0] ?? "")) {
    return nothing;
  }
  const isProject = (part: string) => /\.(xcodeproj|xcworkspace)$/i.test(part);
  const file = parts.find((part) => looksLikeFile(part) && !isProject(part)) ?? "";
  const project = parts.find((part) => part !== file) ?? "";
  return { file, project: project.replace(/\.(xcodeproj|xcworkspace)$/i, ""), folders: [] };
};
