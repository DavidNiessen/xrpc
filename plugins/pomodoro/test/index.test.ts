import { createTestHost, type TestHostOptions } from "@xrpc/sdk/testing";
import { beforeEach, expect, it, vi } from "vitest";
import manifest from "../plugin.json";
import { phaseAt, workTime } from "../src/cycle";
import plugin from "../src/index";

// A Monday
const start = new Date(2026, 0, 5, 9, 0).getTime();
const at = (minutes: number) => start + minutes * 60_000;
const go = (minutes: number) => vi.setSystemTime(at(minutes));

beforeEach(() => {
  vi.useFakeTimers();
  go(0);
});

const host = (settings: Record<string, unknown> = {}, options: TestHostOptions = {}) =>
  createTestHost(plugin, manifest, { ...options, settings });

it("starts with a round of focus", async () => {
  expect(await host({ task: "Essay" }).render()).toEqual({
    type: "playing",
    name: "Pomodoro",
    statusDisplay: "details",
    details: "Focusing: Essay",
    state: "Round 1 of 4",
    largeImage: "https://cdn.jsdelivr.net/npm/@lobehub/fluent-emoji-3d@1.1.0/assets/1f345.webp",
    largeText: "Next: Short break",
    start: at(0),
    end: at(25),
    buttons: [],
  });
});

it("goes on to the break and updates right at the change", async () => {
  const app = host({ task: "Essay" });
  await app.update();
  for (const minute of [10, 20, 24.9]) {
    go(minute);
    await app.update();
  }
  expect((await app.update())?.nextUpdate).toBeCloseTo(6000);
  go(25);
  expect(await app.render()).toMatchObject({
    details: "Short break",
    state: "Round 1 of 4",
    end: at(30),
  });
});

it("pauses, skips and starts over", async () => {
  const app = host();
  await app.update();
  go(10);
  await app.action("pause");
  expect(await app.render()).toBeNull();
  go(60);
  await app.action("pause");
  expect(await app.render()).toMatchObject({ start: at(50), end: at(75) });
  await app.action("skip");
  expect(await app.render()).toMatchObject({ details: "Short break", start: at(60), end: at(65) });
  await app.action("restart");
  expect(await app.render()).toMatchObject({ state: "Round 1 of 4", end: at(85) });
});

it("walks through a whole cycle", () => {
  const lengths = { focusMinutes: 25, shortMinutes: 5, longMinutes: 15, rounds: 2 };
  const see = (minute: number) => {
    const { kind, round, completed, next } = phaseAt(at(minute), start, lengths);
    return [kind, round, completed, next];
  };
  expect(see(0)).toEqual(["focus", 1, 0, "short"]);
  expect(see(25)).toEqual(["short", 1, 1, "focus"]);
  expect(see(30)).toEqual(["focus", 2, 1, "long"]);
  expect(see(55)).toEqual(["long", 2, 2, "focus"]);
  expect(see(69.99)).toEqual(["long", 2, 2, "focus"]);
  expect(see(70)).toEqual(["focus", 1, 2, "short"]);
});

it("continues after a restart, but not after a long break", async () => {
  const first = host();
  await first.update();
  go(10);
  const { storage } = first.state;
  expect((await host({}, { storage: { ...storage } }).render())?.start).toBe(at(0));
  expect((await host({ resume: false }, { storage: { ...storage } }).render())?.start).toBe(at(10));
  go(20);
  expect((await host({}, { storage: { ...storage } }).render())?.start).toBe(at(20));
});

it("starts over when a length changes", async () => {
  const app = host();
  await app.update();
  go(5);
  app.state.settings = { focusMinutes: 50 };
  expect(await app.render()).toMatchObject({ start: at(5), end: at(55) });
});

it("follows the clock", async () => {
  const app = host({ start: "clock", startTime: "09:00", endTime: "10:10" });
  go(-1);
  expect(await app.render()).toBeNull();
  go(31);
  expect(await app.render()).toMatchObject({ state: "Round 2 of 4", start: at(30) });
  go(65);
  expect(await app.render()).toMatchObject({ largeText: "Next: Done for today", end: at(70) });
  go(70);
  expect(await app.render()).toBeNull();
});

it("understands nights and days off", () => {
  const time = (day: number, hour: number) => new Date(2026, 0, day, hour).getTime();
  const night = workTime(time(6, 1), "22:00", "02:00", ["1"]);
  expect(night).toEqual({ start: time(5, 22), end: time(6, 2) });
  expect(workTime(time(7, 1), "22:00", "02:00", ["1"])).toBeNull();
  expect(workTime(time(10, 10), "09:00", "17:00", ["1", "2", "3", "4", "5"])).toBeNull();
  expect(() => workTime(start, "9 am", "17:00", ["1"])).toThrow("hours and minutes");
});

it("hides breaks if asked to and falls back to its own texts", async () => {
  const app = host({ hideBreaks: true, focusText: " " });
  expect((await app.render())?.details).toBe("Focus");
  go(13);
  await app.update();
  go(26);
  expect(await app.render()).toBeNull();
});
