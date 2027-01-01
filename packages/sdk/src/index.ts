import type { HistoryApp, PresenceTemplate, ReadableApp } from "@xrpc/schema";

export type {
  ActivityType,
  HistoryApp,
  PluginManifest,
  PluginManifestInput,
  PluginPermissions,
  PluginSetting,
  PluginVariable,
  PresenceButton,
  PresenceTemplate,
  ReadableApp,
  RenderedPresence,
  StatusDisplay,
  TimestampMode,
} from "@xrpc/schema";

declare global {
  /** Text with characters up to U+00FF to base64. */
  function btoa(data: string): string;
  function atob(data: string): string;
}

export type JsonValue =
  string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue | undefined };

/** Values of the settings in the manifest, by key. */
export type Settings = Record<string, unknown>;

export interface HttpOptions {
  /** Default: `GET` */
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD";
  /** Added to the address, escaped. `null` and `undefined` are left out. */
  query?: Record<string, string | number | boolean | null | undefined>;
  headers?: Record<string, string>;
  /** Sent as JSON with the matching content type. */
  json?: unknown;
  body?: string;
}

export interface HttpResponse {
  /** Whether the status is between 200 and 299. */
  readonly ok: boolean;
  readonly status: number;
  /** Address after redirects. */
  readonly url: string;
  /** Names are lowercase. */
  readonly headers: Readonly<Record<string, string>>;
  text(): string;
  /** Throws if the body is not JSON. */
  json<T = unknown>(): T;
}

export interface MediaSession {
  /** Identifier the system uses for the player, for example `Spotify.exe`. */
  app: string;
  appName: string;
  title: string;
  artist: string;
  album: string;
  albumArtist: string;
  state: "playing" | "paused" | "stopped";
  positionMs: number | null;
  durationMs: number | null;
  /** When `positionMs` was true, in Unix milliseconds. */
  measuredAt: number;
  rate: number;
  /** Only set if the player offers an https address. */
  artworkUrl: string | null;
  url: string | null;
  /** Whether media keys control this session. */
  current: boolean;
}

export interface ActiveWindow {
  title: string;
  /** Executable name in lowercase without extension. */
  process: string;
}

export interface SystemInfo {
  os: string;
  osVersion: string;
  cpuName: string;
  /** 0 to 100 over all cores. */
  cpuPercent: number;
  /** Bytes */
  memoryUsed: number;
  /** Bytes */
  memoryTotal: number;
  uptimeSeconds: number;
  /** `null` on computers without one. */
  battery: { percent: number; charging: boolean } | null;
}

/** Something in the window of another program. */
export interface ScreenElement {
  id: number;
  role: "text" | "button" | "slider" | "image" | "input" | "choice" | "other";
  /** The text on it. */
  name: string;
  /** A number for sliders, a text for inputs and choices. */
  value: number | string | null;
  /** Only for sliders. */
  min: number | null;
  /** Only for sliders. */
  max: number | null;
  /** Only for buttons that stay pressed. */
  checked: boolean | null;
  /** On the screen. The unit depends on the system, so only compare. */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Screen {
  /** `closed`: the program is not open. `denied`: macOS has not been told to allow it. */
  state: "ready" | "closed" | "denied";
  /** In the order in which a screen reader goes through them. */
  elements: ScreenElement[];
}

/** A track that a DJ program has written into its play history. */
export interface Play {
  id: string;
  title: string;
  /** Empty if the file names none. */
  artist: string;
  /** From 1, or `null` if the program does not say. */
  deck: number | null;
  /** When it was started, in Unix milliseconds. */
  startedAt: number;
  /** At its original tempo. */
  durationMs: number | null;
  /** Tempo of the track itself, without the tempo slider. `null` if it was not analysed. */
  bpm: number | null;
  /** Musical key, such as "Am" or "F#". `writeKey` from `@xrpc/sdk/music` writes it in other ways. */
  key: string | null;
  /** The code that stands for this recording everywhere, mostly known for streamed tracks. */
  isrc: string | null;
}

export interface PlayHistory {
  /** `closed`: the program is not open. `missing`: it is, but its library is not where it should be. */
  state: "ready" | "closed" | "missing";
  /** Whether it plays right now, on any deck. `null` if the system does not tell, as on macOS. */
  playing: boolean | null;
  /** The last twelve hours, at most 200, the latest first. That one is there however old it is. */
  plays: Play[];
}

export interface Logger {
  debug(...values: unknown[]): void;
  info(...values: unknown[]): void;
  warn(...values: unknown[]): void;
  error(...values: unknown[]): void;
}

export interface PluginContext<S extends object = Settings> {
  /** Complete: missing values are filled in with the defaults of the manifest. */
  readonly settings: Readonly<S>;
  readonly app: { readonly id: string; readonly version: string; readonly platform: string };
  /** Shows up in the log of the plugin inside the app. */
  readonly log: Logger;
  /** Waits up to 30 seconds. */
  sleep(ms: number): Promise<void>;
  /** Needs `network`. At most 60 requests per minute. */
  readonly http: { fetch(url: string, options?: HttpOptions): Promise<HttpResponse> };
  /** Kept between restarts. At most 1 MB. */
  readonly storage: {
    get<T extends JsonValue>(key: string): Promise<T | null>;
    set(key: string, value: JsonValue): Promise<void>;
    delete(key: string): Promise<void>;
    keys(): Promise<string[]>;
  };
  /** Needs `media`. A change of song triggers an update before the interval is over. */
  readonly media: {
    /** The current session comes first. */
    sessions(): Promise<MediaSession[]>;
    current(): Promise<MediaSession | null>;
  };
  /** Needs `processes`. */
  readonly processes: {
    /** Lowercase names without extension, limited to those in the manifest. */
    running(): Promise<string[]>;
    isRunning(name: string): Promise<boolean>;
  };
  /** Needs `activeWindow`. */
  readonly window: { active(): Promise<ActiveWindow | null> };
  /** Needs `system`. */
  readonly system: { info(): Promise<SystemInfo> };
  /** Needs `accessibility` with the program in it. Reads and never acts. Not on Linux. */
  readonly accessibility: {
    /**
     * Everything in the main window. This keeps the program busy, so the answer is up to ten
     * seconds old. Ids from an earlier `read` no longer count.
     */
    read(app: ReadableApp): Promise<Screen>;
    /**
     * Up to 100 elements as they are now, by the ids from the last `read`. Costs next to nothing.
     * Elements that are gone are left out.
     */
    refresh(app: ReadableApp, ids: readonly number[]): Promise<Screen>;
  };
  /** Needs `history` with the program in it. Reads and never writes. Not on Linux. */
  readonly history: {
    /** What the program has played. It is up to two seconds old. */
    read(app: HistoryApp): Promise<PlayHistory>;
  };
}

export interface PluginUpdate {
  /** What the user can put into the presence as `{key}`. */
  variables: Record<string, string | number | boolean | null | undefined>;
  /** Replaces fields of the template in the manifest. The user's own template still wins. */
  presence?: Partial<PresenceTemplate>;
  /** Milliseconds until the next update, once, in place of the interval. */
  nextUpdate?: number;
}

/** Nothing to show, with a say in when to look again. */
export interface PluginIdle {
  variables?: undefined;
  /** Milliseconds until the next update, once, in place of the interval. */
  nextUpdate: number;
}

type Result = PluginUpdate | PluginIdle | null;

export interface Plugin<S extends object = Settings> {
  /** Runs once before the first update. */
  activate?(ctx: PluginContext<S>): void | Promise<void>;
  /**
   * Runs every `interval` seconds. Return `null` or `{ nextUpdate }` while there
   * is nothing to show. Errors show up in the app; after five in a row the plugin
   * is stopped, unless they are a `TemporaryError`.
   */
  update(ctx: PluginContext<S>): Result | Promise<Result>;
  /** The user pressed one of the `actions` in the manifest. An update follows. */
  action?(ctx: PluginContext<S>, key: string): void | Promise<void>;
  /** Has three seconds when the plugin is turned off. */
  deactivate?(ctx: PluginContext<S>): void | Promise<void>;
}

/**
 * For problems that go away by themselves, such as a server that is restarting.
 * The user sees the message and the plugin keeps trying. A request that gets no
 * answer at all throws an error of this kind.
 */
export class TemporaryError extends Error {
  readonly temporary = true;
}

/** Gives the plugin object its types. */
export function definePlugin<S extends object = Settings>(plugin: Plugin<S>): Plugin<S> {
  return plugin;
}

/** Start and end for the `custom` timestamp mode, or nothing while paused. */
export function playbackTimes(
  session: Pick<MediaSession, "state" | "positionMs" | "durationMs" | "measuredAt">,
): { startedAt: number | null; endsAt: number | null } {
  if (session.state !== "playing" || session.positionMs === null) {
    return { startedAt: null, endsAt: null };
  }
  const startedAt = session.measuredAt - session.positionMs;
  return { startedAt, endsAt: session.durationMs ? startedAt + session.durationMs : null };
}
