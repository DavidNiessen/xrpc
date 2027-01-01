import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { unzipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildProject, loadProject, PluginError, packFiles } from "../src/cli/project";
import { starterFiles } from "../src/cli/template";
import { definePlugin, playbackTimes } from "../src/index";
import { cleanTitle, findTrack, splitTitle, writeKey } from "../src/music";
import { createTestHost, type TestResponse } from "../src/testing";

const manifest = {
  manifestVersion: 1,
  id: "com.example.demo",
  name: "Demo",
  version: "1.0.0",
  description: "A demo.",
  author: { name: "Someone" },
  license: "MIT",
  main: "main.js",
  icon: "icon.svg",
  engines: { xrpc: ">=1.0.0" },
  categories: ["other"],
  interval: 5,
  permissions: {
    network: ["itunes.apple.com", "api.deezer.com", "{settings.server}"],
    media: true,
  },
  variables: [{ key: "title", label: "Title", example: "Nights" }],
  settings: [{ key: "server", type: "text", label: "Server", default: "nas.local:80" }],
  presence: { type: "listening", details: "{title}" },
};

describe("createTestHost", () => {
  const plugin = definePlugin({
    async update(ctx) {
      const song = await ctx.media.current();
      return song && { variables: { title: song.title } };
    },
  });

  it("renders with the template of the manifest", async () => {
    const host = createTestHost(plugin, manifest, { media: [{ title: "Nights" }] });
    expect(await host.render()).toMatchObject({ type: "listening", details: "Nights" });
    host.state.media = [];
    expect(await host.render()).toBeNull();
  });

  it("enforces permissions and hosts", async () => {
    const { context } = createTestHost(plugin, manifest, { http: () => ({ json: 1 }) });
    await expect(context.system.info()).rejects.toThrow("system");
    await expect(context.http.fetch("https://evil.example")).rejects.toThrow("evil.example");
    await expect(context.http.fetch("http://itunes.apple.com")).rejects.toThrow();
    expect((await context.http.fetch("http://nas.local/x")).json()).toBe(1);
  });

  it("shows the window of the programs in the manifest", async () => {
    const reader = {
      ...manifest,
      engines: { xrpc: ">=1.1.0" },
      permissions: { accessibility: ["rekordbox"] },
    };
    const { context, state } = createTestHost(plugin, reader);
    const { accessibility } = context;
    expect(await accessibility.read("rekordbox")).toEqual({ state: "closed", elements: [] });
    state.screen = { state: "ready", elements: [{ name: "One" }, { name: "Two" }] };
    const [, two] = (await accessibility.read("rekordbox")).elements;
    expect((await accessibility.refresh("rekordbox", [two?.id ?? 0])).elements).toEqual([two]);
    const { context: other } = createTestHost(plugin, manifest);
    await expect(other.accessibility.read("rekordbox")).rejects.toThrow("rekordbox");
  });

  it("shows the history of the programs in the manifest", async () => {
    const reader = {
      ...manifest,
      engines: { xrpc: ">=1.3.0" },
      permissions: { history: ["djay"] },
    };
    const { context, state } = createTestHost(plugin, reader);
    expect(await context.history.read("djay")).toEqual({
      state: "closed",
      playing: null,
      plays: [],
    });
    state.history = { state: "ready", plays: [{ title: "Two" }, { title: "One", deck: 1 }] };
    const { plays } = await context.history.read("djay");
    expect(plays.map(({ id, title, deck }) => [id, title, deck])).toEqual([
      ["2", "Two", null],
      ["1", "One", 1],
    ]);
    const { context: other } = createTestHost(plugin, manifest);
    await expect(other.history.read("djay")).rejects.toThrow("djay");
  });

  it("rejects variables that the manifest does not list", async () => {
    const host = createTestHost(
      definePlugin({ update: () => ({ variables: { typo: 1 } }) }),
      manifest,
    );
    await expect(host.update()).rejects.toThrow('"typo"');
  });
});

describe("playbackTimes", () => {
  it("has values only while playing", () => {
    const session = { positionMs: 1000, durationMs: 5000, measuredAt: 10_000 } as const;
    expect(playbackTimes({ ...session, state: "playing" })).toEqual({
      startedAt: 9000,
      endsAt: 14_000,
    });
    expect(playbackTimes({ ...session, state: "paused" }).startedAt).toBeNull();
  });
});

describe("findTrack", () => {
  const song = { title: "Nights (Remastered)", artist: "Frank Ocean", album: "Blonde" };
  const results = [
    { trackName: "Nights", artistName: "Someone Else", artworkUrl100: "https://x/100x100bb.jpg" },
    { trackName: "Nights", artistName: "Frank Ocean", artworkUrl100: "https://y/100x100bb.jpg" },
  ];

  it("picks the right artist, asks for a large cover and caches", async () => {
    const plugin = definePlugin({ update: () => null });
    const host = createTestHost(plugin, manifest, { http: () => ({ json: { results } }) });
    const track = await findTrack(host.context, song);
    expect(track.artwork).toBe("https://y/512x512bb.jpg");
    await findTrack(host.context, song);
    expect(host.requests).toHaveLength(1);
  });

  /** What Deezer answers for a remix that Apple's search does not list. */
  const remix = {
    title: "Vermissen (Nachtigaller Remix)",
    artist: "Juju, Henning May & Nachtigaller",
    album: "Vermissen (Nachtigaller Remix) - Single",
    durationMs: 163_000,
  };
  const data = [
    ["Vermissen", "Vermissen", 161, "original"],
    ["Vermissen (Nachtigaller Extended Remix)", "Vermissen (Nachtigaller Remix)", 240, "extended"],
    ["Vermissen (Nachtigaller Remix)", "Techno Deutsch", 163, "compilation"],
    ["Vermissen (Nachtigaller Remix)", "Vermissen (Nachtigaller Remix)", 163, "remix"],
  ].map(([title, album, duration, cover_big]) => ({
    title,
    duration,
    artist: { name: "Juju" },
    album: { title: album, cover_big },
  }));
  const setUp = (http: (url: string) => TestResponse) =>
    createTestHost(definePlugin({ update: () => null }), manifest, {
      http: ({ url }) => http(url),
    });
  const isApple = (url: string) => url.includes("itunes");

  it("asks Deezer for a song that Apple does not list", async () => {
    const host = setUp((url) => ({ json: isApple(url) ? { results: [] } : { data } }));
    const track = await findTrack(host.context, remix);
    expect(track).toMatchObject({ artwork: "remix", url: null });
    await findTrack(host.context, remix);
    expect(host.requests).toHaveLength(2);
    expect((await findTrack(host.context, { ...remix, title: "Vermissen" })).artwork).toBe(
      "original",
    );
  });

  it("shows no cover rather than that of another version", async () => {
    const instrumental = {
      trackName: "Vermissen (Instrumental)",
      artistName: "Juju",
      artworkUrl100: "wrong",
    };
    const host = setUp((url) => ({
      json: isApple(url) ? { results: [instrumental] } : { data: data.slice(0, 2) },
    }));
    expect((await findTrack(host.context, remix)).artwork).toBeNull();
  });

  it("asks again a day after nothing was found, and soon after a failure", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    let up = true;
    const host = setUp(() => (up ? { json: { results: [], data: [] } } : { status: 503 }));
    const later = async (ms: number) => {
      vi.advanceTimersByTime(ms);
      const before = host.requests.length;
      await findTrack(host.context, song);
      return host.requests.length - before;
    };
    expect(await later(0)).toBe(2);
    expect(await later(60 * 60_000)).toBe(0);
    up = false;
    expect(await later(24 * 60 * 60_000)).toBe(2);
    expect(await later(5_000)).toBe(0);
    expect(await later(60_000)).toBe(2);
    expect(host.logs[0]).toContain("Cover lookup failed");
    vi.useRealTimers();
  });

  it("ignores empty answers that an earlier version kept for ever", async () => {
    const host = setUp((url) => ({ json: isApple(url) ? { results } : { data: [] } }));
    const id = "us|frankocean|nights||blonde";
    host.state.storage.tracks = { [id]: { artwork: null, url: null, artistUrl: null } };
    expect((await findTrack(host.context, song)).artwork).toBe("https://y/512x512bb.jpg");
  });
});

describe("project", () => {
  let folder: string;
  const write = async (files: Record<string, string>) => {
    for (const [name, content] of Object.entries(files)) {
      await mkdir(dirname(join(folder, name)), { recursive: true });
      await writeFile(join(folder, name), content);
    }
  };
  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), "xrpc-sdk-"));
  });
  afterEach(() => rm(folder, { recursive: true }));

  it("builds and packs the starter reproducibly", async () => {
    await write(starterFiles("com.example.starter", "Starter"));
    // The starter imports the SDK by name, which only resolves once it is installed.
    const source = await readFile(join(folder, "src/index.ts"), "utf8");
    const sdk = JSON.stringify(join(import.meta.dirname, "../src/index.ts"));
    await write({ "src/index.ts": source.replace('"@xrpc/sdk"', sdk) });
    const project = await loadProject(folder);
    const files = await buildProject(project);
    const first = packFiles(project.manifest, files);
    expect(first.file).toBe("com.example.starter-0.1.0.xrpcplugin");
    expect(packFiles(project.manifest, files).sha256).toBe(first.sha256);
    expect(Object.keys(unzipSync(first.bytes))).toEqual([
      "README.md",
      "icon.svg",
      "main.js",
      "plugin.json",
    ]);
  });

  it("reports unknown variables and broken templates", async () => {
    const presence = { type: "playing", details: "{nope}", state: "{title" };
    await write({ "plugin.json": JSON.stringify({ ...manifest, presence }), "icon.svg": "<svg/>" });
    const error = await loadProject(folder).catch((error: unknown) => error);
    expect(error).toBeInstanceOf(PluginError);
    expect((error as PluginError).problems).toEqual([
      'presence.details: "nope" is not listed in variables',
      'presence.state: Missing "}"',
    ]);
  });
});

describe("titles", () => {
  it.each([
    ["Night Tram (Original Mix)", "Night Tram"],
    ["Night Tram (Intro Dirty)", "Night Tram"],
    ["Night Tram [Extended Mix]", "Night Tram"],
    ["Night Tram - Radio Edit", "Night Tram"],
    ["Night Tram (Tall Pines Remix)", "Night Tram (Tall Pines Remix)"],
    ["Night Tram (feat. Juno Bay) (Extended)", "Night Tram (feat. Juno Bay)"],
    ["Night Tram (Club Edit)", "Night Tram (Club Edit)"],
    ["(Intro)", "(Intro)"],
  ])("shortens %s", (title, short) => {
    expect(cleanTitle(title)).toBe(short);
  });

  it("splits file names", () => {
    expect(splitTitle("Odd Weather - Night Tram", "")).toEqual({
      title: "Night Tram",
      artist: "Odd Weather",
    });
    expect(splitTitle("Night - Tram", "Odd Weather").title).toBe("Night - Tram");
  });
});

describe("keys", () => {
  it.each([
    ["8A", "camelot", "8A"],
    ["8A", "openkey", "1m"],
    ["8A", "musical", "Am"],
    ["1m", "camelot", "8A"],
    ["Am", "camelot", "8A"],
    ["C", "camelot", "8B"],
    ["F#m", "camelot", "11A"],
    ["Gbm", "openkey", "4m"],
    ["12B", "musical", "E"],
    ["8A", "shown", "8A"],
    ["All", "camelot", "All"],
  ] as const)("writes %s as %s", (key, notation, text) => {
    expect(writeKey(key, notation)).toBe(text);
  });
});
