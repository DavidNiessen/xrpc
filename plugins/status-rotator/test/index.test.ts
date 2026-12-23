import { createTestHost } from "@xrpc/sdk/testing";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import manifest from "../plugin.json";
import plugin, { Deck } from "../src/index";

const start = 1_700_000_000_000;
const after = (seconds: number) => vi.setSystemTime(start + seconds * 1000);

beforeEach(() => {
  vi.useFakeTimers();
  after(0);
});
afterEach(() => plugin.deactivate?.({} as never));

const host = (settings: Record<string, unknown> = {}) =>
  createTestHost(plugin, manifest, {
    settings: { lines: ["One", " ", "Two", "Three"], ...settings },
  });

it("goes through the lines in order", async () => {
  const app = host();
  expect(await app.render()).toEqual({
    type: "playing",
    statusDisplay: "details",
    details: "One",
    buttons: [],
  });
  const seen: (string | undefined)[] = [];
  for (const seconds of [59, 60, 120, 180]) {
    after(seconds);
    seen.push((await app.render())?.details);
  }
  expect(seen).toEqual(["One", "Two", "Three", "One"]);
});

it("asks for the next update right when the line changes", async () => {
  const app = host({ seconds: 20 });
  expect((await app.update())?.nextUpdate).toBe(20_000);
  after(20.4);
  expect(await app.update()).toMatchObject({ variables: { number: 2 }, nextUpdate: 19_600 });
});

it("keeps entries together, and starts shorter lists again", async () => {
  const app = host({
    secondLines: ["first", ""],
    images: ["https://example.com/1.png", "nonsense"],
    name: "my thoughts",
  });
  expect(await app.render()).toMatchObject({
    name: "my thoughts",
    details: "One",
    state: "first",
    largeImage: "https://example.com/1.png",
  });
  after(60);
  expect((await app.render())?.state).toBeUndefined();
  after(120);
  expect(await app.render()).toMatchObject({ details: "Three", state: "first" });
});

it("lets the lists run on their own", async () => {
  const app = host({ match: false, secondLines: ["aa", "bb"] });
  const seen: unknown[] = [];
  for (let i = 0; i < 4; i++) {
    after(i * 60);
    const presence = await app.render();
    seen.push([presence?.details, presence?.state]);
  }
  expect(seen).toEqual([
    ["One", "aa"],
    ["Two", "bb"],
    ["Three", "aa"],
    ["One", "bb"],
  ]);
});

it("shows every line once before one comes back, never twice in a row", () => {
  const deck = new Deck(5, true);
  const seen = [deck.current];
  for (let i = 1; i < 500; i++) {
    deck.next();
    seen.push(deck.current);
  }
  for (let i = 0; i < seen.length; i += 5) {
    expect([...seen.slice(i, i + 5)].sort()).toEqual([0, 1, 2, 3, 4]);
  }
  expect(seen.some((position, i) => position === seen[i + 1])).toBe(false);
  expect(new Deck(1, true).current).toBe(0);
});

it("starts over when the lines change and rests without any", async () => {
  const app = host();
  after(60);
  await app.render();
  app.state.settings = { lines: ["New {line}"] };
  expect((await app.render())?.details).toBe("New {line}");
  app.state.settings = { lines: [" "] };
  expect(await app.render()).toBeNull();
});
