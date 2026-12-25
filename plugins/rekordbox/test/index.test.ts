import type { ScreenElement } from "@xrpc/sdk";
import { createTestHost, type TestHostOptions } from "@xrpc/sdk/testing";
import { beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../plugin.json";
import { findConsole } from "../src/decks";
import { cleanTitle, splitTitle, writeKey } from "../src/text";
import { Desk, windowOf } from "./console";

const scale = (elements: ScreenElement[], factor: number, dx = 0) =>
  elements.map((element) => ({
    ...element,
    x: Math.round(element.x * factor) + dx,
    y: Math.round(element.y * factor),
    width: Math.round(element.width * factor),
    height: Math.round(element.height * factor),
  }));

describe("findConsole", () => {
  it("reads two decks", () => {
    const { decks, count } = findConsole(windowOf("twoDecks"));
    expect(count).toBe(2);
    expect(decks).toMatchObject([
      {
        number: 1,
        title: "Slow Signal (feat. Juno Bay) (Club Edit)",
        artist: "Halftone, Juno Bay",
        bpm: 126,
        originalBpm: 126,
        tempo: 0,
        key: "12A",
        elapsed: 108_900,
        remaining: 197_900,
      },
      { number: 2, title: "Low Tide (Tall Pines Remix)", artist: "Ines Holm", key: "8A" },
    ]);
  });

  it("reads four decks in the order of their numbers", () => {
    const { decks } = findConsole(windowOf("fourDecks"));
    expect(decks.map(({ number, title }) => [number, title])).toEqual([
      [1, "Paper Lanterns (Original Mix)"],
      [2, "Glass Harbour (Intro)"],
      [3, "Night Tram (Original Mix)"],
      [4, "Copper Sky (Intro)"],
    ]);
    expect(decks.map(({ bpm }) => bpm)).toEqual([96, 108, 125, 125]);
  });

  it("gives each deck its own fader", () => {
    const elements = windowOf("fourDecks");
    const faders = elements.filter(
      ({ role, max, height }) => role === "slider" && max === 100 && height > 100,
    );
    // From left to right: 3, 1, 2, 4. Decks 1 and 2 are also on the crossfader.
    [10, 100, 60, 40].forEach((value, index) => {
      const fader = faders[index];
      if (fader) fader.value = value;
    });
    const crossfader = elements.find(({ min, width }) => min === -10 && width > 50);
    if (crossfader) crossfader.value = -10;
    const gains = findConsole(elements).decks.map(({ gain }) => gain);
    expect(gains).toEqual([1, 0, 0.1, 0.4]);
  });

  it("knows empty decks from loaded ones", () => {
    expect(findConsole(windowOf("empty"))).toMatchObject({ count: 2, decks: [] });
    expect(findConsole(windowOf("exportMode"))).toMatchObject({ count: 1, decks: [] });
  });

  it("reads the player of the export mode", () => {
    const elements = windowOf("exportMode");
    const image = elements.findIndex(({ role, width }) => role === "image" && width === 48);
    ["Night Tram", "Odd Weather", "10A", "125.00"].forEach((name, index) => {
      Object.assign(elements[image - 4 + index] ?? {}, { name });
    });
    ["-03:20", "00:06", ".5", ".7"].forEach((name, index) => {
      Object.assign(elements[image + 1 + index] ?? {}, { name });
    });
    expect(findConsole(elements).decks).toMatchObject([
      {
        number: 1,
        title: "Night Tram",
        artist: "Odd Weather",
        key: "10A",
        bpm: 125,
        elapsed: 6700,
        remaining: 200_500,
        gain: 1,
      },
    ]);
  });

  it.each([1.25, 1.5, 2])("does not depend on a scaling of %s or on the place", (factor) => {
    for (const layout of ["twoDecks", "fourDecks"] as const) {
      const elements = windowOf(layout);
      expect(findConsole(scale(elements, factor, -2560)).decks).toEqual(
        findConsole(elements).decks,
      );
    }
  });

  it("does not depend on the language", () => {
    const elements = windowOf("twoDecks");
    const foreign = elements.map((element) =>
      element.role === "button" && /[a-z]{2}/i.test(element.name)
        ? { ...element, name: "デッキ" }
        : element,
    );
    expect(findConsole(foreign).decks).toEqual(findConsole(elements).decks);
  });
});

describe("text", () => {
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

describe("rekordbox", () => {
  let desk: Desk;

  beforeEach(() => {
    vi.useFakeTimers({ now: 1_700_000_000_000 });
    vi.resetModules();
    desk = new Desk();
    desk.load(1, "Paper Lanterns (Original Mix)", "Nora Vale", 200_000);
    desk.load(2, "Glass Harbour", "The Quiet Hours");
    desk.fader(1, 100);
    desk.fader(2, 100);
    desk.crossfader(0);
    desk.advance(0);
  });

  const wait = async (ms: number) => {
    desk.advance(ms);
    await vi.advanceTimersByTimeAsync(ms);
  };

  async function open(options: TestHostOptions = {}) {
    const { default: plugin } = await import("../src/index");
    const host = createTestHost(plugin, manifest, {
      http: () => ({ json: { results: [], data: [] } }),
      ...options,
    });
    Object.defineProperty(host.state, "screen", {
      get: () => options.screen ?? { state: "ready", elements: desk.elements },
    });
    vi.spyOn(host.context, "sleep").mockImplementation(wait);
    const variables = async () => (await host.update())?.variables;
    /** Updates the way the app does it. */
    const pass = async (seconds: number) => {
      let last: Awaited<ReturnType<typeof variables>>;
      for (let second = 0; second < seconds; second += 2) {
        await wait(2000);
        last = await variables();
      }
      return last;
    };
    return { host, variables, pass };
  }

  it("shows nothing until a deck plays", async () => {
    const { host, variables } = await open();
    expect(await variables()).toBeUndefined();
    desk.players[0].playing = true;
    await wait(2000);
    const presence = await host.render();
    expect(presence).toMatchObject({
      type: "listening",
      name: "rekordbox",
      statusDisplay: "name",
      details: "Paper Lanterns",
      state: "Nora Vale",
      largeText: "126 BPM · 12A · Deck 1",
    });
    expect(Number(presence?.end)).toBeGreaterThan(Number(presence?.start));
  });

  it("can put the track next to the name", async () => {
    const { host, pass } = await open({ settings: { headline: "track" } });
    desk.players[0].playing = true;
    await pass(4);
    expect(await host.render()).toMatchObject({ type: "listening", statusDisplay: "details" });
  });

  it("keeps everything visible when it says Playing", async () => {
    const { host, pass } = await open({ settings: { headline: "playing" } });
    desk.players[0].playing = true;
    await pass(4);
    const presence = await host.render();
    expect(presence).toMatchObject({
      type: "playing",
      name: "rekordbox",
      statusDisplay: "name",
      details: "Paper Lanterns",
      state: "Nora Vale · 126 BPM · 12A · Deck 1",
    });
    expect(presence?.start).toBeGreaterThan(0);
    expect(presence?.end).toBeUndefined();
  });

  it("marks a paused track", async () => {
    const { host, pass } = await open({ settings: { showPaused: true } });
    desk.players[0].playing = true;
    await pass(4);
    desk.players[0].playing = false;
    await pass(6);
    const presence = await host.render();
    expect(presence?.details).toBe("Paper Lanterns (paused)");
    expect(presence?.start).toBeUndefined();
  });

  it("starts and ends the timer with the track", async () => {
    const { pass } = await open();
    desk.players[0] = { position: 60_000, length: 200_000, playing: true };
    const first = await pass(2);
    const at = Date.now();
    expect(first?.startedAt).toBeCloseTo(at - desk.players[0].position, -3);
    expect(Number(first?.endsAt) - Number(first?.startedAt)).toBe(200_000);
    // Rounding must not make the timer jump.
    expect((await pass(20))?.startedAt).toBe(first?.startedAt);
  });

  it("counts the tempo slider in", async () => {
    const { pass } = await open();
    const tempo = desk.elements.find(({ name }) => /^ ?0\.0$/.test(name));
    if (tempo) tempo.name = "-20.0";
    desk.players[0].playing = true;
    const variables = await pass(4);
    expect(variables?.tempo).toBe(-20);
    expect(Number(variables?.endsAt) - Number(variables?.startedAt)).toBe(250_000);
  });

  it("follows the mix", async () => {
    const { pass } = await open();
    desk.players[0].playing = true;
    expect(await pass(4)).toMatchObject({ deck: 1, nextTitle: "Glass Harbour", trackNumber: 1 });

    desk.fader(2, 0);
    desk.players[1].playing = true;
    expect(await pass(10)).toMatchObject({ deck: 1, mixing: false, nextTitle: "Glass Harbour" });

    desk.fader(2, 100);
    expect(await pass(10)).toMatchObject({ deck: 1, mixing: true, otherTitle: "Glass Harbour" });

    desk.fader(1, 40);
    expect(await pass(2)).toMatchObject({ deck: 1 });
    expect(await pass(6)).toMatchObject({ deck: 2, title: "Glass Harbour", trackNumber: 2 });

    desk.players[0].playing = false;
    expect(await pass(4)).toMatchObject({ deck: 2, mixing: false });
  });

  it("listens to the crossfader", async () => {
    const { pass } = await open();
    desk.players[0].playing = true;
    desk.players[1].playing = true;
    desk.crossfader(-10);
    expect(await pass(4)).toMatchObject({ deck: 1, mixing: false });
    desk.crossfader(10);
    expect(await pass(8)).toMatchObject({ deck: 2, mixing: false });
  });

  it("can follow the deck that was started last", async () => {
    const { pass } = await open({ settings: { deck: "latest", patience: 0 } });
    desk.players[0].playing = true;
    expect(await pass(4)).toMatchObject({ deck: 1 });
    desk.fader(2, 0);
    desk.players[1].playing = true;
    expect(await pass(4)).toMatchObject({ deck: 2 });
  });

  it("can stay with one deck", async () => {
    const { pass } = await open({ settings: { deck: "2" } });
    desk.players[0].playing = true;
    expect(await pass(4)).toBeUndefined();
    desk.players[1].playing = true;
    expect(await pass(4)).toMatchObject({ deck: 2 });
  });

  it("steps aside while nothing plays, unless told otherwise", async () => {
    const { host, pass } = await open();
    desk.players[0].playing = true;
    await pass(4);
    desk.players[0].playing = false;
    expect(await pass(4)).toBeUndefined();
    host.state.settings = { showPaused: true };
    expect(await pass(4)).toMatchObject({ paused: true, startedAt: null });
  });

  it("does not take a moved cue point for music", async () => {
    const { variables } = await open();
    await variables();
    desk.players[0].position = 42_000;
    desk.advance(0);
    expect(await variables()).toBeUndefined();
  });

  it("keeps hidden tracks to itself", async () => {
    const { pass } = await open({ settings: { hide: ["quiet hours"] } });
    desk.players[0].playing = true;
    desk.players[1].playing = true;
    const variables = await pass(4);
    expect(JSON.stringify(variables)).not.toMatch(/glass|quiet/i);
  });

  it.each([true, false])(
    "shows the icon of rekordbox without a cover, lookup: %s",
    async (lookup) => {
      const { host, pass } = await open({ settings: { lookup } });
      desk.players[0].playing = true;
      expect((await pass(6))?.artwork ?? null).toBeNull();
      expect((await host.render())?.largeImage).toMatch(
        /^https:\/\/is1-ssl\.mzstatic\.com\/image\/.+\/AppIcon-.+\/512x512bb\.jpg$/,
      );
    },
  );

  it("looks up covers without the names of DJ versions", async () => {
    const terms: unknown[] = [];
    const { host, pass } = await open({
      http: ({ query }) => {
        terms.push(query?.term);
        const artworkUrl100 = "https://is1.mzstatic.com/100x100bb.jpg";
        const song = { trackName: "Paper Lanterns", artistName: "Nora Vale", artworkUrl100 };
        return { json: { results: [song] } };
      },
    });
    desk.players[0].playing = true;
    expect(await pass(6)).toMatchObject({
      title: "Paper Lanterns",
      artwork: "https://is1.mzstatic.com/512x512bb.jpg",
    });
    expect((await host.render())?.largeImage).toBe("https://is1.mzstatic.com/512x512bb.jpg");
    expect(terms).toEqual(["Nora Vale Paper Lanterns"]);
  });

  it("bridges the moments in which the window is gone", async () => {
    const options: TestHostOptions = {};
    const { pass } = await open(options);
    desk.players[0].playing = true;
    await pass(4);
    options.screen = { state: "closed" };
    expect(await pass(4)).toMatchObject({ title: "Paper Lanterns" });
    expect(await pass(20)).toBeUndefined();
  });

  it("says so when it finds no decks", async () => {
    const elements = windowOf("twoDecks").filter(({ role }) => role !== "image");
    const { pass } = await open({ screen: { state: "ready", elements } });
    expect(await pass(4)).toBeUndefined();
    await expect(pass(40)).rejects.toThrow("no decks");
  });

  it("says what macOS needs", async () => {
    const { variables } = await open({ screen: { state: "denied" } });
    await expect(variables()).rejects.toThrow("Accessibility");
  });
});
