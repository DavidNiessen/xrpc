import { createTestHost, type TestHostOptions, type TestResponse } from "@xrpc/sdk/testing";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import manifest from "../plugin.json";
import plugin, { ago, cover, playsText } from "../src/index";

const NOW = 1_790_000_000_000;
beforeEach(() => vi.useFakeTimers({ now: NOW }));
afterEach(() => vi.useRealTimers());

const image = (hash: string) => [
  { size: "small", "#text": `https://lastfm.freetls.fastly.net/i/u/34s/${hash}.png` },
  { size: "extralarge", "#text": `https://lastfm.freetls.fastly.net/i/u/300x300/${hash}.png` },
];
const track = {
  name: "Pink + White",
  url: "https://www.last.fm/music/Frank+Ocean/_/Pink+%2B+White",
  artist: { name: "Frank Ocean", url: "https://www.last.fm/music/Frank+Ocean", mbid: "" },
  album: { "#text": "Blonde", mbid: "" },
  image: image("abc"),
  loved: "1",
  "@attr": { nowplaying: "true" },
};
const { "@attr": _, ...played } = {
  ...track,
  date: { uts: String(NOW / 1000 - 720), "#text": "" },
};
const recent = (song: object, user = "NightOwl"): TestResponse => ({
  json: { recenttracks: { track: [song], "@attr": { user } } },
});

const host = (
  answer: TestResponse | (() => TestResponse) = recent(track),
  options: TestHostOptions = {},
) =>
  createTestHost(plugin, manifest, {
    http: ({ url, query }) => {
      if (url.includes("itunes")) {
        return {
          json: {
            results: [
              {
                trackName: "Pink + White",
                artistName: "Frank Ocean",
                artworkUrl100: "https://is1-ssl.mzstatic.com/100x100bb.jpg",
              },
            ],
          },
        };
      }
      if (query?.method === "track.getinfo") return { json: { track: { userplaycount: "1042" } } };
      return typeof answer === "function" ? answer() : answer;
    },
    ...options,
    settings: { username: "nightowl", apiKey: "k", ...options.settings },
  });

it("shows the current song with plays, heart and timer", async () => {
  expect(await host().render()).toEqual({
    type: "listening",
    name: "Last.fm",
    statusDisplay: "state",
    details: "Pink + White ♥",
    detailsUrl: "https://www.last.fm/music/Frank+Ocean/_/Pink+%2B+White",
    state: "Frank Ocean",
    stateUrl: "https://www.last.fm/music/Frank+Ocean",
    largeImage: "https://lastfm.freetls.fastly.net/i/u/300x300/abc.png",
    largeText: "Blonde · 1,042 plays",
    start: NOW,
    buttons: [],
  });
});

it("asks for the play count once per song and keeps the timer", async () => {
  const same = host();
  await same.render();
  vi.advanceTimersByTime(10_000);
  expect((await same.render())?.start).toBe(NOW);
  expect(same.requests.map((request) => request.query?.method)).toEqual([
    "user.getrecenttracks",
    "track.getinfo",
    "user.getrecenttracks",
  ]);
});

it("replaces the placeholder cover", async () => {
  const star = { ...track, image: image("2a96cbd8b46e442fc41c2b86b821562f") };
  expect((await host(recent(star)).render())?.largeImage).toContain("512x512bb");
  const offline = await host(recent(star), { settings: { lookup: false } }).render();
  expect(offline?.largeImage).toBeUndefined();
  expect(cover([])).toBeNull();
});

it("shows the last song only when asked to and not too old", async () => {
  expect(await host(recent(played)).render()).toBeNull();
  const presence = await host(recent(played), { settings: { showLast: true } }).render();
  expect(presence?.state).toBe("Frank Ocean (12 minutes ago)");
  expect(presence?.start).toBeUndefined();
  const old = { ...played, date: { uts: String(NOW / 1000 - 7 * 3600) } };
  expect(await host(recent(old), { settings: { showLast: true } }).render()).toBeNull();
});

it("does not show the songs of somebody else", async () => {
  const wrong = host(recent(track, "stranger"));
  expect(await wrong.render()).toBeNull();
  expect(wrong.requests).toHaveLength(2);
});

it.each([
  [403, 10, "does not accept the API key"],
  [404, 6, 'does not know a user called "nightowl"'],
  [403, 17, "hides what you listen to"],
  [403, 26, "suspended"],
])("explains status %i with error %i", async (status, error, message) => {
  await expect(host({ status, json: { error, message: "x" } }).render()).rejects.toThrow(message);
});

it("waits out outages", async () => {
  const down = host({ status: 502, text: "<html>" });
  expect(await down.render()).toBeNull();
  expect(down.logs[0]).toContain("status 502");
  expect(await host({ json: { error: 29, message: "Rate limit" } }).render()).toBeNull();
  const broken = host(() => {
    throw new Error("offline");
  });
  expect(await broken.render()).toBeNull();
});

it("handles an account without scrobbles", async () => {
  const empty = { json: { recenttracks: { track: [], "@attr": { user: "nightowl" } } } };
  expect(await host(empty).render()).toBeNull();
});

it("words age and plays", () => {
  expect(playsText(1)).toBe("1 play");
  expect(playsText(1_234_567)).toBe("1,234,567 plays");
  expect(ago(1000)).toBe("1 minute ago");
  expect(ago(3_600_000)).toBe("1 hour ago");
  expect(ago(7_300_000)).toBe("2 hours ago");
});
