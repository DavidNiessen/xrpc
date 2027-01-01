/** Runs a plugin in tests with the same rules as the app. */
import {
  limitImages,
  manifestSchema,
  type PluginManifest,
  type PresenceTemplate,
  type RenderedPresence,
  renderPresence,
  type Variables,
} from "@xrpc/schema";
import type {
  ActiveWindow,
  HttpOptions,
  HttpResponse,
  JsonValue,
  MediaSession,
  Play,
  PlayHistory,
  Plugin,
  PluginContext,
  PluginIdle,
  PluginUpdate,
  Screen,
  ScreenElement,
  SystemInfo,
} from "./index";

export interface TestRequest extends HttpOptions {
  /** Without the query of `options.query`. */
  url: string;
}

export interface TestResponse {
  status?: number;
  headers?: Record<string, string>;
  json?: unknown;
  text?: string;
}

export interface TestScreen {
  state: Screen["state"];
  elements?: Partial<ScreenElement>[];
}

export interface TestHistory {
  state: PlayHistory["state"];
  playing?: boolean | null;
  plays?: Partial<Play>[];
}

export interface TestHostOptions {
  settings?: Record<string, unknown>;
  http?: (request: TestRequest) => TestResponse | Promise<TestResponse>;
  media?: Partial<MediaSession>[];
  processes?: string[];
  window?: ActiveWindow | null;
  system?: Partial<SystemInfo>;
  /** What is in the window of the program in `accessibility`. Closed by default. */
  screen?: TestScreen;
  /** What the program in `history` has played, the latest first. Closed by default. */
  history?: TestHistory;
  storage?: Record<string, JsonValue>;
  platform?: "windows" | "macos" | "linux";
}

export interface TestHost {
  readonly manifest: PluginManifest;
  /** Change it between updates to play through a scenario. */
  readonly state: Required<Omit<TestHostOptions, "http" | "platform">>;
  readonly requests: TestRequest[];
  readonly logs: string[];
  readonly context: PluginContext;
  update(): Promise<PluginUpdate | PluginIdle | null>;
  action(key: string): Promise<void>;
  /** What Discord would get with the template of the plugin, or `null` while inactive. */
  render(template?: Partial<PresenceTemplate>): Promise<RenderedPresence | null>;
}

const processKey = (name: string) =>
  (name.trim().split(/[/\\]/).pop() ?? "").toLowerCase().replace(/\.exe$/, "");

const song: MediaSession = {
  app: "test",
  appName: "Test",
  title: "",
  artist: "",
  album: "",
  albumArtist: "",
  state: "playing",
  positionMs: null,
  durationMs: null,
  measuredAt: 0,
  rate: 1,
  artworkUrl: null,
  url: null,
  current: false,
};

const element: ScreenElement = {
  id: 0,
  role: "text",
  name: "",
  value: null,
  min: null,
  max: null,
  checked: null,
  x: 0,
  y: 0,
  width: 0,
  height: 0,
};

const play: Play = {
  id: "",
  title: "",
  artist: "",
  deck: null,
  startedAt: 0,
  durationMs: null,
  bpm: null,
  key: null,
  isrc: null,
};

function defaults(manifest: PluginManifest): Record<string, unknown> {
  return Object.fromEntries(
    manifest.settings.map((setting) => {
      if ("default" in setting && setting.default !== undefined) {
        return [setting.key, setting.default];
      }
      switch (setting.type) {
        case "toggle":
          return [setting.key, false];
        case "number":
          return [setting.key, null];
        case "slider":
          return [setting.key, setting.min];
        case "multiselect":
        case "list":
          return [setting.key, []];
        default:
          return [setting.key, ""];
      }
    }),
  );
}

export function createTestHost<S extends object>(
  plugin: Plugin<S>,
  manifestInput: unknown,
  options: TestHostOptions = {},
): TestHost {
  const manifest = manifestSchema.parse(manifestInput);
  const { permissions } = manifest;
  const state: TestHost["state"] = {
    settings: options.settings ?? {},
    media: options.media ?? [],
    processes: options.processes ?? [],
    window: options.window ?? null,
    system: options.system ?? {},
    screen: options.screen ?? { state: "closed" },
    history: options.history ?? { state: "closed" },
    storage: options.storage ?? {},
  };
  const known = new Set(manifest.settings.map((setting) => setting.key));
  for (const key of Object.keys(state.settings)) {
    if (!known.has(key)) throw new Error(`The manifest has no setting "${key}"`);
  }
  const requests: TestRequest[] = [];
  const logs: string[] = [];
  let activated = false;
  let since: number | null = null;

  const need = (granted: unknown, name: string) => {
    if (!granted) throw new Error(`the plugin has no "${name}" permission`);
  };
  const settings = () => ({ ...defaults(manifest), ...state.settings });

  const checkHost = (address: string) => {
    const url = new URL(address);
    const allowed = permissions.network?.some((pattern) => {
      const key = /^\{settings\.(.+)\}$/.exec(pattern)?.[1];
      if (key) {
        const value = String((settings() as Record<string, unknown>)[key] ?? "").trim();
        if (!value) return false;
        const own = new URL(value.includes("://") ? value : `http://${value}`);
        return own.hostname === url.hostname && (!own.port || own.port === url.port);
      }
      if (url.protocol !== "https:") return false;
      return pattern.startsWith("*.")
        ? url.hostname.endsWith(pattern.slice(1))
        : url.hostname === pattern;
    });
    if (!allowed) throw new Error(`the plugin has no permission for ${url.hostname}`);
  };

  const logger =
    (level: string) =>
    (...values: unknown[]) => {
      logs.push(`${level}: ${values.map(String).join(" ")}`);
    };

  const context: PluginContext = {
    get settings() {
      return Object.freeze(settings());
    },
    app: { id: manifest.id, version: "1.0.0", platform: options.platform ?? "windows" },
    log: {
      debug: logger("debug"),
      info: logger("info"),
      warn: logger("warn"),
      error: logger("error"),
    },
    sleep: async () => {},
    http: {
      async fetch(url, init = {}): Promise<HttpResponse> {
        checkHost(url);
        const request = { ...init, url };
        requests.push(request);
        if (!options.http) throw new Error(`Unexpected request to ${url}`);
        const response = await options.http(request);
        const status = response.status ?? 200;
        const body = response.text ?? JSON.stringify(response.json ?? null);
        return {
          ok: status >= 200 && status < 300,
          status,
          url,
          headers: response.headers ?? {},
          text: () => body,
          json: <T>() => JSON.parse(body) as T,
        };
      },
    },
    storage: {
      get: async <T extends JsonValue>(key: string) =>
        (structuredClone(state.storage[key]) as T | undefined) ?? null,
      set: async (key, value) => {
        if (value === null) delete state.storage[key];
        else state.storage[key] = JSON.parse(JSON.stringify(value));
      },
      delete: async (key) => {
        delete state.storage[key];
      },
      keys: async () => Object.keys(state.storage),
    },
    media: {
      sessions: async () => {
        need(permissions.media, "media");
        return state.media.map((session, index) => ({
          ...song,
          current: index === 0,
          measuredAt: Date.now(),
          ...session,
        }));
      },
      current: async () => (await context.media.sessions())[0] ?? null,
    },
    processes: {
      running: async () => {
        need(permissions.processes, "processes");
        const running = state.processes.map(processKey);
        const listed = permissions.processes;
        return listed === "*" || !listed
          ? running
          : listed.map(processKey).filter((name) => running.includes(name));
      },
      isRunning: async (name) => (await context.processes.running()).includes(processKey(name)),
    },
    window: {
      active: async () => {
        need(permissions.activeWindow, "activeWindow");
        return state.window;
      },
    },
    system: {
      info: async () => {
        need(permissions.system, "system");
        return {
          os: "Test OS",
          osVersion: "1",
          cpuName: "Test CPU",
          cpuPercent: 10,
          memoryUsed: 4 * 1024 ** 3,
          memoryTotal: 16 * 1024 ** 3,
          uptimeSeconds: 3600,
          battery: null,
          ...state.system,
        };
      },
    },
    accessibility: {
      read: async (app) => {
        if (!permissions.accessibility?.includes(app)) {
          throw new Error(`the plugin has no permission to read "${app}"`);
        }
        const { state: open, elements = [] } = state.screen;
        return {
          state: open,
          elements: elements.map((part, index) => ({ ...element, id: index + 1, ...part })),
        };
      },
      refresh: async (app, ids) => {
        const screen = await context.accessibility.read(app);
        return { ...screen, elements: screen.elements.filter(({ id }) => ids.includes(id)) };
      },
    },
    history: {
      read: async (app) => {
        if (!permissions.history?.includes(app)) {
          throw new Error(`the plugin has no permission to read the history of "${app}"`);
        }
        const { state: open, playing = null, plays = [] } = state.history;
        return {
          state: open,
          playing,
          plays: plays.map((entry, index) => ({
            ...play,
            id: String(plays.length - index),
            startedAt: Date.now(),
            ...entry,
          })),
        };
      },
    },
  };

  const typed = context as unknown as PluginContext<S>;
  const activate = async () => {
    if (activated) return;
    activated = true;
    await plugin.activate?.(typed);
  };
  const update = async () => {
    await activate();
    const result = await plugin.update(typed);
    if (!result?.variables) {
      since = null;
      return result;
    }
    const declared = new Set(manifest.variables.map((variable) => variable.key));
    for (const key of Object.keys(result.variables)) {
      if (!declared.has(key)) throw new Error(`The manifest does not list the variable "${key}"`);
    }
    return result;
  };

  return {
    manifest,
    state,
    requests,
    logs,
    context,
    update,
    async action(key) {
      if (!manifest.actions?.some((action) => action.key === key)) {
        throw new Error(`The manifest does not list the action "${key}"`);
      }
      await activate();
      await plugin.action?.(typed, key);
    },
    async render(template = {}) {
      const result = await update();
      if (!result?.variables) return null;
      since ??= Date.now();
      const presence = renderPresence(
        { ...manifest.presence, ...result.presence, ...template },
        result.variables as Variables,
        { since, midnight: new Date().setHours(0, 0, 0, 0) },
      );
      const allowed = limitImages(presence, permissions, settings(), template);
      for (const key of ["largeImage", "smallImage"] as const) {
        if (presence[key] === allowed[key]) continue;
        // The app only leaves the picture out, but a test should not hide that.
        throw new Error(
          `The plugin has no permission for the picture ${presence[key]}. Add its host to "images".`,
        );
      }
      return allowed;
    },
  };
}
