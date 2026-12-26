/**
 * Stands in for the Rust part when the interface runs in a browser: while
 * working on it, in tests and for screenshots. Not part of the app.
 */
import { exampleVariables } from "@xrpc/preview";
import {
  type MarketplaceEntry,
  type PluginManifest,
  type PluginPermissions,
  renderPresence,
  type Variables,
} from "@xrpc/schema";
import type { InstallPreview } from "~/bindings/InstallPreview";
import type { LiveView } from "~/bindings/LiveView";
import type { MarketplaceView } from "~/bindings/MarketplaceView";
import type { PluginView } from "~/bindings/PluginView";
import type { Presence } from "~/bindings/Presence";
import type { Snapshot } from "~/bindings/Snapshot";
import type { SourceView } from "~/bindings/SourceView";
import type { UpdateStatus } from "~/bindings/UpdateStatus";
import type { Backend, Commands, Events } from "./backend";

const root = "../../../../plugins";
const read = <T>(files: Record<string, T>, folder: string, name: string) =>
  files[`${root}/${folder}/${name}`];
const manifests = import.meta.glob<PluginManifest>("../../../../plugins/*/plugin.json", {
  eager: true,
  import: "default",
});
const icons = import.meta.glob<string>("../../../../plugins/*/icon.svg", {
  eager: true,
  query: "?raw",
  import: "default",
});
const readmes = import.meta.glob<string>("../../../../plugins/*/README.md", {
  eager: true,
  query: "?raw",
  import: "default",
});

interface Known {
  manifest: PluginManifest;
  icon: string;
  readme: string;
}

const known: Known[] = Object.entries(manifests).map(([path, raw]) => {
  const folder = path.split("/").at(-2) ?? "";
  return {
    // The files leave out what has a default. The app always gets complete ones.
    manifest: { ...raw, permissions: raw.permissions ?? {}, settings: raw.settings ?? [] },
    icon: `data:image/svg+xml,${encodeURIComponent(read(icons, folder, "icon.svg") ?? "")}`,
    readme: read(readmes, folder, "README.md") ?? "",
  };
});

const find = (id: string) => {
  const plugin = known.find(({ manifest }) => manifest.id === id);
  if (!plugin) throw `${id} no longer exists`;
  return plugin;
};

const SITE = "https://xrpc.niessen.dev";
const cover = (name: string) => `${SITE}/examples/${name}.png`;

function pluginView(id: string, change: Partial<PluginView> = {}): PluginView {
  const { manifest, icon, readme } = find(id);
  const secret = new Set(manifest.settings.filter((s) => s.type === "secret").map((s) => s.key));
  return {
    id,
    name: manifest.name,
    manifest,
    icon,
    readme,
    source: { kind: "marketplace", source: "" },
    enabled: true,
    granted: manifest.permissions,
    settings: Object.fromEntries(
      manifest.settings
        .filter(({ key }) => !secret.has(key))
        .map((setting) => {
          const empty = { toggle: false, multiselect: [], list: [] }[setting.type as string] ?? "";
          return [setting.key, ("default" in setting ? setting.default : undefined) ?? empty];
        }),
    ),
    secrets: [],
    template: {},
    conditions: { processes: [], schedule: null },
    update: null,
    ...change,
  };
}

const presence = (id: string, name: string, change: Partial<Presence>): Presence => ({
  id,
  name,
  enabled: true,
  template: { type: "playing" },
  conditions: { processes: [], schedule: null },
  ...change,
});

function filled(): Snapshot {
  return {
    version: "1.0.0",
    settings: {
      clientId: "",
      promote: true,
      selection: { mode: "priority" },
      idleMinutes: null,
      hiddenWhile: [],
      closeToTray: true,
      startMinimized: true,
      nativeFrame: false,
      checkUpdates: true,
      updatePlugins: true,
      showOfficial: true,
      developer: false,
      onboarded: true,
    },
    theme: null,
    presences: [
      presence("bread", "Weekend baking", {
        enabled: false,
        template: {
          type: "watching",
          name: "bread rise",
          details: "Second proof, no peeking",
          state: "It is {time} on a {weekday}",
          largeImage: cover("cover-coral"),
          largeText: "Rye, this time",
          timestamps: { mode: "session" },
          buttons: [{ label: "Ask for the recipe", url: SITE }],
        },
      }),
      presence("focus", "Do not disturb", {
        template: {
          type: "competing",
          name: "deep work",
          details: "Back at five",
          state: "Mail beats messages",
          timestamps: { mode: "clock" },
        },
        conditions: {
          processes: [],
          schedule: { days: [0, 1, 2, 3, 4], from: "09:00", to: "17:00" },
        },
      }),
    ],
    plugins: [
      pluginView("dev.xrpc.apple-music"),
      pluginView("dev.xrpc.code-editor", {
        update: { version: "1.1.0", asksFor: { network: ["api.github.com"] } },
      }),
      pluginView("dev.xrpc.pomodoro"),
      pluginView("dev.xrpc.github"),
    ],
    order: [
      "plugin:dev.xrpc.apple-music",
      "plugin:dev.xrpc.code-editor",
      "presence:focus",
      "plugin:dev.xrpc.pomodoro",
      "plugin:dev.xrpc.github",
      "presence:bread",
    ],
    pinned: null,
    paused: false,
    marketplaces: [],
    secretsProtected: true,
  };
}

/** What makes each demo look different, set through the address: `?demo=empty`. */
function start(scene: string | null): Snapshot {
  const snapshot = filled();
  if (scene === "empty" || scene === "first") {
    snapshot.presences = [];
    snapshot.plugins = [];
    snapshot.order = [];
    snapshot.settings.onboarded = scene === "empty";
  }
  return snapshot;
}

export function createDemo(): Backend {
  const query = new URLSearchParams(location.search);
  const scene = query.get("demo");
  const os = (query.get("os") ?? "windows") as "windows" | "macos" | "linux";
  const snapshot = start(scene);
  snapshot.theme = JSON.parse(query.get("theme") ?? "null");
  snapshot.settings.clientId = query.get("application") ?? "";
  const began = Date.now() - 754_000;
  const secrets = new Map<string, Set<string>>();
  const listeners = new Map<string, Set<(payload: never) => void>>();
  const markets: MarketplaceView[] = [];
  let pending: InstallPreview | null = null;
  let autostart = false;
  let update: UpdateStatus =
    scene === "update"
      ? { state: "available", version: "1.1.0", notes: "### Features\n\n- Faster start" }
      : { state: "none" };

  const emit = <K extends keyof Events>(name: K, payload: Events[K]) => {
    for (const listener of listeners.get(name) ?? []) listener(payload as never);
  };

  const builtins = (): Variables => {
    const now = new Date();
    return {
      time: now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }),
      date: now.toISOString().slice(0, 10),
      weekday: now.toLocaleDateString("en", { weekday: "long" }),
      hostname: "studio",
      os: { windows: "Windows", macos: "macOS", linux: "Linux" }[os],
      username: "Ada",
      "app.version": "1.0.0",
    };
  };

  function evaluate(): LiveView {
    const now = Date.now();
    const clock = { since: began, midnight: new Date(now).setHours(0, 0, 0, 0) };
    const sources = snapshot.order.map((id): SourceView => {
      const own = snapshot.presences.find((item) => `presence:${item.id}` === id);
      const plugin = snapshot.plugins.find((item) => `plugin:${item.id}` === id);
      const enabled = own?.enabled ?? plugin?.enabled;
      if (!enabled)
        return { id, state: { state: "off" }, presence: null, template: null, variables: null };
      if (plugin?.id === "dev.xrpc.github" && !plugin.settings.username) {
        const state = { state: "needsSettings", keys: ["username"] } as const;
        return {
          id,
          state: { ...state, keys: ["username"] },
          presence: null,
          template: null,
          variables: null,
        };
      }
      const variables = plugin?.manifest ? exampleVariables(plugin.manifest, began + 60_000) : {};
      if (plugin?.id === "dev.xrpc.apple-music") {
        Object.assign(variables, { artwork: cover("cover-coral"), startedAt: now - 71_000 });
        Object.assign(variables, { endsAt: now + 143_000 });
      }
      const template = own?.template ?? { ...plugin?.manifest?.presence, ...plugin?.template };
      const all = { ...builtins(), ...variables };
      const rendered = renderPresence({ type: "playing", ...template }, all, clock);
      if (!rendered.buttons.length && snapshot.settings.promote && !template.buttons) {
        rendered.buttons.push({ label: "Get xrpc", url: SITE });
      }
      return {
        id,
        state: { state: "ready" },
        presence: rendered,
        template: plugin?.manifest?.presence ?? null,
        variables: plugin ? (variables as never) : null,
      };
    });
    const ready = sources.filter(({ state }) => state.state === "ready");
    const shown = ready.find(({ id }) => id === snapshot.pinned) ?? ready[0];
    const visible = !snapshot.paused && scene !== "offline" ? shown : undefined;
    if (visible) visible.state = { state: "shown" };
    return {
      discord:
        scene === "offline" || query.has("offline")
          ? { status: "searching" }
          : query.has("refused")
            ? { status: "invalidId" }
            : {
                status: "connected",
                user: { id: "7", username: "ada", displayName: "Ada", avatarUrl: null },
                problem: null,
              },
      shown: visible?.presence ? { source: visible.id, presence: visible.presence } : null,
      sources,
      hidden: false,
      builtins: builtins() as LiveView["builtins"],
    };
  }

  const changed = () => {
    emit("snapshot", structuredClone(snapshot));
    emit("live", evaluate());
  };
  const plugin = (id: string) => {
    const found = snapshot.plugins.find((item) => item.id === id);
    if (!found) throw `${id} no longer exists`;
    return found;
  };
  const official = (): MarketplaceView => ({
    source: "",
    official: true,
    error: null,
    content: {
      id: "dev.xrpc.official",
      name: "Official",
      description: "Reviewed plugins from the xrpc repository.",
      homepage: SITE,
      newer: query.has("newer") ? ["Aurora"] : [],
      skipped: 0,
      plugins: known.map(
        ({ manifest, icon }): MarketplaceEntry => ({
          manifest,
          icon,
          download: `${SITE}/marketplace/${manifest.id}.xrpcplugin`,
          sha256: "",
          size: 5120,
          updatedAt: "2026-12-23T00:00:00Z",
        }),
      ),
    },
  });
  const without = (all: PluginPermissions, before: PluginPermissions): PluginPermissions => ({
    ...all,
    network: all.network?.filter((host) => !before.network?.includes(host)),
    images: all.images?.filter((host) => !before.images?.includes(host)),
  });
  const prepare = (id: string): InstallPreview => {
    const { manifest, icon, readme } = find(id);
    const here = snapshot.plugins.find((item) => item.id === id);
    const asksFor = here?.update?.asksFor ?? without(manifest.permissions, {});
    pending = {
      token: crypto.randomUUID(),
      manifest: here?.update ? { ...manifest, version: here.update.version } : manifest,
      icon,
      readme,
      source: { kind: "marketplace", source: "" },
      installed: here?.manifest?.version ?? null,
      asksFor,
      replaces: null,
      addresses: {},
    };
    return pending;
  };
  const download = (name: string, text: string) => {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    link.download = name;
    link.click();
  };

  /** A plugin from another place under an id that is taken. */
  const prepareFile = (id: string): InstallPreview => {
    const preview = prepare(id);
    const replaces = snapshot.plugins.find((item) => item.id === id)?.source ?? null;
    return Object.assign(preview, { source: { kind: "file" }, replaces });
  };
  const upload = () =>
    new Promise<string | null>((resolve) => {
      const input = document.createElement("input");
      input.type = "file";
      input.onchange = () => resolve(input.files?.[0]?.text() ?? null);
      input.oncancel = () => resolve(null);
      input.click();
    });

  type Answer<T> = T | Promise<T>;
  const handlers: { [K in keyof Commands]: (input: Commands[K][0]) => Answer<Commands[K][1]> } = {
    ready: () => {},
    snapshot: () => structuredClone(snapshot),
    live: evaluate,
    plugin_log: () => [
      { at: began, level: "info", message: "Started" },
      { at: began + 1200, level: "debug", message: "Found one session: Music" },
      { at: began + 90_000, level: "warn", message: "No artwork for “Interlude”, using none" },
      { at: began + 300_000, level: "error", message: "itunes.apple.com answered 503" },
    ],
    take_intents: () => [],
    set_settings: ({ settings }) => {
      snapshot.settings = settings;
    },
    set_theme: ({ theme }) => {
      snapshot.theme = theme;
    },
    set_paused: ({ paused }) => {
      snapshot.paused = paused;
    },
    set_pinned: ({ source }) => {
      snapshot.pinned = source;
    },
    set_order: ({ order }) => {
      snapshot.order = order;
    },
    set_enabled: ({ source, enabled }) => {
      const [kind, id = ""] = source.split(/:(.*)/);
      const own = snapshot.presences.find((item) => item.id === id);
      if (kind === "presence" && own) own.enabled = enabled;
      if (kind === "plugin") plugin(id).enabled = enabled;
    },
    save_presence: ({ presence: saved }) => {
      const at = snapshot.presences.findIndex((item) => item.id === saved.id);
      if (at >= 0) {
        snapshot.presences[at] = saved;
        return saved.id;
      }
      const id = crypto.randomUUID();
      snapshot.presences.push({ ...saved, id });
      snapshot.order.unshift(`presence:${id}`);
      return id;
    },
    delete_presence: ({ id }) => {
      snapshot.presences = snapshot.presences.filter((item) => item.id !== id);
      snapshot.order = snapshot.order.filter((source) => source !== `presence:${id}`);
    },
    set_plugin_settings: ({ id, values }) => {
      const target = plugin(id);
      const own = secrets.get(id) ?? new Set();
      secrets.set(id, own);
      target.settings = {};
      for (const [key, value] of Object.entries(values)) {
        const secret = target.manifest?.settings.some((s) => s.key === key && s.type === "secret");
        if (!secret) target.settings[key] = value;
        else if (value) own.add(key);
        else own.delete(key);
      }
      target.secrets = [...own];
    },
    set_plugin_template: ({ id, template }) => {
      plugin(id).template = template;
    },
    set_plugin_conditions: ({ id, conditions }) => {
      plugin(id).conditions = conditions;
    },
    set_plugin_permissions: ({ id, granted }) => {
      plugin(id).granted = granted;
    },
    refresh_plugin: () => {},
    plugin_action: () => {},
    uninstall_plugin: ({ id }) => {
      snapshot.plugins = snapshot.plugins.filter((item) => item.id !== id);
      snapshot.order = snapshot.order.filter((source) => source !== `plugin:${id}`);
    },
    running_programs: () => ["code", "discord", "firefox", "music", "steam"],
    marketplaces: () => [
      ...(snapshot.settings.showOfficial ? [official()] : []),
      ...structuredClone(markets),
    ],
    add_marketplace: ({ source }) => {
      if (!/^[\w.-]+\/[\w.-]+(@[\w./-]+)?$|^https:\/\//.test(source.trim())) {
        throw `"${source}" is neither owner/repo nor an https address`;
      }
      const view: MarketplaceView = {
        source,
        official: false,
        error: null,
        content: {
          id: source,
          name: source,
          description: "",
          homepage: null,
          plugins: [],
          newer: [],
          skipped: 0,
        },
      };
      markets.push(view);
      snapshot.marketplaces.push(source);
      return view;
    },
    remove_marketplace: ({ source }) => {
      markets.splice(0, markets.length, ...markets.filter((market) => market.source !== source));
      snapshot.marketplaces = snapshot.marketplaces.filter((item) => item !== source);
    },
    marketplace_readme: ({ id }) => find(id).readme,
    check_plugin_updates: () => {},
    prepare_install: ({ request }) => {
      if (request.kind !== "marketplace") throw "Nothing can be downloaded in the browser";
      return prepare(request.id);
    },
    prepare_update: ({ id }) => prepare(id),
    choose_plugin_file: () => prepareFile("dev.xrpc.apple-music"),
    choose_plugin_folder: () => prepare("dev.xrpc.weather"),
    confirm_install: ({ token, granted }) => {
      if (pending?.token !== token) throw "Please start the installation again";
      const { manifest } = pending;
      const at = snapshot.plugins.findIndex((item) => item.id === manifest.id);
      const before = snapshot.plugins[at];
      if (before) {
        snapshot.plugins[at] = { ...before, manifest, granted, update: null };
      } else {
        snapshot.plugins.push(pluginView(manifest.id, { granted }));
        snapshot.order.unshift(`plugin:${manifest.id}`);
      }
      pending = null;
      return manifest.id;
    },
    cancel_install: () => {
      pending = null;
    },
    export_presence: ({ id }) => {
      const { name, template, conditions } = snapshot.presences.find(
        (p) => p.id === id,
      ) as Presence;
      return JSON.stringify({ kind: "xrpc-presence", version: 1, name, template, conditions });
    },
    import_presence: ({ text }) => {
      const { name, template, conditions } = JSON.parse(text);
      const id = crypto.randomUUID();
      snapshot.presences.push(presence(id, name, { enabled: false, template, conditions }));
      snapshot.order.push(`presence:${id}`);
      return { id, complete: true };
    },
    export_backup: () => JSON.stringify({ kind: "xrpc-backup", version: 1 }),
    import_backup: ({ text }) => !JSON.parse(text).config?.later,
    open_text: upload,
    save_text: ({ name, text }) => {
      download(name, text);
      return true;
    },
    autostart: () => autostart,
    set_autostart: ({ enabled }) => {
      autostart = enabled;
    },
    screen_access: () => true,
    update_status: () => update,
    check_for_update: () => update,
    install_update: () => {
      let progress = 0;
      const timer = setInterval(() => {
        progress += 0.07;
        update = { state: "downloading", version: "1.1.0", progress: Math.min(1, progress) };
        emit("update", update);
        if (progress >= 1) clearInterval(timer);
      }, 200);
    },
    open_url: ({ url }) => void window.open(url, "_blank", "noopener"),
    open_logs: () => {},
    open_data: () => {},
    set_maximize_area: ({ area }) => {
      // Windows is not there to ask, so tests look here.
      document.documentElement.dataset.maximizeArea = String(area);
    },
    quit: () => {},
  };
  const silent = new Set<keyof Commands>(["snapshot", "live", "ready", "marketplaces"]);

  let maximized = false;
  let report = () => {};
  return {
    start: {
      platform: {
        os,
        arch: "x86_64",
        version: "1.0.0",
        desktop: os === "linux" ? "GNOME" : null,
        left: [],
        right: os === "macos" ? [] : ["minimize", "maximize", "close"],
        rounded: os === "linux",
      },
      theme: snapshot.theme,
    },
    async call(name, input) {
      await new Promise((resolve) => setTimeout(resolve, name === "prepare_install" ? 350 : 15));
      const answer = await handlers[name](input);
      if (!silent.has(name)) changed();
      return answer;
    },
    async listen(name, callback) {
      const all = listeners.get(name) ?? new Set();
      listeners.set(name, all.add(callback as never));
      return () => all.delete(callback as never);
    },
    window: {
      minimize: () => {},
      close: () => {},
      toggleMaximize() {
        maximized = !maximized;
        report();
      },
      watch(callback) {
        report = () => callback({ maximized, focused: true, fullscreen: false });
        report();
      },
    },
  };
}
