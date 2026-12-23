import { createTestHost, type TestResponse } from "@xrpc/sdk/testing";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import manifest from "../plugin.json";
import plugin, { episodeCode } from "../src/index";
import { baseUrl } from "../src/server";

const NOW = 1_790_000_000_000;
beforeEach(() => vi.useFakeTimers({ now: NOW }));
afterEach(() => vi.useRealTimers());

const common = {
  sessionKey: "7",
  User: { id: "1", title: "NightOwl", thumb: "https://plex.tv/users/x/avatar" },
  Player: { title: "Living room", product: "Plex for LG", state: "playing" },
  viewOffset: 60_000,
};
const film = {
  ...common,
  type: "movie",
  ratingKey: "10",
  title: "Arrival",
  year: 2016,
  contentRating: "PG-13",
  duration: 6_960_000,
  Genre: [{ tag: "Drama" }, { tag: "Science Fiction" }, { tag: "Mystery" }],
  librarySectionTitle: "Films",
  thumb: "/library/metadata/10/thumb/1",
};
const episode = {
  ...common,
  type: "episode",
  ratingKey: "20",
  title: "Home",
  grandparentTitle: "The Expanse",
  parentTitle: "Season 2",
  parentIndex: "2",
  index: "5",
  duration: "2580000",
  librarySectionTitle: "TV shows",
};
const song = {
  ...common,
  type: "track",
  ratingKey: "30",
  title: "Nights",
  grandparentTitle: "Frank Ocean",
  parentTitle: "Blonde",
  duration: 307_000,
};
const paused = { Player: { ...common.Player, state: "paused" } };

const host = (answer: object[] | (() => TestResponse), settings: Record<string, unknown> = {}) =>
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
      return typeof answer === "function"
        ? answer()
        : { json: { MediaContainer: { size: answer.length, Metadata: answer } } };
    },
    settings: {
      server: "http://192.168.1.10:32400",
      token: "tok123",
      username: "nightowl",
      ...settings,
    },
  });

it("shows a film with progress and without a cover", async () => {
  const plex = host([film]);
  const presence = await plex.render();
  expect(presence).toEqual({
    type: "watching",
    name: "Plex",
    statusDisplay: "details",
    details: "Arrival (2016)",
    state: "Drama, Science Fiction",
    start: NOW - 60_000,
    end: NOW + 6_900_000,
    buttons: [],
  });
  expect(JSON.stringify(await plex.update())).not.toMatch(/tok123|192\.168/);
  expect(plex.requests[0]).toMatchObject({
    url: "http://192.168.1.10:32400/status/sessions",
    headers: { accept: "application/json", "x-plex-token": "tok123" },
  });
});

it("shows an episode and a song", async () => {
  expect(await host([episode]).render()).toMatchObject({
    details: "The Expanse",
    state: "S02E05 · Home",
    end: NOW + 2_520_000,
  });
  expect(await host([song]).render()).toMatchObject({
    type: "listening",
    details: "Nights",
    state: "Frank Ocean",
    largeImage: "https://is1-ssl.mzstatic.com/512x512bb.jpg",
    largeText: "Blonde",
  });
  const guest = await host([{ ...song, originalTitle: "Frank Ocean, André 3000" }]).render();
  expect(guest?.state).toBe("Frank Ocean, André 3000");
});

it("shows live TV without an end", async () => {
  const presence = await host([{ ...episode, live: "1" }]).render();
  expect(presence).toMatchObject({ details: "The Expanse", state: "Home" });
  expect(presence?.start).toBeUndefined();
});

it("shows only the user's own sessions, chosen kinds and open libraries", async () => {
  expect(await host([{ ...film, User: { title: "guest" } }]).render()).toBeNull();
  expect(await host([{ ...film, User: undefined }]).render()).toBeNull();
  expect(await host([film], { content: ["music"] }).render()).toBeNull();
  expect(await host([film], { hiddenLibraries: ["", " films "] }).render()).toBeNull();
  expect(await host([{ ...film, type: "clip" }]).render()).toBeNull();
  expect(await host([{ ...film, type: "photo" }], { content: ["video"] }).render()).toBeNull();
  expect(await host([]).render()).toBeNull();
});

it("shows paused media only when asked to", async () => {
  expect(await host([{ ...film, ...paused }]).render()).toBeNull();
  const presence = await host([{ ...film, ...paused }], { showPaused: true }).render();
  expect(presence?.state).toBe("Drama, Science Fiction (paused)");
  expect(presence?.start).toBeUndefined();
});

it("keeps the start steady while reports are late, and follows jumps", async () => {
  let viewOffset = 60_000;
  const plex = host(() => ({ json: { MediaContainer: { Metadata: [{ ...film, viewOffset }] } } }));
  const start = async () => (await plex.render())?.start;
  expect(await start()).toBe(NOW - 60_000);
  vi.advanceTimersByTime(10_000);
  expect(await start()).toBe(NOW - 60_000);
  viewOffset = 600_000;
  expect(await start()).toBe(NOW + 10_000 - 600_000);
  viewOffset = 30_000;
  expect(await start()).toBe(NOW + 10_000 - 30_000);
});

it("explains a wrong token and a wrong address", async () => {
  await expect(host(() => ({ status: 401 })).render()).rejects.toThrow("token");
  await expect(host(() => ({ status: 404 })).render()).rejects.toThrow(
    "No Plex server found at http://192.168.1.10:32400",
  );
});

it("waits for a server that worked before", async () => {
  let online = true;
  const plex = host(() => (online ? { json: { MediaContainer: { size: 0 } } } : { status: 503 }));
  expect(await plex.render()).toBeNull();
  online = false;
  expect(await plex.render()).toBeNull();
  expect(plex.logs[0]).toContain("status 503");
});

it("reads addresses and writes episode codes", () => {
  expect(baseUrl("nas:32400/web/index.html#!/")).toBe("http://nas:32400");
  expect(episodeCode(1, 12)).toBe("S01E12");
  expect(episodeCode(null, 3)).toBe("E03");
});
