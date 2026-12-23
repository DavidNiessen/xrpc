import { createTestHost, type TestResponse } from "@xrpc/sdk/testing";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import manifest from "../plugin.json";
import plugin, { basicAuth } from "../src/index";

const NOW = 1_790_000_000_000;
beforeEach(() => vi.useFakeTimers({ now: NOW }));
afterEach(() => vi.useRealTimers());

const status = (meta: object, changes: object = {}): TestResponse => ({
  json: {
    apiversion: 3,
    state: "playing",
    time: 60,
    length: 2580,
    position: 0.023,
    rate: 1,
    aspectratio: "default",
    information: { category: { meta, "Stream 0": { Type: "Video" } } },
    ...changes,
  },
});
const episode = { filename: "The.Expanse.S02E05.Home.1080p.BluRay.x265.mkv" };
const song = {
  filename: "03 - nights.flac",
  title: "Nights",
  artist: "Frank Ocean",
  album: "Blonde",
};

const host = (
  answer: TestResponse | (() => TestResponse),
  settings: Record<string, unknown> = {},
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
      return typeof answer === "function" ? answer() : answer;
    },
    settings: { password: "vlc", ...settings },
  });

it("shows an episode with progress", async () => {
  const vlc = host(status(episode));
  expect(await vlc.render()).toEqual({
    type: "watching",
    name: "VLC",
    statusDisplay: "details",
    details: "The Expanse",
    state: "S02E05 · Home",
    start: NOW - 60_000,
    end: NOW + 2_520_000,
    buttons: [],
  });
  expect(vlc.requests).toEqual([
    {
      url: "http://localhost:8080/requests/status.json",
      headers: { authorization: "Basic OnZsYw==" },
    },
  ]);
});

it("shows a film and ignores its embedded advertising", async () => {
  const film = { filename: "Arrival.2016.1080p.mkv", title: "Arrival - www.example.com" };
  expect(await host(status(film)).render()).toMatchObject({ details: "Arrival", state: "2016" });
});

it("prefers the tags of a series", async () => {
  const tagged = {
    filename: "e5.mkv",
    title: "Home",
    show_name: "The Expanse",
    season: "2",
    episode: "5",
  };
  const presence = await host(status(tagged)).render();
  expect(presence).toMatchObject({ details: "The Expanse", state: "S02E05 · Home" });
});

it("shows a song with its cover", async () => {
  const vlc = host(status(song, { aspectratio: undefined }));
  expect(await vlc.render()).toMatchObject({
    type: "listening",
    details: "Nights",
    state: "Frank Ocean",
    largeImage: "https://is1-ssl.mzstatic.com/512x512bb.jpg",
    largeText: "Blonde",
  });
  const offline = host(status(song), { lookup: false });
  await offline.render();
  expect(offline.requests).toHaveLength(1);
});

it("shows streams by title and without an end", async () => {
  const video = await host(
    status({ filename: "watch?v=abc", title: "How bridges are built" }, { length: 0 }),
  ).render();
  expect(video).toMatchObject({ type: "watching", details: "How bridges are built" });
  expect(video?.end).toBeUndefined();
  const radio = await host(
    status(
      { filename: "live", title: "Radio Paradise", now_playing: "M83 - Midnight City" },
      { length: -1, aspectratio: undefined },
    ),
  ).render();
  expect(radio).toMatchObject({ type: "listening", details: "M83 - Midnight City" });
});

it("follows the playback speed", async () => {
  const presence = await host(status(episode, { rate: 2 })).render();
  expect(presence?.start).toBe(NOW - 30_000);
  expect(presence?.end).toBe(NOW + 1_260_000);
});

it("shows paused media only when asked to", async () => {
  const paused = status(episode, { state: "paused" });
  expect(await host(paused).render()).toBeNull();
  const presence = await host(paused, { showPaused: true }).render();
  expect(presence?.state).toBe("S02E05 · Home (paused)");
  expect(presence?.start).toBeUndefined();
});

it("keeps hidden files private", async () => {
  expect(await host(status(episode), { hidden: ["", "EXPANSE"] }).render()).toBeNull();
  expect(await host(status(episode), { hidden: [" "] }).render()).not.toBeNull();
});

it("is inactive while VLC is stopped or closed", async () => {
  expect(await host({ json: { state: "stopped", time: 0, length: 0 } }).render()).toBeNull();
  const closed = host(() => {
    throw new Error("connection refused");
  });
  expect(await closed.render()).toBeNull();
  expect(await host({ text: "<html>" }).render()).toBeNull();
});

it("explains a wrong password and encodes special characters", async () => {
  await expect(host({ status: 401 }).render()).rejects.toThrow("does not accept the password");
  expect(basicAuth("pä€")).toBe("Basic OnDDpOKCrA==");
});
