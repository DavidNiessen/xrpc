import type { Play } from "@xrpc/sdk";
import { createTestHost, type TestHostOptions } from "@xrpc/sdk/testing";
import { beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../plugin.json";

const MINUTE = 60_000;
const NOW = Date.UTC(2027, 0, 1, 22);

const play = (title: string, minutesAgo: number, rest: Partial<Play> = {}): Partial<Play> => ({
  title,
  artist: "Ines Holm",
  deck: 1,
  startedAt: NOW - minutesAgo * MINUTE,
  durationMs: 5 * MINUTE,
  ...rest,
});

async function start(plays: Partial<Play>[], options: TestHostOptions = {}) {
  // What the plugin remembers must not leak from one test into the next.
  vi.resetModules();
  const { default: plugin } = await import("../src/index");
  return createTestHost(plugin, manifest, { history: { state: "ready", plays }, ...options });
}

const quiet = { lookup: false };

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});

describe("djay Pro", () => {
  it("shows the track that was started last", async () => {
    const host = await start(
      [
        play("Low Tide (Original Mix)", 1, { deck: 2, bpm: 123.96, key: "F#m" }),
        play("Night Tram", 5, { artist: "Odd Weather" }),
      ],
      { settings: quiet },
    );
    expect(await host.render()).toMatchObject({
      type: "listening",
      name: "djay Pro",
      details: "Low Tide",
      state: "Ines Holm",
      largeText: "124 BPM · 11A · Deck 2",
      largeImage: expect.stringContaining("mzstatic.com"),
      start: NOW - MINUTE,
      end: NOW + 4 * MINUTE,
    });
    expect((await host.update())?.variables).toMatchObject({
      lastTitle: "Night Tram",
      lastArtist: "Odd Weather",
      trackNumber: 2,
      setStartedAt: NOW - 5 * MINUTE,
    });
    expect(host.requests).toEqual([]);
  });

  it("looks up cover and links", async () => {
    const host = await start([play("Low Tide (Extended Mix)", 1)], {
      http: () => ({
        json: {
          results: [
            {
              trackName: "Low Tide",
              artistName: "Ines Holm",
              artworkUrl100: "https://is1-ssl.mzstatic.com/a/100x100bb.jpg",
              trackViewUrl: "https://music.apple.com/us/album/1",
            },
          ],
        },
      }),
    });
    expect(await host.render()).toMatchObject({
      largeImage: "https://is1-ssl.mzstatic.com/a/512x512bb.jpg",
      detailsUrl: "https://music.apple.com/us/album/1",
    });
    expect(host.requests[0]?.query).toMatchObject({ term: "Ines Holm Low Tide" });
  });

  it("gives a transition some time", async () => {
    const first = play("Night Tram", 4);
    const host = await start([play("Low Tide", 0, { deck: 2 }), first], { settings: quiet });
    expect((await host.render())?.details).toBe("Night Tram");
    vi.setSystemTime(NOW + 9_000);
    expect((await host.render())?.details).toBe("Night Tram");
    vi.setSystemTime(NOW + 10_000);
    expect((await host.render())?.details).toBe("Low Tide");
  });

  it("does not wait when nothing else is on", async () => {
    const host = await start([play("Low Tide", 0)], { settings: quiet });
    expect((await host.render())?.details).toBe("Low Tide");
    // On the same deck, the new track has replaced the old one.
    host.state.history.plays = [play("Glass Harbour", 0), play("Low Tide", 1)];
    expect((await host.render())?.details).toBe("Glass Harbour");
  });

  it("ends with the track", async () => {
    // The long one is over as well, because the other came after it.
    const plays = [play("Low Tide", 3, { deck: 2 }), play("Long One", 6, { durationMs: 6e6 })];
    const host = await start(plays, { settings: quiet });
    expect((await host.render())?.details).toBe("Low Tide");
    vi.setSystemTime(NOW + 2.4 * MINUTE);
    expect((await host.render())?.details).toBe("Low Tide");
    vi.setSystemTime(NOW + 3 * MINUTE);
    expect(await host.render()).toBeNull();
  });

  it("steps aside while djay is paused, and goes on where it was", async () => {
    const host = await start([play("Low Tide", 1)], { settings: quiet });
    host.state.history.playing = true;
    expect((await host.render())?.end).toBe(NOW + 4 * MINUTE);
    host.state.history.playing = false;
    expect(await host.render()).toBeNull();
    vi.setSystemTime(NOW + 20 * MINUTE);
    expect(await host.render()).toBeNull();
    host.state.history.playing = true;
    expect(await host.render()).toMatchObject({
      details: "Low Tide",
      start: NOW + 19 * MINUTE,
      end: NOW + 24 * MINUTE,
    });
    // A restart of xrpc makes no difference.
    const again = await start([play("Low Tide", 1)], {
      settings: quiet,
      storage: host.state.storage,
      history: { ...host.state.history, playing: true },
    });
    expect((await again.render())?.end).toBe(NOW + 24 * MINUTE);
    // Older pauses do not move a track that started later.
    again.state.history.plays = [play("Glass Harbour", -20)];
    expect((await again.render())?.start).toBe(NOW + 20 * MINUTE);
  });

  it("can keep a paused track", async () => {
    const plays = [play("Low Tide", 1)];
    const host = await start(plays, {
      settings: { ...quiet, showPaused: true },
      history: { state: "ready", playing: false, plays },
    });
    const presence = await host.render();
    expect(presence?.details).toBe("Low Tide (paused)");
    expect(presence?.start).toBeFalsy();
  });

  it("does not take djay playing for the last track playing", async () => {
    // It may be one that only the headphones get, which djay does not write down.
    const host = await start([play("Low Tide", 900)], { settings: quiet });
    host.state.history.playing = true;
    expect(await host.render()).toBeNull();
  });

  it("works without a length, a tempo and a deck", async () => {
    const plays = [
      play("Odd Weather - Night Tram", 1, { artist: "", durationMs: null, deck: null }),
    ];
    const host = await start(plays, { settings: quiet });
    expect(await host.render()).toMatchObject({
      details: "Night Tram",
      state: "Odd Weather",
      start: NOW - MINUTE,
    });
    expect((await host.update())?.variables?.endsAt).toBeNull();
    vi.setSystemTime(NOW + 10 * MINUTE);
    expect(await host.render()).toBeNull();
  });

  it("keeps secrets", async () => {
    const plays = [
      play("Dubplate (White Label)", 1, { deck: 2 }),
      play("Night Tram", 3),
      play("White Label 2", 4, { deck: 2 }),
    ];
    const host = await start(plays, { settings: { ...quiet, hide: ["white label", " "] } });
    expect((await host.render())?.details).toBe("Night Tram");
    expect((await host.update())?.variables?.lastTitle).toBeUndefined();
    host.state.history.plays = plays.slice(0, 1);
    expect(await host.render()).toBeNull();
  });

  it("stays on one deck if that is wanted", async () => {
    const plays = [play("Low Tide", 1, { deck: 2 }), play("Night Tram", 3)];
    const host = await start(plays, { settings: { ...quiet, deck: "1" } });
    expect((await host.render())?.details).toBe("Night Tram");
    host.state.settings.deck = "3";
    expect(await host.render()).toBeNull();
  });

  it("follows four decks", async () => {
    // As djay writes them when one deck after the other joins in, half a minute apart.
    const plays = [4, 3, 2, 1].map((deck) => play(`Deck ${deck}`, (5 - deck) / 2, { deck }));
    const host = await start(plays, { settings: { ...quiet } });
    expect(await host.render()).toMatchObject({ details: "Deck 4", largeText: "Deck 4" });
    // Another track on a deck that is in use.
    host.state.history.plays = [play("Deck 3 again", 0, { deck: 3 }), ...plays];
    expect((await host.render())?.details).toBe("Deck 4");
    vi.setSystemTime(NOW + 10_000);
    expect((await host.render())?.details).toBe("Deck 3 again");
    for (const deck of ["1", "2", "3", "4"]) {
      host.state.settings.deck = deck;
      const name = deck === "3" ? "Deck 3 again" : `Deck ${deck}`;
      expect((await host.render())?.details).toBe(name);
    }
  });

  it("counts a set until a long break", async () => {
    const plays = [
      play("Four", 1),
      play("Three", 5),
      play("Three", 6),
      play("Two", 10, { deck: 2 }),
      play("One", 50),
    ];
    const host = await start(plays, { settings: quiet });
    expect((await host.update())?.variables).toMatchObject({
      trackNumber: 3,
      setStartedAt: NOW - 10 * MINUTE,
      lastTitle: "Three",
    });
    host.state.history.plays = [play("Two", 1), play("One", 50)];
    const variables = (await host.update())?.variables;
    expect(variables).toMatchObject({ trackNumber: 1 });
    expect(variables?.lastTitle).toBeUndefined();
  });

  it("changes the line next to the name", async () => {
    const plays = [play("Low Tide", 1, { bpm: 124 })];
    const host = await start(plays, { settings: { ...quiet, headline: "track" } });
    expect(await host.render()).toMatchObject({ type: "listening", statusDisplay: "details" });
    host.state.settings.headline = "playing";
    const presence = await host.render();
    expect(presence).toMatchObject({ type: "playing", state: "Ines Holm · 124 BPM · Deck 1" });
    expect(presence?.end).toBeFalsy();
  });

  it("waits while djay is closed or has not played anything", async () => {
    const host = await start([], { history: { state: "closed" } });
    expect(await host.update()).toEqual({ nextUpdate: 10_000 });
    host.state.history = { state: "ready" };
    expect(await host.update()).toBeNull();
  });

  it("says when there is no library", async () => {
    const host = await start([], { history: { state: "missing" } });
    expect(await host.update()).toEqual({ nextUpdate: 10_000 });
    vi.setSystemTime(NOW + MINUTE);
    await expect(host.update()).rejects.toThrow("Music folder");
  });
});
