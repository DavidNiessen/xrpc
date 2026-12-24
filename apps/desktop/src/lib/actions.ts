/** Things that several places offer: pages, the command palette, the tray. */
import { normalizeTheme, type Theme } from "@xrpc/tokens";
import type { InstallPreview } from "~/bindings/InstallPreview";
import type { InstallRequest } from "~/bindings/InstallRequest";
import type { Presence } from "~/bindings/Presence";
import { call } from "./backend";
import { go } from "./route";
import { attempt, type Backup, get, set, toast } from "./store";
import { adoptTheme, revealTheme, useTheme } from "./theme";

/** Runs something that ends in a package and opens its review. */
async function review(work: Promise<InstallPreview | null>) {
  set({ install: "loading" });
  const install = await attempt(work);
  set({ install: install ?? null });
}

export const reviewPlugin = (request: InstallRequest) =>
  review(call("prepare_install", { request }));
export const reviewUpdate = (id: string) => review(call("prepare_update", { id }));

async function choose(command: "choose_plugin_file" | "choose_plugin_folder") {
  // No spinner here, the dialog of the system is in front.
  const install = await attempt(call(command, {}));
  if (install) set({ install });
}
export const chooseFile = () => choose("choose_plugin_file");
export const chooseFolder = () => choose("choose_plugin_folder");

export async function createPresence(presence: Partial<Presence> = {}) {
  const id = await attempt(
    call("save_presence", {
      presence: {
        id: "",
        name: "New presence",
        enabled: false,
        template: { type: "playing", timestamps: { mode: "session" } },
        conditions: { processes: [], schedule: null },
        ...presence,
      },
    }),
  );
  if (id) go("presences", id);
  return id;
}

export async function deletePresence(presence: Presence) {
  await attempt(call("delete_presence", { id: presence.id }));
  toast(`“${presence.name}” is gone`, {
    action: { label: "Undo", run: () => void createPresence(presence) },
  });
}

const fileName = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-|-$/g, "") || "xrpc";

async function save(name: string, text: string) {
  if (await attempt(call("save_text", { name, text }))) toast("Saved", { kind: "success" });
}

export async function exportPresence({ id, name }: Presence) {
  const text = await attempt(call("export_presence", { id }));
  if (text) await save(`${fileName(name)}.json`, text);
}

export async function exportBackup() {
  const text = await attempt(call("export_backup", {}));
  if (text) await save(`xrpc-backup-${new Date().toISOString().slice(0, 10)}.json`, text);
}

export function exportTheme() {
  const theme = useTheme.getState().theme;
  return save(
    "xrpc-theme.json",
    JSON.stringify({ kind: "xrpc-theme", version: 1, theme }, null, 2),
  );
}

/** The style sheet in a theme from a file, unless it is the one in use. */
export function foreignCss(theme: unknown): string {
  const { customCss } = normalizeTheme(theme);
  return customCss.trim() && customCss !== useTheme.getState().theme.customCss ? customCss : "";
}

/** A style sheet can restyle everything, warnings included, so it never comes in unnoticed. */
export async function applyTheme(theme: Theme, withCss: boolean) {
  set({ theme: null });
  const before = useTheme.getState().theme;
  adoptTheme(withCss ? theme : { ...theme, customCss: before.customCss });
  await attempt(call("set_theme", { theme: useTheme.getState().theme }));
  toast("The new theme is on", {
    kind: "success",
    action: { label: "Undo", run: () => revealTheme(before) },
  });
}

/** Follows a success that is not a whole one. */
const leftOut = "Some of it comes from a newer version of xrpc and was left out.";

/** Finds out what a file is by itself, so that one button and one drop take everything. */
export async function importText(text: string) {
  let content: ({ kind?: unknown; theme?: unknown } & Backup) | null = null;
  try {
    content = JSON.parse(text);
  } catch {}
  switch (content?.kind) {
    case "xrpc-presence": {
      const added = await attempt(call("import_presence", { text }));
      if (added) {
        go("presences", added.id);
        const words = ["Added, and still off.", ...(added.complete ? [] : [leftOut])];
        toast(words.join(" "), { kind: "success" });
      }
      break;
    }
    case "xrpc-theme": {
      const theme = normalizeTheme(content.theme);
      if (foreignCss(theme)) set({ theme });
      else await applyTheme(theme, true);
      break;
    }
    case "xrpc-backup":
      set({ backup: content });
      break;
    default:
      toast("This is not a file of xrpc", { kind: "error" });
  }
}

export async function importFile() {
  const text = await attempt(call("open_text", {}));
  if (text) await importText(text);
}

export async function restoreBackup(backup: Backup, withCss: boolean) {
  set({ backup: null });
  const { customCss } = useTheme.getState().theme;
  const config = { ...backup.config };
  if (!withCss) config.theme = { ...normalizeTheme(config.theme), customCss };
  const text = JSON.stringify({ ...backup, config });
  let complete: boolean;
  try {
    complete = await call("import_backup", { text });
  } catch (error) {
    toast(String(error), { kind: "error" });
    return;
  }
  const snapshot = await call("snapshot", {});
  adoptTheme(snapshot.theme);
  const missing = snapshot.plugins.filter((plugin) => !plugin.manifest).length;
  const words = ["Restored."];
  if (!complete) words.push(leftOut);
  if (missing) {
    const wait = missing === 1 ? "plugin waits" : "plugins wait";
    words.push(`${missing} ${wait} to be installed again.`);
  }
  toast(words.join(" "), {
    kind: "success",
    ...(missing ? { action: { label: "Show", run: () => go("plugins") } } : {}),
  });
}

/** What came from outside of the window: links, files and drops. */
export async function takeIntents() {
  for (const intent of (await attempt(call("take_intents", {}))) ?? []) {
    switch (intent.kind) {
      case "loading":
        set({ install: "loading" });
        break;
      case "install":
        set({ install: intent.preview });
        break;
      case "failed":
        if (get().install === "loading") set({ install: null });
        toast(intent.message, { kind: "error" });
        break;
      case "import":
        await importText(intent.text);
    }
  }
}
