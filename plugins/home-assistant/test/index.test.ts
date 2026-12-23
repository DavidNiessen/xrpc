import { createTestHost, type TestHostOptions } from "@xrpc/sdk/testing";
import { expect, it } from "vitest";
import manifest from "../plugin.json";
import { describeEntity, readable } from "../src/entity";
import plugin, { readServer } from "../src/index";

const entities: Record<string, { state: string; attributes: Record<string, unknown> }> = {
  "sensor.living_room": {
    state: "21.4567",
    attributes: {
      friendly_name: "Living room",
      device_class: "temperature",
      unit_of_measurement: "°C",
    },
  },
  "sensor.humidity": {
    state: "58",
    attributes: { friendly_name: "Humidity", unit_of_measurement: "%" },
  },
  "media_player.tv": {
    state: "playing",
    attributes: { friendly_name: "TV", media_title: "Dune", source_list: ["HDMI", "Tuner"] },
  },
  "sensor.broken": { state: "unavailable", attributes: {} },
};

const settings = {
  server: "http://homeassistant.local:8123",
  token: "secret",
  entity: "sensor.living_room",
};
const host = (options: TestHostOptions = {}) =>
  createTestHost(plugin, manifest, {
    http: ({ url }) => {
      const id = url.split("/api/states/")[1] ?? "";
      const entity = entities[id];
      return entity
        ? { json: { entity_id: id, last_changed: "2026-01-01T10:00:00+00:00", ...entity } }
        : { status: 404, json: { message: "Entity not found." } };
    },
    ...options,
    settings: { ...settings, ...options.settings },
  });

it("shows an entity with its unit", async () => {
  const app = host();
  expect(await app.render()).toEqual({
    type: "playing",
    name: "Home Assistant",
    statusDisplay: "details",
    details: "Living room: 21.4567 °C",
    largeImage:
      "https://cdn.jsdelivr.net/npm/@lobehub/fluent-emoji-3d@1.1.0/assets/1f321-fe0f.webp",
    buttons: [],
  });
  expect(app.requests[0]).toMatchObject({
    url: "http://homeassistant.local:8123/api/states/sensor.living_room",
    headers: { authorization: "Bearer secret" },
  });
});

it("rounds, renames, adds an attribute, a second entity and a timer", async () => {
  const presence = await host({
    settings: {
      entity: "media_player.tv",
      name: "Telly",
      attribute: "media_title",
      second: true,
      entity2: "sensor.living_room",
      decimals: 1,
      timer: true,
    },
  }).render();
  expect(presence).toMatchObject({
    details: "Telly: Playing (Dune)",
    state: "Living room: 21.5 °C",
    start: Date.parse("2026-01-01T10:00:00Z"),
  });
});

it("shows only the wanted states", async () => {
  const tv = { entity: "media_player.tv" };
  expect(await host({ settings: { ...tv, onlyWhile: ["Playing "] } }).render()).not.toBeNull();
  expect(await host({ settings: { ...tv, onlyWhile: ["paused"] } }).render()).toBeNull();
  expect(await host({ settings: { ...tv, onlyWhile: [" "] } }).render()).not.toBeNull();
});

it("leaves out what is unavailable", async () => {
  expect(await host({ settings: { entity: "sensor.broken" } }).render()).toBeNull();
  const second = await host({ settings: { second: true, entity2: "sensor.broken" } }).render();
  expect(second?.state).toBeUndefined();
});

it("explains what the user can fix", async () => {
  const fails = (options: TestHostOptions) => expect(host(options).update()).rejects;
  await fails({ http: () => ({ status: 401, text: "401: Unauthorized" }) }).toThrow("the token");
  await fails({ http: () => ({ status: 403, text: "" }) }).toThrow("ban");
  await fails({ settings: { entity: "sensor.nope" } }).toThrow("no entity called sensor.nope");
  await fails({ settings: { entity: "Living room" } }).toThrow("not an entity ID");
  await fails({ http: () => ({ text: "<html>" }) }).toThrow("not like Home Assistant");
  await fails({ http: () => ({ status: 404, text: "<html>" }) }).toThrow("not like Home Assistant");
});

it("waits for entities while Home Assistant restarts", async () => {
  let ready = true;
  const app = host({
    http: () =>
      ready
        ? { json: { state: "on", attributes: {} } }
        : { status: 404, json: { message: "Entity not found." } },
  });
  await app.update();
  ready = false;
  expect(await app.update()).toBeNull();
});

it("reports a wrong address, but stays calm when a known server is away", async () => {
  let online = false;
  const app = host({
    http: () => {
      if (!online) throw new Error("request failed: connection refused");
      return { json: { state: "on", attributes: {} } };
    },
  });
  await expect(app.update()).rejects.toThrow("cannot be reached at http://homeassistant.local");
  online = true;
  expect(await app.update()).not.toBeNull();
  online = false;
  expect(await app.update()).toBeNull();
  app.state.settings = { ...settings, server: "http://other.local:8123" };
  await expect(app.update()).rejects.toThrow("cannot be reached");
});

it("reads addresses the way people type them", () => {
  expect(readServer("homeassistant.local")).toBe("http://homeassistant.local:8123");
  expect(readServer("192.168.1.5:80")).toBe("http://192.168.1.5:80");
  expect(readServer(" HTTPS://home.example.com/lovelace/0?kiosk ")).toBe(
    "https://home.example.com",
  );
  expect(readServer("http://[fd00::1]:8123/")).toBe("http://[fd00::1]:8123");
});

it("puts states into words", () => {
  const options = { name: "", attribute: "", decimals: null };
  const describe = (entity_id: string, state: string, attributes = {}, change = {}) =>
    describeEntity({ entity_id, state, attributes, last_changed: "" }, { ...options, ...change });
  expect(describe("binary_sensor.front", "on", { device_class: "door" }).value).toBe("Open");
  expect(describe("binary_sensor.desk", "off").value).toBe("Off");
  expect(describe("light.desk_lamp", "on").name).toBe("Desk lamp");
  expect(describe("sensor.humidity", "58", { unit_of_measurement: "%" }).value).toBe("58%");
  expect(describe("sensor.count", "12.00", {}, { decimals: 1 }).value).toBe("12");
  expect(readable("not_home")).toBe("Not home");
  expect(readable("Dune: Part Two")).toBe("Dune: Part Two");
  expect(readable("2026-01-01")).toBe("2026-01-01");
  const nested = { forecast: [{ temperature: 8.26 }], sources: ["HDMI", "Tuner"], muted: false };
  const attribute = (path: string) =>
    describe("a.b", "on", nested, { attribute: path, decimals: 1 }).attribute;
  expect(attribute("forecast.0.temperature")).toBe("8.3");
  expect(attribute("sources")).toBe("HDMI, Tuner");
  expect(attribute("muted")).toBe("No");
  expect(attribute("nothing.here")).toBe("");
});
