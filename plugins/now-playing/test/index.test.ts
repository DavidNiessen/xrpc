import type { MediaSession } from "@xrpc/sdk";
import { createTestHost, type TestHostOptions } from "@xrpc/sdk/testing";
import { expect, it } from "vitest";
import manifest from "../plugin.json";
import plugin, { cleanArtist, cleanTitle, isBrowser } from "../src/index";

const tidal = {
  app: "com.squirrel.TIDAL.TIDAL",
  appName: "TIDAL",
  title: "Redbone",
  artist: "Childish Gambino",
  album: "Awaken, My Love!",
  positionMs: 5_000,
  durationMs: 327_000,
  measuredAt: 1_000_000,
} satisfies Partial<MediaSession>;
const chrome = {
  app: "Chrome",
  appName: "Google Chrome",
  title: "How bridges are built",
  artist: "Practical Engineering",
} satisfies Partial<MediaSession>;
const paused = { state: "paused" } as const;

const host = (options: TestHostOptions = {}) =>
  createTestHost(plugin, manifest, {
    media: [tidal],
    http: () => ({
      json: {
        results: [
          {
            trackName: "Redbone",
            artistName: "Childish Gambino",
            artworkUrl100: "https://is1-ssl.mzstatic.com/100x100bb.jpg",
            trackViewUrl: "https://music.apple.com/us/song/1",
          },
        ],
      },
    }),
    ...options,
  });

it("shows the song with player, cover and progress", async () => {
  expect(await host().render()).toEqual({
    type: "listening",
    name: "TIDAL",
    statusDisplay: "details",
    details: "Redbone",
    detailsUrl: "https://music.apple.com/us/song/1",
    state: "Childish Gambino",
    largeImage: "https://is1-ssl.mzstatic.com/512x512bb.jpg",
    largeText: "Awaken, My Love!",
    start: 995_000,
    end: 1_322_000,
    buttons: [],
  });
});

it("ignores browsers unless told otherwise", async () => {
  const media = [{ ...chrome, current: true }, tidal];
  expect((await host({ media }).render())?.details).toBe("Redbone");
  expect(await host({ media: [chrome] }).render()).toBeNull();
  const settings = { ignoreBrowsers: false };
  expect((await host({ media, settings }).render())?.details).toBe("How bridges are built");
});

it("follows the allow list, its order and the block list", async () => {
  const media = [
    { ...tidal, app: "foobar2000.exe", appName: "foobar2000", title: "A song" },
    tidal,
  ];
  const title = async (settings: Record<string, unknown>) =>
    (await host({ media, settings }).render())?.details;
  expect(await title({})).toBe("A song");
  expect(await title({ allow: ["Tidal", "foobar"] })).toBe("Redbone");
  expect(await title({ allow: ["winamp"] })).toBeUndefined();
  expect(await title({ allow: [" "] })).toBe("A song");
  expect(await title({ block: ["FOOBAR"] })).toBe("Redbone");
});

it("prefers a playing session and shows paused ones only when asked to", async () => {
  const media = [{ ...tidal, ...paused, title: "Old song" }, tidal];
  expect((await host({ media }).render())?.details).toBe("Redbone");
  expect(await host({ media: [{ ...tidal, ...paused }] }).render()).toBeNull();
  const presence = await host({
    media: [{ ...tidal, ...paused }],
    settings: { showPaused: true },
  }).render();
  expect(presence?.state).toBe("Childish Gambino (paused)");
  expect(presence?.start).toBeUndefined();
});

it("picks listening or watching", async () => {
  const video = { app: "vlc", appName: "VLC", title: "holiday.mp4", artist: "" };
  const type = async (activity: string, session: Partial<MediaSession>) =>
    (await host({ media: [session], settings: { activity } }).render())?.type;
  expect(await type("auto", tidal)).toBe("listening");
  expect(await type("auto", video)).toBe("watching");
  expect(await type("watching", tidal)).toBe("watching");
  expect(await type("listening", video)).toBe("listening");
});

it("can hide the player and stay offline", async () => {
  const quiet = host({ settings: { showPlayer: false, lookup: false } });
  expect((await quiet.render())?.name).toBe("Music");
  expect(quiet.requests).toEqual([]);
});

it("cleans up names from YouTube", () => {
  expect(cleanArtist("Childish Gambino - Topic")).toBe("Childish Gambino");
  expect(cleanArtist("ChildishGambinoVEVO")).toBe("ChildishGambino");
  expect(cleanArtist("Vevo")).toBe("Vevo");
  expect(cleanTitle("Adele - Hello (Official Music Video)", "Adele")).toBe("Hello");
  expect(cleanTitle("Song (Live)", "Adele")).toBe("Song (Live)");
  expect(cleanTitle("(Official Video)", "")).toBe("(Official Video)");
});

it("tells browsers from players", () => {
  const names = [
    "308046B0AF4A39CB",
    "MSEdge",
    "firefox",
    "opera.exe",
    "brave",
    "Chrome._crx_abc",
    "Arc",
  ];
  for (const app of names) expect(isBrowser({ app, appName: "" })).toBe(true);
  for (const app of ["Spotify.exe", "TIDAL", "com.apple.Music", "Search.exe", "operator"]) {
    expect(isBrowser({ app, appName: "" })).toBe(false);
  }
});
