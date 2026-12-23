import { createTestHost, type TestHostOptions } from "@xrpc/sdk/testing";
import { expect, it } from "vitest";
import manifest from "../plugin.json";
import plugin, { splitArtist } from "../src/index";

const song = {
  app: "AppleInc.AppleMusicWin_nzyj5cx40ttqa!App",
  title: "Nights",
  artist: "Frank Ocean — Blonde",
  positionMs: 10_000,
  durationMs: 307_000,
  measuredAt: 1_000_000,
};

const host = (options: TestHostOptions = {}) =>
  createTestHost(plugin, manifest, {
    media: [song],
    http: () => ({
      json: {
        results: [
          {
            trackName: "Nights",
            artistName: "Frank Ocean",
            collectionName: "Blonde",
            artworkUrl100: "https://is1-ssl.mzstatic.com/100x100bb.jpg",
            trackViewUrl: "https://music.apple.com/us/song/1",
            artistViewUrl: "https://music.apple.com/us/artist/2",
          },
        ],
      },
    }),
    ...options,
  });

it("shows the song with cover, links and progress", async () => {
  expect(await host().render()).toEqual({
    type: "listening",
    name: "Apple Music",
    statusDisplay: "state",
    details: "Nights",
    detailsUrl: "https://music.apple.com/us/song/1",
    state: "Frank Ocean",
    stateUrl: "https://music.apple.com/us/artist/2",
    largeImage: "https://is1-ssl.mzstatic.com/512x512bb.jpg",
    largeText: "Blonde",
    start: 990_000,
    end: 1_297_000,
    buttons: [],
  });
});

it("ignores other players", async () => {
  expect(await host({ media: [{ ...song, app: "Spotify.exe" }] }).render()).toBeNull();
  expect(await host({ media: [] }).render()).toBeNull();
});

it("shows paused songs only when asked to, without progress", async () => {
  const media = [{ ...song, state: "paused" as const }];
  expect(await host({ media }).render()).toBeNull();
  const presence = await host({ media, settings: { showPaused: true } }).render();
  expect(presence?.state).toBe("Frank Ocean (paused)");
  expect(presence?.start).toBeUndefined();
});

it("sends nothing when the lookup is off", async () => {
  const offline = host({ settings: { lookup: false } });
  expect((await offline.render())?.details).toBe("Nights");
  expect(offline.requests).toEqual([]);
});

it("splits artist and album of the Windows app", () => {
  expect(splitArtist("AC — DC — Live", "")).toEqual({ artist: "AC — DC", album: "Live" });
  expect(splitArtist("A — B", "C")).toEqual({ artist: "A — B", album: "C" });
  expect(splitArtist("A", "")).toEqual({ artist: "A", album: "" });
});
