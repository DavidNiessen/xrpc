import { createTestHost } from "@xrpc/sdk/testing";
import { beforeEach, expect, it, vi } from "vitest";
import manifest from "../plugin.json";
import { describeSpan, occurrence, readDate } from "../src/dates";
import plugin from "../src/index";
import { symbols } from "../src/symbols";

const time = (month: number, day: number, hours = 0, minutes = 0, year = 2026) =>
  new Date(year, month - 1, day, hours, minutes).getTime();

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(time(7, 6, 8));
});

const host = (settings: Record<string, unknown> = {}) =>
  createTestHost(plugin, manifest, {
    settings: { event: "Trip to Lisbon", date: "2026-07-18T10:30", symbol: "flight", ...settings },
  });

it("counts the days", async () => {
  expect(await host().render()).toEqual({
    type: "playing",
    name: "Countdown",
    statusDisplay: "details",
    details: "✈️ Trip to Lisbon",
    state: "12 days to go",
    largeImage: "https://cdn.jsdelivr.net/npm/@lobehub/fluent-emoji-3d@1.1.0/assets/2708-fe0f.webp",
    largeText: "Saturday, 18 July 2026",
    buttons: [],
  });
});

it("gets more precise and starts a timer on the last day", async () => {
  const app = host();
  vi.setSystemTime(time(7, 15, 6, 30));
  expect(await app.render()).toMatchObject({ state: "3 days 4 h to go" });
  vi.setSystemTime(time(7, 18, 6, 10));
  expect(await app.render()).toMatchObject({ state: "4 h 20 min to go", end: time(7, 18, 10, 30) });
  vi.setSystemTime(time(7, 18, 10, 29) + 45_000);
  expect(await app.update()).toMatchObject({
    variables: { text: "1 min to go" },
    nextUpdate: 15_000,
  });
});

it("celebrates the day, then disappears or counts up", async () => {
  const app = host();
  vi.setSystemTime(time(7, 18, 10, 30));
  expect((await app.render())?.state).toBe("Today!");
  vi.setSystemTime(time(7, 19));
  expect(await app.render()).toBeNull();
  app.state.settings = { ...app.state.settings, afterwards: "count" };
  expect(await app.render()).toMatchObject({
    state: "13 h 30 min ago",
    start: time(7, 18, 10, 30),
  });
  vi.setSystemTime(time(7, 30, 10, 30));
  expect(await app.render()).toMatchObject({ state: "12 days ago" });
});

it("repeats every year and knows the age", async () => {
  const app = host({ date: "2000-07-08", repeat: "yearly" });
  expect((await app.update())?.variables).toMatchObject({
    years: 26,
    nights: 2,
    span: "1 day 16 h",
  });
  vi.setSystemTime(time(7, 8, 20));
  expect((await app.render())?.state).toBe("Today!");
  vi.setSystemTime(time(7, 9));
  expect((await app.render())?.largeText).toBe("Thursday, 8 July 2027");
});

it("repeats every week", () => {
  const friday = readDate("2026-07-03T17:00");
  const next = (now: number) => friday && occurrence(friday, "weekly", now);
  expect(next(time(7, 6))).toBe(time(7, 10, 17));
  expect(next(time(7, 10, 20))).toBe(time(7, 10, 17));
  expect(next(time(7, 11))).toBe(time(7, 17, 17));
  expect(next(time(7, 1))).toBe(time(7, 3, 17));
});

it("takes an own emoji and picture", async () => {
  const own = host({ symbol: "custom", emoji: "🦄", imageUrl: "https://example.com/u.png" });
  expect(await own.render()).toMatchObject({
    details: "🦄 Trip to Lisbon",
    largeImage: "https://example.com/u.png",
  });
  const plain = await host({ symbol: "custom" }).render();
  expect(plain?.details).toBe("Trip to Lisbon");
  expect(plain?.largeImage).toBeUndefined();
});

it("shows the timer always or never", async () => {
  expect((await host({ timer: "always" }).render())?.end).toBe(time(7, 18, 10, 30));
  vi.setSystemTime(time(7, 18, 6));
  expect((await host({ timer: "never" }).render())?.end).toBeUndefined();
});

it("reads dates", async () => {
  expect(readDate("2026-12-24")).toEqual({ year: 2026, month: 11, day: 24, hours: 0, minutes: 0 });
  expect(readDate("2026-02-30")).toBeNull();
  expect(readDate("soon")).toBeNull();
  expect(readDate("2026-12-24T17:00:00Z")).not.toBeNull();
  await expect(host({ date: "soon" }).update()).rejects.toThrow("not valid");
});

it("writes time spans", () => {
  expect(describeSpan(1)).toBe("1 min");
  expect(describeSpan(60)).toBe("1 h");
  expect(describeSpan(1440)).toBe("1 day");
  expect(describeSpan(8 * 1440 + 300)).toBe("8 days");
});

it("offers every symbol in the settings and uses the right picture", () => {
  const options = manifest.settings.find((setting) => setting.key === "symbol")?.options ?? [];
  expect(options.map((option) => option.value)).toEqual([...Object.keys(symbols), "custom"]);
  for (const symbol of Object.values(symbols)) {
    const code = [...(symbol?.emoji ?? "")].map((char) => char.codePointAt(0)?.toString(16));
    expect(symbol?.code).toBe(code.join("-"));
  }
});
