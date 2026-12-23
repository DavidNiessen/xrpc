import {
  codeAppIn,
  parseCode,
  parseJetbrains,
  parseNeovim,
  parseSublime,
  parseVisualStudio,
  parseXcode,
  parseZed,
  type TitleParser,
} from "./titles";

export interface Editor {
  id: string;
  name: string;
  /** As the systems report them, in lowercase. All of them are in the manifest too. */
  processes: string[];
  parse: TitleParser;
}

const jetbrains = (name: string, id: string): Editor => ({
  id,
  name,
  processes: [`${id}64`, id],
  parse: parseJetbrains,
});

export const editors: Editor[] = [
  {
    id: "code",
    name: "Visual Studio Code",
    processes: ["code", "code-oss", "visual studio code"],
    parse: parseCode,
  },
  {
    id: "code-insiders",
    name: "VS Code Insiders",
    processes: ["code - insiders", "code-insiders"],
    parse: parseCode,
  },
  { id: "vscodium", name: "VSCodium", processes: ["vscodium", "codium"], parse: parseCode },
  { id: "cursor", name: "Cursor", processes: ["cursor"], parse: parseCode },
  { id: "windsurf", name: "Windsurf", processes: ["windsurf"], parse: parseCode },
  { id: "zed", name: "Zed", processes: ["zed", "zed-editor", "zeditor"], parse: parseZed },
  {
    id: "sublime",
    name: "Sublime Text",
    processes: ["sublime_text", "sublime text"],
    parse: parseSublime,
  },
  jetbrains("IntelliJ IDEA", "idea"),
  jetbrains("PyCharm", "pycharm"),
  jetbrains("WebStorm", "webstorm"),
  jetbrains("PhpStorm", "phpstorm"),
  jetbrains("CLion", "clion"),
  jetbrains("GoLand", "goland"),
  jetbrains("Rider", "rider"),
  jetbrains("RubyMine", "rubymine"),
  jetbrains("DataGrip", "datagrip"),
  jetbrains("DataSpell", "dataspell"),
  jetbrains("RustRover", "rustrover"),
  jetbrains("Android Studio", "studio"),
  {
    id: "visual-studio",
    name: "Visual Studio",
    processes: ["devenv"],
    parse: parseVisualStudio,
  },
  { id: "neovide", name: "Neovide", processes: ["neovide"], parse: parseNeovim },
  { id: "xcode", name: "Xcode", processes: ["xcode"], parse: parseXcode },
];

const codeNames: [prefix: string, id: string][] = [
  ["Visual Studio Code - Insiders", "code-insiders"],
  ["VSCodium", "vscodium"],
  ["Cursor", "cursor"],
  ["Windsurf", "windsurf"],
];

export function findEditor(process: string, title: string, platform: string): Editor | null {
  // Some packages of VS Code run under the name of the framework it is built with.
  if (process === "electron") {
    const app = codeAppIn(title);
    if (!app && platform !== "macos") return null;
    const id = codeNames.find(([prefix]) => app?.startsWith(prefix))?.[1] ?? "code";
    const editor = editors.find((entry) => entry.id === id);
    return editor ? { ...editor, processes: [...editor.processes, "electron"] } : null;
  }
  return editors.find((editor) => editor.processes.includes(process)) ?? null;
}
