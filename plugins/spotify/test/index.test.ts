import { createTestHost, type TestHostOptions } from "@xrpc/sdk/testing";
import { expect, it } from "vitest";
import manifest from "../plugin.json";
import plugin, { isAd } from "../src/index";

const song = {
  app: "Spotify.exe",
  title: "Midnight City",
  artist: "M83",
  album: "Hurry Up, We're Dreaming",
  positionMs: 10_000,
  durationMs: 243_000,
  measuredAt: 1_000_000,
};

const host = (options: TestHostOptions = {}) =>
  createTestHost(plugin, manifest, {
    media: [song],
    http: () => ({
      json: {
        results: [
          {
            trackName: "Midnight City",
            artistName: "M83",
            artworkUrl100: "https://is1-ssl.mzstatic.com/100x100bb.jpg",
            trackViewUrl: "https://music.apple.com/us/song/1",
          },
        ],
      },
    }),
    ...options,
  });

it("finds the cover on Windows and links to a Spotify search", async () => {
  expect(await host().render()).toEqual({
    type: "listening",
    name: "Spotify",
    statusDisplay: "state",
    details: "Midnight City",
    detailsUrl: "https://open.spotify.com/search/M83%20Midnight%20City",
    state: "M83",
    stateUrl: "https://open.spotify.com/search/M83/artists",
    largeImage: "https://is1-ssl.mzstatic.com/512x512bb.jpg",
    largeText: "Hurry Up, We're Dreaming",
    start: 990_000,
    end: 1_233_000,
    buttons: [],
  });
});

it("prefers the cover and link of the player", async () => {
  const linux = host({
    media: [
      {
        ...song,
        app: "spotify",
        artworkUrl: "https://i.scdn.co/image/abc",
        url: "https://open.spotify.com/track/1",
      },
    ],
  });
  const presence = await linux.render();
  expect(presence?.largeImage).toBe("https://i.scdn.co/image/abc");
  expect(presence?.detailsUrl).toBe("https://open.spotify.com/track/1");
  expect(linux.requests).toEqual([]);
});

it.each(["Spotify.exe", "SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify", "com.spotify.client"])(
  "recognises %s",
  async (app) => {
    expect((await host({ media: [{ ...song, app }] }).render())?.details).toBe("Midnight City");
  },
);

it("ignores other players and ads", async () => {
  expect(await host({ media: [{ ...song, app: "chrome.exe" }] }).render()).toBeNull();
  expect(await host({ media: [{ ...song, artist: "" }] }).render()).toBeNull();
  expect(isAd({ title: "Advertisement", artist: "Spotify", url: null })).toBe(true);
  expect(isAd({ title: "Spotify", artist: "Brand", url: null })).toBe(true);
  expect(isAd({ title: "New", artist: "Brand", url: "https://open.spotify.com/ad/1" })).toBe(true);
  expect(isAd(song as never)).toBe(false);
});

it("shows paused songs only when asked to, without progress", async () => {
  const media = [{ ...song, state: "paused" as const }];
  expect(await host({ media }).render()).toBeNull();
  const presence = await host({ media, settings: { showPaused: true } }).render();
  expect(presence?.state).toBe("M83 (paused)");
  expect(presence?.start).toBeUndefined();
});

it("sends and links nothing when both are off", async () => {
  const quiet = host({ settings: { lookup: false, links: false } });
  const presence = await quiet.render();
  expect(presence?.details).toBe("Midnight City");
  expect(presence?.detailsUrl).toBeUndefined();
  expect(presence?.stateUrl).toBeUndefined();
  expect(quiet.requests).toEqual([]);
});
