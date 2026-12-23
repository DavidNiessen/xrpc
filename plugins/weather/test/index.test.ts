import { createTestHost, type TestHostOptions } from "@xrpc/sdk/testing";
import { beforeEach, expect, it, vi } from "vitest";
import manifest from "../plugin.json";
import { conditionOf, directionOf, knownCodes } from "../src/conditions";
import plugin, { clockAt } from "../src/index";

const search = {
  results: [
    {
      id: 2267057,
      name: "Lisbon",
      latitude: 38.71667,
      longitude: -9.13333,
      country: "Portugal",
      admin1: "Lisbon",
    },
  ],
};
const forecast = {
  latitude: 38.72,
  longitude: -9.13,
  utc_offset_seconds: 3600,
  current: {
    time: 1_783_000_000,
    temperature_2m: 21.4,
    apparent_temperature: 22.6,
    relative_humidity_2m: 58,
    is_day: 1,
    weather_code: 2,
    wind_speed_10m: 12.2,
    wind_direction_10m: 220,
  },
  daily: {
    temperature_2m_max: [25.1],
    temperature_2m_min: [-0.2],
    precipitation_probability_max: [20],
    sunrise: [1_782_969_840],
    sunset: [1_783_022_220],
  },
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_783_000_000_000);
});

const host = (options: TestHostOptions = {}) =>
  createTestHost(plugin, manifest, {
    http: ({ url }) => ({ json: url.includes("geocoding") ? search : forecast }),
    ...options,
    settings: { city: "Lisbon", ...options.settings },
  });

it("shows the weather without the city", async () => {
  const app = host();
  const presence = await app.render();
  expect(presence).toEqual({
    type: "watching",
    name: "the weather",
    statusDisplay: "details",
    details: "21°C, Partly cloudy",
    state: "Feels like 23°C",
    largeImage: "https://cdn.jsdelivr.net/npm/@lobehub/fluent-emoji-3d@1.1.0/assets/26c5.webp",
    largeText: "High 25°C · Low 0°C · Rain 20%",
    buttons: [],
  });
  const update = await app.update();
  expect(JSON.stringify(update)).not.toMatch(/Lisbon|Portugal/);
  expect(update?.variables).toMatchObject({ sunrise: null, sunset: null });
});

it("shows the city or another text when asked to", async () => {
  const open = host({ settings: { hideCity: false } });
  expect((await open.render())?.state).toBe("Feels like 23°C · Lisbon");
  expect((await open.update())?.variables).toMatchObject({
    country: "Portugal",
    sunrise: "06:24",
    sunset: "20:57",
  });
  const own = host({ settings: { placeName: "By the sea" } });
  expect((await own.render())?.state).toBe("Feels like 23°C · By the sea");
});

it("looks up the city once and sends rounded coordinates", async () => {
  const app = host({ settings: { temperature: "fahrenheit", wind: "mph" } });
  await app.update();
  await app.update();
  const searches = app.requests.filter((request) => request.url.includes("geocoding"));
  expect(searches).toHaveLength(1);
  expect(app.requests[1]?.query).toMatchObject({
    latitude: 38.72,
    longitude: -9.13,
    temperature_unit: "fahrenheit",
    wind_speed_unit: "mph",
  });
  expect(app.requests).toHaveLength(2);
  vi.setSystemTime(1_783_000_000_000 + 15 * 60_000);
  await app.update();
  expect(app.requests).toHaveLength(3);
  app.state.settings = { city: "Porto" };
  await app.update();
  expect(app.requests.at(-2)?.query?.name).toBe("Porto");
});

it("explains what the user can fix", async () => {
  await expect(host({ http: () => ({ json: {} }) }).update()).rejects.toThrow("No place called");
  await expect(
    host({ http: () => ({ status: 400, json: { error: true, reason: "Bad city" } }) }).update(),
  ).rejects.toThrow("Bad city");
});

it("keeps the last weather for two hours without a connection", async () => {
  let online = true;
  const app = host({
    http: ({ url }) => {
      if (!online) throw new Error("request failed: dns error");
      return { json: url.includes("geocoding") ? search : forecast };
    },
  });
  await app.update();
  online = false;
  vi.setSystemTime(1_783_000_000_000 + 3_600_000);
  expect((await app.update())?.variables?.temperature).toBe(21);
  vi.setSystemTime(1_783_000_000_000 + 3 * 3_600_000);
  expect(await app.update()).toBeNull();
  expect(await host({ http: () => ({ status: 503 }) }).update()).toBeNull();
});

it("has words and pictures for every code", () => {
  expect(knownCodes).toEqual([
    0, 1, 2, 3, 45, 48, 51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 71, 73, 75, 77, 80, 81, 82, 85, 86,
    95, 96, 99,
  ]);
  expect(conditionOf(0, true)).toMatchObject({ text: "Clear sky", emoji: "☀️" });
  expect(conditionOf(0, false).emoji).toBe("🌙");
  expect(conditionOf(80, false).emoji).toBe("🌧️");
  expect(conditionOf(42, true).text).toBe("Weather");
});

it("formats wind and time", () => {
  expect([0, 44, 220, 350, -90].map(directionOf)).toEqual(["N", "NE", "SW", "N", "W"]);
  expect(clockAt(0, 3600)).toBe("01:00");
});
