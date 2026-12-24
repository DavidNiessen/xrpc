/** The only way to the Rust part. In a browser, a stand-in takes its place. */
import type { PluginPermissions } from "@xrpc/schema";
import type { Conditions } from "~/bindings/Conditions";
import type { ImportedPresence } from "~/bindings/ImportedPresence";
import type { InstallPreview } from "~/bindings/InstallPreview";
import type { InstallRequest } from "~/bindings/InstallRequest";
import type { Intent } from "~/bindings/Intent";
import type { LiveView } from "~/bindings/LiveView";
import type { LogEntry } from "~/bindings/LogEntry";
import type { MarketplaceView } from "~/bindings/MarketplaceView";
import type { Platform } from "~/bindings/Platform";
import type { Presence } from "~/bindings/Presence";
import type { PresenceTemplate } from "~/bindings/PresenceTemplate";
import type { Settings } from "~/bindings/Settings";
import type { Snapshot } from "~/bindings/Snapshot";
import type { UpdateStatus } from "~/bindings/UpdateStatus";

type Nothing = Record<string, never>;

/** Name of each command with what it takes and what it answers. */
export interface Commands {
  ready: [Nothing, void];
  snapshot: [Nothing, Snapshot];
  live: [Nothing, LiveView];
  plugin_log: [{ id: string }, LogEntry[]];
  take_intents: [Nothing, Intent[]];
  set_settings: [{ settings: Settings }, void];
  set_theme: [{ theme: unknown }, void];
  set_paused: [{ paused: boolean }, void];
  set_pinned: [{ source: string | null }, void];
  set_order: [{ order: string[] }, void];
  set_enabled: [{ source: string; enabled: boolean }, void];
  save_presence: [{ presence: Presence }, string];
  delete_presence: [{ id: string }, void];
  set_plugin_settings: [{ id: string; values: Record<string, unknown> }, void];
  set_plugin_template: [{ id: string; template: PresenceTemplate }, void];
  set_plugin_conditions: [{ id: string; conditions: Conditions }, void];
  set_plugin_permissions: [{ id: string; granted: PluginPermissions }, void];
  refresh_plugin: [{ id: string }, void];
  plugin_action: [{ id: string; key: string }, void];
  uninstall_plugin: [{ id: string }, void];
  running_programs: [Nothing, string[]];
  marketplaces: [{ refresh: boolean }, MarketplaceView[]];
  add_marketplace: [{ source: string }, MarketplaceView];
  remove_marketplace: [{ source: string }, void];
  marketplace_readme: [{ source: string; id: string }, string | null];
  check_plugin_updates: [Nothing, void];
  prepare_install: [{ request: InstallRequest }, InstallPreview];
  prepare_update: [{ id: string }, InstallPreview];
  choose_plugin_file: [Nothing, InstallPreview | null];
  choose_plugin_folder: [Nothing, InstallPreview | null];
  confirm_install: [{ token: string; granted: PluginPermissions; keep: boolean }, string];
  cancel_install: [{ token: string }, void];
  export_presence: [{ id: string }, string];
  import_presence: [{ text: string }, ImportedPresence];
  export_backup: [Nothing, string];
  /** Answers whether everything in the file could be read. */
  import_backup: [{ text: string }, boolean];
  open_text: [Nothing, string | null];
  save_text: [{ name: string; text: string }, boolean];
  autostart: [Nothing, boolean];
  set_autostart: [{ enabled: boolean }, void];
  update_status: [Nothing, UpdateStatus];
  check_for_update: [Nothing, UpdateStatus];
  install_update: [Nothing, void];
  screen_access: [{ ask: boolean }, boolean];
  open_url: [{ url: string }, void];
  open_logs: [Nothing, void];
  open_data: [Nothing, void];
  set_maximize_area: [{ area: [number, number, number, number] | null }, void];
  quit: [Nothing, void];
}

export interface Events {
  snapshot: Snapshot;
  live: LiveView;
  log: { plugin: string; entry: LogEntry };
  intent: null;
  update: UpdateStatus;
  drag: "welcome" | "other" | null;
  "maximize-button": "hover" | "active" | null;
}

export interface WindowControls {
  minimize(): void;
  toggleMaximize(): void;
  close(): void;
  /** Calls back with every change, and once at the start. */
  watch(
    callback: (state: { maximized: boolean; focused: boolean; fullscreen: boolean }) => void,
  ): void;
}

export interface Backend {
  call<K extends keyof Commands>(name: K, input: Commands[K][0]): Promise<Commands[K][1]>;
  listen<K extends keyof Events>(
    name: K,
    callback: (payload: Events[K]) => void,
  ): Promise<() => void>;
  window: WindowControls;
  start: { platform: Platform; theme: unknown };
}

declare global {
  interface Window {
    __XRPC__?: Backend["start"];
    __TAURI_INTERNALS__?: unknown;
  }
}

async function createTauri(start: Backend["start"]): Promise<Backend> {
  const [{ invoke }, { listen }, { getCurrentWindow }] = await Promise.all([
    import("@tauri-apps/api/core"),
    import("@tauri-apps/api/event"),
    import("@tauri-apps/api/window"),
  ]);
  const current = getCurrentWindow();
  return {
    start,
    call: (name, input) => invoke(name, input),
    listen: (name, callback) => listen(name, ({ payload }) => callback(payload as never)),
    window: {
      minimize: () => void current.minimize(),
      toggleMaximize: () => void current.toggleMaximize(),
      close: () => void current.close(),
      watch(callback) {
        const report = async () => {
          const [maximized, focused, fullscreen] = await Promise.all([
            current.isMaximized(),
            current.isFocused(),
            current.isFullscreen(),
          ]);
          callback({ maximized, focused, fullscreen });
        };
        void report();
        void current.onResized(report);
        void current.onFocusChanged(report);
      },
    },
  };
}

async function create(): Promise<Backend> {
  if (window.__XRPC__) return createTauri(window.__XRPC__);
  if (import.meta.env.DEV || import.meta.env.MODE === "demo") {
    const { createDemo } = await import("./demo");
    return createDemo();
  }
  throw new Error("This page only works inside of xrpc");
}

export const backend = await create();
export const call = backend.call;
