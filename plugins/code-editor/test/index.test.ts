import { createTestHost, type TestHostOptions } from "@xrpc/sdk/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../plugin.json";
import { editors, findEditor } from "../src/editors";
import plugin, { isHidden } from "../src/index";
import { extensionOf, findLanguage, languageCount } from "../src/languages";
import {
  parseCode,
  parseJetbrains,
  parseNeovim,
  parseSublime,
  parseVisualStudio,
  parseXcode,
  parseZed,
  type TitleParser,
} from "../src/titles";

const start = 1_700_000_000_000;
const minutes = (count: number) => vi.setSystemTime(start + count * 60_000);

beforeEach(() => {
  vi.useFakeTimers();
  minutes(0);
});
afterEach(() => plugin.deactivate?.({} as never));

const code = { process: "code", title: "● checkout.ts - coffee-shop - Visual Studio Code" };
const browser = { process: "firefox", title: "Docs" };

const host = (options: TestHostOptions = {}) =>
  createTestHost(plugin, manifest, { window: code, processes: ["Code.exe"], ...options });

it("shows file, project, language and editor", async () => {
  expect(await host().render()).toEqual({
    type: "playing",
    name: "Visual Studio Code",
    details: "Editing checkout.ts",
    state: "Working on coffee-shop",
    largeImage:
      "https://cdn.jsdelivr.net/npm/programming-languages-logos@0.0.3/src/typescript/typescript_512x512.png",
    largeText: "TypeScript",
    start,
    buttons: [],
  });
});

it("stays quiet until an editor is in front", async () => {
  expect(await host({ window: browser }).render()).toBeNull();
  expect(await host({ window: null }).render()).toBeNull();
});

it("stays for a while after switching away, then starts a new session", async () => {
  const app = host({ settings: { keepMinutes: 10 } });
  await app.render();
  app.state.window = browser;
  minutes(9);
  expect((await app.update())?.variables).toMatchObject({ file: "checkout.ts", away: true });
  minutes(10);
  expect(await app.render()).toBeNull();
  app.state.window = code;
  minutes(11);
  expect((await app.render())?.start).toBe(start + 11 * 60_000);
});

it("keeps the session when the user comes back in time", async () => {
  const app = host();
  await app.render();
  app.state.window = browser;
  minutes(4);
  await app.render();
  app.state.window = code;
  minutes(8);
  expect((await app.render())?.start).toBe(start);
});

it("ends at once when the editor is closed or nothing should stay", async () => {
  const app = host();
  await app.render();
  app.state.window = browser;
  app.state.processes = ["firefox"];
  expect(await app.render()).toBeNull();

  const strict = host({ settings: { keepMinutes: 0 } });
  await strict.render();
  strict.state.window = browser;
  expect(await strict.render()).toBeNull();
});

it("starts a new session after the computer was asleep", async () => {
  const app = host({ settings: { keepMinutes: 1 } });
  await app.render();
  minutes(480);
  expect((await app.render())?.start).toBe(start + 480 * 60_000);
});

it("hides file and project names", async () => {
  const presence = await host({ settings: { hideFiles: true, hideProjects: true } }).render();
  expect(presence?.details).toBe("Writing TypeScript");
  expect(presence?.state).toBeUndefined();
});

it("never shows secret projects", async () => {
  const settings = { hiddenProjects: ["Coffee-*"] };
  expect(await host({ settings }).render()).toBeNull();
  const app = host({ settings: { ...settings, hiddenAction: "language" } });
  expect(JSON.stringify(await app.render())).not.toMatch(/coffee|checkout/);
  expect((await app.render())?.details).toBe("Writing TypeScript");
});

it("finds secret projects in every part of a path", () => {
  const opened = parseNeovim("/home/ada/work/acme/web/src/main.rs");
  expect(opened).toMatchObject({ project: "web" });
  expect(opened && isHidden(opened, ["ACME"])).toBe(true);
  expect(opened && isHidden(opened, ["acm", "", " "])).toBe(false);
});

it("ignores editors the user picked", async () => {
  expect(await host({ settings: { hiddenEditors: ["code"] } }).render()).toBeNull();
});

it("counts since the file was opened if asked to", async () => {
  const app = host({ settings: { timer: "file" } });
  await app.render();
  minutes(3);
  app.state.window = { ...code, title: "cart.ts - coffee-shop - Visual Studio Code" };
  expect((await app.render())?.start).toBe(start + 3 * 60_000);
});

it("keeps the file while a dialog is in front", async () => {
  const app = host({
    window: { process: "idea64", title: "shop – Cart.java" },
    processes: ["idea64"],
  });
  await app.render();
  app.state.window = { process: "idea64", title: "Settings" };
  expect((await app.render())?.details).toBe("Editing Cart.java");
});

it("works without a readable title", async () => {
  const presence = await host({ window: { process: "code", title: "" } }).render();
  expect(presence).toMatchObject({ name: "Visual Studio Code", details: "No file open" });
});

const cases: [string, TitleParser, [title: string, file: string, project: string][]][] = [
  [
    "VS Code",
    parseCode,
    [
      ["index.ts - shop - Visual Studio Code", "index.ts", "shop"],
      ["index.ts — shop", "index.ts", "shop"],
      ["index.ts - shop - Work - Visual Studio Code", "index.ts", "shop"],
      ["shop - Visual Studio Code", "", "shop"],
      ["Welcome - Visual Studio Code", "", ""],
      ["Settings - shop - Cursor", "", "shop"],
      ["main.py - api [SSH: secret-host] - Cursor", "main.py", "api"],
      ["main.py - api [WSL: Ubuntu] - Windsurf", "main.py", "api"],
      ["a.ts - shop (Workspace) - VSCodium", "a.ts", "shop"],
      ["a.ts - shop - Visual Studio Code - Insiders", "a.ts", "shop"],
      ["a.ts - shop - Visual Studio Code [Administrator]", "a.ts", "shop"],
      ["a.ts (Working Tree) (a.ts) - shop - Visual Studio Code", "a.ts", "shop"],
      ["old.ts ↔ new.ts - shop - Visual Studio Code", "new.ts", "shop"],
      ["Preview README.md - shop - Visual Studio Code", "README.md", "shop"],
      ["my notes - draft.md - shop - Visual Studio Code", "my notes - draft.md", "shop"],
      ["Untitled-1 - Visual Studio Code", "Untitled-1", ""],
      ["LICENSE - shop - Visual Studio Code", "LICENSE", "shop"],
      ["Visual Studio Code", "", ""],
      ["[Extension Development Host] a.ts - shop - Visual Studio Code", "a.ts", "shop"],
    ],
  ],
  [
    "JetBrains",
    parseJetbrains,
    [
      ["shop – Cart.java", "Cart.java", "shop"],
      ["shop – Cart.java [shop.main]", "Cart.java", "shop"],
      ["shop [~/code/shop] – .../cart/Cart.kt [shop] – IntelliJ IDEA", "Cart.kt", "shop"],
      ["shop - src/main.py - PyCharm", "main.py", "shop"],
      ["coffee - shop – main.go", "main.go", "coffee - shop"],
      ["shop", "", "shop"],
      ["Welcome to IntelliJ IDEA", "", ""],
    ],
  ],
  [
    "Visual Studio",
    parseVisualStudio,
    [
      ["Shop - Microsoft Visual Studio", "", "Shop"],
      ["Shop (Running) - Microsoft Visual Studio (Administrator)", "", "Shop"],
      ["Program.cs - Shop - Microsoft Visual Studio", "Program.cs", "Shop"],
      ["Shop - Program.cs* - Microsoft Visual Studio", "Program.cs", "Shop"],
      ["Shop.sln - Microsoft Visual Studio", "", "Shop"],
      ["Microsoft Visual Studio", "", ""],
    ],
  ],
  [
    "Sublime Text",
    parseSublime,
    [
      ["C:\\code\\shop\\src\\cart.py - Sublime Text", "cart.py", "shop"],
      ["~/code/shop/cart.py • (coffee) - Sublime Text (UNREGISTERED)", "cart.py", "coffee"],
      ["cart.py — shop", "cart.py", "shop"],
      ["C:\\Users\\Ada\\notes.txt - Sublime Text", "notes.txt", ""],
      ["untitled - Sublime Text", "untitled", ""],
      ["Sublime Text", "", ""],
    ],
  ],
  [
    "Zed",
    parseZed,
    [
      ["shop — cart.rs", "cart.rs", "shop"],
      ["shop, docs — cart.rs ↗", "cart.rs", "shop"],
      ["cart.rs — shop", "cart.rs", "shop"],
      ["shop", "", "shop"],
      ["empty project", "", ""],
      ["empty project — notes.md", "notes.md", ""],
    ],
  ],
  [
    "Neovim",
    parseNeovim,
    [
      ["/home/ada/code/shop/src/main.rs", "main.rs", "shop"],
      ["init.lua (~/dotfiles/nvim) - Nvim", "init.lua", "nvim"],
      ["init.lua + (~/dotfiles/nvim) - NVIM", "init.lua", "nvim"],
      ["C:\\Users\\Ada\\todo.txt", "todo.txt", ""],
      ["[No Name]", "", ""],
      ["Neovide", "", ""],
    ],
  ],
  [
    "Xcode",
    parseXcode,
    [
      ["Shop — Cart.swift", "Cart.swift", "Shop"],
      ["Cart.swift — Edited", "Cart.swift", ""],
      ["Shop — Cart.swift — Edited", "Cart.swift", "Shop"],
      ["Shop.xcodeproj", "", "Shop"],
      ["Welcome to Xcode", "", ""],
    ],
  ],
];

describe.each(cases)("titles of %s", (_, parse, titles) => {
  it.each(titles)("%s", (title, file, project) => {
    expect(parse(title)).toMatchObject({ file, project });
  });
});

it("leaves the last state alone for dialogs", () => {
  expect(parseJetbrains("Find in Files")).toBeNull();
  expect(parseVisualStudio("Options")).toBeNull();
});

it("tells editors apart by process, and by title where they share one", () => {
  expect(findEditor("rider64", "", "windows")?.name).toBe("Rider");
  expect(findEditor("notepad", "a.ts", "windows")).toBeNull();
  expect(findEditor("electron", "a.ts - shop - VSCodium", "linux")?.name).toBe("VSCodium");
  expect(findEditor("electron", "Some chat app", "linux")).toBeNull();
  expect(findEditor("electron", "a.ts — shop", "macos")?.name).toBe("Visual Studio Code");
});

it("lists every process and editor in the manifest", () => {
  const processes = new Set([...editors.flatMap((editor) => editor.processes), "electron"]);
  expect(new Set(manifest.permissions.processes)).toEqual(processes);
  const options = manifest.settings.find((setting) => setting.key === "hiddenEditors")?.options;
  expect(options?.map((option) => option.value)).toEqual(editors.map((editor) => editor.id));
});

it("finds languages", () => {
  expect(languageCount).toBeGreaterThan(80);
  const names = [
    ["Main.rs", "Rust"],
    ["build.gradle.kts", "Gradle"],
    ["page.blade.php", "PHP"],
    ["Dockerfile", "Docker"],
    ["CMakeLists.txt", "CMake"],
    [".env.local", "Environment"],
    [".gitignore", "Git"],
    ["index.d.ts", "TypeScript"],
    ["App.tsx", "React"],
  ] as const;
  for (const [file, language] of names) expect(findLanguage(file)?.name).toBe(language);
  expect(findLanguage("unknown")).toBeNull();
  expect(findLanguage("photo.xyz")).toBeNull();
  expect(extensionOf("a.test.TS")).toBe("ts");
  expect(extensionOf(".gitignore")).toBe("");
});
