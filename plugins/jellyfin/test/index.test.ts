import { createTestHost, type TestHostOptions, type TestResponse } from "@xrpc/sdk/testing";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import manifest from "../plugin.json";
import plugin, { episodeCode } from "../src/index";
import { baseUrl } from "../src/server";

const NOW = 1_790_000_000_000;
beforeEach(() => vi.useFakeTimers({ now: NOW }));
afterEach(() => vi.useRealTimers());

const film = {
  Id: "f1",
  Name: "Arrival",
  Type: "Movie",
  MediaType: "Video",
  RunTimeTicks: 69_600_000_000,
  ProductionYear: 2016,
  Genres: ["Drama", "Science Fiction", "Mystery"],
  OfficialRating: "PG-13",
  ProviderIds: { Tmdb: "329865", Imdb: "tt2543164" },
  ImageTags: { Primary: "tagF" },
};
const episode = {
  Id: "e1",
  Name: "Home",
  Type: "Episode",
  MediaType: "Video",
  RunTimeTicks: 25_800_000_000,
  SeriesName: "The Expanse",
  SeriesId: "s1",
  SeriesPrimaryImageTag: "tagS",
  ParentIndexNumber: 2,
  IndexNumber: 5,
  ImageTags: { Primary: "tagE" },
};
const song = {
  Id: "a1",
  Name: "Nights",
  Type: "Audio",
  MediaType: "Audio",
  RunTimeTicks: 3_070_000_000,
  Artists: ["Frank Ocean"],
  Album: "Blonde",
};
const session = (item: object, changes: object = {}) => ({
  UserName: "NightOwl",
  Client: "Android TV",
  DeviceName: "Living room",
  NowPlayingItem: item,
  PlayState: { PositionTicks: 600_000_000, IsPaused: false },
  ...changes,
});
const paused = { PlayState: { PositionTicks: 600_000_000, IsPaused: true } };

const host = (
  answer: object[] | (() => TestResponse),
  settings: Record<string, unknown> = {},
  options: TestHostOptions = {},
) =>
  createTestHost(plugin, manifest, {
    http: ({ url }) => {
      if (url.includes("itunes")) {
        return {
          json: {
            results: [
              {
                trackName: "Nights",
                artistName: "Frank Ocean",
                artworkUrl100: "https://is1-ssl.mzstatic.com/100x100bb.jpg",
              },
            ],
          },
        };
      }
      return typeof answer === "function" ? answer() : { json: answer };
    },
    ...options,
    settings: { server: "nas.local:8096", apiKey: "key123", username: "nightowl", ...settings },
  });

it("shows a film with progress", async () => {
  const jellyfin = host([session(film)]);
  expect(await jellyfin.render()).toEqual({
    type: "watching",
    name: "Jellyfin",
    statusDisplay: "details",
    details: "Arrival (2016)",
    detailsUrl: "https://www.imdb.com/title/tt2543164/",
    state: "Drama, Science Fiction",
    start: NOW - 60_000,
    end: NOW - 60_000 + 6_960_000,
    buttons: [],
  });
  expect(jellyfin.requests).toMatchObject([
    {
      url: "http://nas.local:8096/Sessions",
      headers: { authorization: 'MediaBrowser Token="key123"' },
    },
  ]);
});

it("shows an episode and a song", async () => {
  const series = await host([session(episode)]).render();
  expect(series).toMatchObject({ details: "The Expanse", state: "S02E05 · Home" });
  expect(await host([session(song)]).render()).toMatchObject({
    type: "listening",
    details: "Nights",
    state: "Frank Ocean",
    largeImage: "https://is1-ssl.mzstatic.com/512x512bb.jpg",
    largeText: "Blonde",
  });
});

it("shows live TV without an end", async () => {
  const channel = { Id: "c", Name: "ZDF", Type: "TvChannel", CurrentProgram: { Name: "heute" } };
  const presence = await host([session(channel)]).render();
  expect(presence).toMatchObject({ details: "ZDF", state: "heute" });
  expect(presence?.start).toBeUndefined();
});

it("shows only the user's own sessions and chosen kinds", async () => {
  expect(await host([session(film, { UserName: "guest" })]).render()).toBeNull();
  expect(await host([session(film)], { content: ["music"] }).render()).toBeNull();
  expect(await host([session({ ...film, Type: "Video" })]).render()).toBeNull();
  expect(await host([{ UserName: "NightOwl" }]).render()).toBeNull();
});

it("prefers what plays over what is paused", async () => {
  const both = [session(film, paused), session(episode)];
  expect((await host(both, { showPaused: true }).render())?.details).toBe("The Expanse");
  expect(await host([session(film, paused)]).render()).toBeNull();
  const presence = await host([session(film, paused)], { showPaused: true }).render();
  expect(presence?.state).toBe("Drama, Science Fiction (paused)");
  expect(presence?.start).toBeUndefined();
});

it("uses covers of the server only if it is public and has https", async () => {
  const image = async (settings: Record<string, unknown>, item: object = film) =>
    (await host([session(item)], settings).render())?.largeImage;
  expect(await image({ server: "https://media.example.com" })).toBeUndefined();
  expect(await image({ serverIsPublic: true })).toBeUndefined();
  expect(await image({ serverIsPublic: true, server: "https://media.example.com/" })).toBe(
    "https://media.example.com/Items/f1/Images/Primary?maxWidth=512&tag=tagF",
  );
  const elsewhere = { serverIsPublic: true, publicAddress: "https://example.com/jellyfin" };
  const url = await image(elsewhere, episode);
  expect(url).toBe("https://example.com/jellyfin/Items/s1/Images/Primary?maxWidth=512&tag=tagS");
  expect(url).not.toContain("key123");
});

it("explains a wrong key and a wrong address", async () => {
  await expect(host(() => ({ status: 401 })).render()).rejects.toThrow("API key");
  await expect(host(() => ({ status: 404 })).render()).rejects.toThrow(
    "No Jellyfin server found at http://nas.local:8096",
  );
  await expect(host(() => ({ text: "<html>" })).render()).rejects.toThrow("not the expected data");
});

it("waits for a server that worked before", async () => {
  let online = true;
  const jellyfin = host(() => {
    if (!online) throw new Error("connection refused");
    return { json: [session(film)] };
  });
  await jellyfin.render();
  online = false;
  expect(await jellyfin.render()).toBeNull();
  expect(jellyfin.logs[0]).toContain("connection refused");
  jellyfin.state.settings = { ...jellyfin.state.settings, server: "other.local" };
  await expect(jellyfin.render()).rejects.toThrow("http://other.local");
});

it("reads addresses the way people type them", () => {
  expect(baseUrl(" nas:8096/ ")).toBe("http://nas:8096");
  expect(baseUrl("https://example.com/jellyfin/web/#/home.html")).toBe(
    "https://example.com/jellyfin",
  );
  expect(baseUrl("HTTP://nas:8096/web/index.html")).toBe("HTTP://nas:8096");
});

it("writes episode codes", () => {
  expect(episodeCode(1, 12)).toBe("S01E12");
  expect(episodeCode(null, 3)).toBe("E03");
  expect(episodeCode(1, null)).toBeNull();
});
