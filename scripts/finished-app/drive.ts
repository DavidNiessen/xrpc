/**
 * Uses the finished app like someone who tries everything once. What is inside
 * of the parts has tests of its own. This finds what only breaks in between,
 * such as a command that needs something its thread does not have.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { manifestSchema } from "../../packages/schema/src";
import { packFiles } from "../../packages/sdk/src/cli/project";
import type { Discord } from "./discord";
import { until } from "./until";

const ID = "com.example.check";
const source = `plugin:${ID}`;

/** Opens windows of the system, or leaves the app. */
const skipped = new Set([
  "choose_plugin_file",
  "choose_plugin_folder",
  "open_text",
  "save_text",
  "open_url",
  "open_logs",
  "open_data",
  "install_update",
]);

export function testPlugin(): Uint8Array {
  const manifest = manifestSchema.parse({
    manifestVersion: 1,
    id: ID,
    name: "Check",
    version: "1.0.0",
    description: "Tries out the app",
    author: { name: "xrpc" },
    license: "MIT",
    engines: { xrpc: ">=1.0.0" },
    main: "main.js",
    icon: "icon.svg",
    categories: ["other"],
    interval: 1,
    permissions: { system: true },
    settings: [{ key: "word", type: "text", label: "Word", default: "Hello" }],
    actions: [{ key: "shout", label: "Shout" }],
    presence: { type: "playing", details: "{word}" },
  });
  const code = `let loud = false;
    export default {
      action() { loud = !loud; },
      update: ({ settings }) => ({
        variables: { word: loud ? settings.word.toUpperCase() : settings.word },
      }),
    };`;
  const text = new TextEncoder();
  return packFiles(manifest, {
    "plugin.json": text.encode(JSON.stringify(manifest)),
    "main.js": text.encode(code),
    "icon.svg": text.encode('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>'),
  }).bytes;
}

async function everyCommand(): Promise<string[]> {
  const file = join(import.meta.dirname, "../../apps/desktop/src-tauri/src/commands.rs");
  const list = /generate_handler!\[([^\]]+)\]/.exec(await readFile(file, "utf8"))?.[1] ?? "";
  return list.split(",").flatMap((name) => name.trim() || []);
}

/** Expects the app to have been started with the test plugin. */
export async function drive(run: (body: string) => Promise<unknown>, discord: Discord) {
  const called = new Set<string>();
  // biome-ignore lint/suspicious/noExplicitAny: whatever the command answers
  const call = async (name: string, input: object = {}): Promise<any> => {
    called.add(name);
    const command = `${JSON.stringify(name)}, ${JSON.stringify(input)}`;
    try {
      return await run(`return await window.__TAURI_INTERNALS__.invoke(${command});`);
    } catch (error) {
      throw new Error(`${name} failed`, { cause: error });
    }
  };
  /** Presses the first button that is called this. */
  const press = (name: string) =>
    until(`pressed "${name}"`, () =>
      run(`
        const name = (element) => element.getAttribute("aria-label") ?? element.textContent.trim();
        const button = [...document.querySelectorAll("button, a, [role=switch]")]
          .find((element) => name(element) === ${JSON.stringify(name)});
        button?.click();
        return Boolean(button);
      `),
    );
  const open = (page: string) => run(`location.hash = ${JSON.stringify(`#/${page}`)};`);
  const shows = (details: string | null) =>
    until(`Discord shows ${details ?? "nothing"}`, () =>
      details === null ? !discord.activity : discord.activity?.details === details,
    );

  // A start with a file asks whether to install it.
  const { settings } = await call("snapshot");
  await call("set_settings", {
    settings: { ...settings, onboarded: true, idleMinutes: null, checkUpdates: false },
  });
  await press("Install");
  await shows("Hello");

  await open(`plugins/${ID}`);
  await press("Turn this plugin on");
  await shows(null);
  await press("Turn this plugin on");
  await shows("Hello");

  await call("plugin_action", { id: ID, key: "shout" });
  await shows("HELLO");
  await call("set_plugin_settings", { id: ID, values: { word: "Bye" } });
  await shows("BYE");
  await call("set_plugin_template", { id: ID, template: { details: "I say {word}" } });
  await shows("I say BYE");
  await call("set_plugin_conditions", { id: ID, conditions: { processes: [], schedule: null } });
  await call("set_plugin_permissions", { id: ID, granted: {} });
  await call("refresh_plugin", { id: ID });
  await call("plugin_log", { id: ID });

  const presence = {
    id: "",
    name: "Mine",
    enabled: true,
    template: { type: "playing", details: "My own" },
    conditions: { processes: [], schedule: null },
  };
  const id = await call("save_presence", { presence });
  await shows("My own");
  const { id: copy } = await call("import_presence", {
    text: await call("export_presence", { id }),
  });
  await call("set_order", { order: [source, `presence:${id}`, `presence:${copy}`] });
  await shows("I say BYE");
  await call("set_pinned", { source: `presence:${id}` });
  await shows("My own");
  await call("set_pinned", { source: null });
  await call("set_paused", { paused: true });
  await shows(null);
  await call("set_paused", { paused: false });
  await shows("I say BYE");
  await call("delete_presence", { id });
  await call("delete_presence", { id: copy });

  const text = await call("export_backup");
  await call("set_enabled", { source, enabled: false });
  await shows(null);
  // As if a later version had written it: that one permission is lost, and nothing else.
  const later = JSON.parse(text);
  later.config.plugins[ID].granted.later = true;
  if (await call("import_backup", { text: JSON.stringify(later) })) {
    throw new Error("The app has not noticed the unknown permission");
  }
  // It started anew, so it no longer knows that it should shout.
  await shows("I say Bye");

  const { theme, settings: now } = await call("snapshot");
  await call("set_theme", { theme: { ...theme, mode: "light" } });
  await call("set_theme", { theme });
  await call("set_settings", { settings: { ...now, nativeFrame: true } });
  await call("set_settings", { settings: now });
  await call("set_maximize_area", { area: [900, 0, 46, 40] });

  await call("live");
  await call("take_intents");
  const programs = await call("running_programs");
  if (!programs.length) throw new Error("No program runs, not even this one");
  if (!(await call("screen_access", { ask: false }))) {
    throw new Error("The system only holds back windows on macOS");
  }
  await call("set_autostart", { enabled: true });
  if (!(await call("autostart"))) throw new Error("The app does not start with the system");
  await call("set_autostart", { enabled: false });
  await call("update_status");

  for (const page of ["now", "presences", "plugins", "marketplace", "appearance", "settings"]) {
    await open(page);
    await until(`the page ${page} is there`, () =>
      run(
        "return Boolean(document.querySelector('.page h1')) && !document.querySelector('[role=alert]');",
      ),
    );
  }

  // These ask the web, which may be away. They have to come back all the same.
  const attempt = (name: string, input?: object) => call(name, input).catch(() => undefined);
  await attempt("marketplaces", { refresh: true });
  await attempt("marketplace_readme", { source: "", id: "dev.xrpc.weather" });
  await attempt("add_marketplace", { source: "davidniessen/nothing-here" });
  await attempt("remove_marketplace", { source: "davidniessen/nothing-here" });
  await attempt("check_plugin_updates");
  await attempt("check_for_update");
  await attempt("prepare_update", { id: ID });
  const preview = await attempt("prepare_install", {
    request: { kind: "marketplace", source: "", id: "dev.xrpc.weather" },
  });
  await call("cancel_install", { token: preview?.token ?? "" });
  await attempt("confirm_install", { token: "none", granted: {}, keep: false });
  await call("ready");

  await call("uninstall_plugin", { id: ID });
  await shows(null);

  const missing = (await everyCommand()).filter(
    (name) => !called.has(name) && !skipped.has(name) && name !== "quit",
  );
  if (missing.length) throw new Error(`Nothing here tries ${missing.join(", ")}`);
  console.log(`✓ ${called.size} commands answered`);

  // The window goes away before it can answer.
  void run('void window.__TAURI_INTERNALS__.invoke("quit");').catch(() => {});
  await until("the app says goodbye", () => discord.client === undefined);
}
