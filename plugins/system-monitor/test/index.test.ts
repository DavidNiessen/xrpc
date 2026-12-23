import { createTestHost, type TestHostOptions } from "@xrpc/sdk/testing";
import { beforeEach, expect, it, vi } from "vitest";
import manifest from "../plugin.json";
import plugin, { bar, formatUptime, memoryAmount, shortCpuName } from "../src/index";

const GB = 1024 ** 3;
const now = 1_700_000_000_000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
});

const host = (options: TestHostOptions = {}) =>
  createTestHost(plugin, manifest, {
    ...options,
    system: {
      os: "Windows",
      osVersion: "11",
      cpuPercent: 23.4,
      memoryUsed: 7.4 * GB,
      memoryTotal: 16 * GB,
      uptimeSeconds: 3600,
      battery: { percent: 82.3, charging: false },
      ...options.system,
    },
  });

it("shows load, memory, battery and uptime", async () => {
  expect(await host().render()).toEqual({
    type: "watching",
    name: "the system",
    statusDisplay: "details",
    details: "CPU 23% · Memory 7.4 of 16 GB",
    state: "Battery 82%",
    largeImage:
      "https://cdn.jsdelivr.net/npm/@lobehub/fluent-emoji-3d@1.1.0/assets/1f5a5-fe0f.webp",
    largeText: "Windows 11",
    smallImage: "https://cdn.jsdelivr.net/npm/@lobehub/fluent-emoji-3d@1.1.0/assets/1f50b.webp",
    smallText: "On battery",
    start: now - 3_600_000,
    buttons: [],
  });
});

it("leaves the battery out where there is none", async () => {
  const presence = await host({ system: { battery: null } }).render();
  expect(presence).toMatchObject({ details: "CPU 23%", state: "Memory 7.4 of 16 GB" });
  expect(presence?.smallImage).toBeUndefined();
});

it("says when the battery is charging or low", async () => {
  const charging = host({ system: { battery: { percent: 40, charging: true } } });
  expect((await charging.render())?.state).toBe("Battery 40%, charging");
  const full = host({ system: { battery: { percent: 100, charging: true } } });
  expect((await full.render())?.state).toBe("Battery 100%");
  const low = host({ system: { battery: { percent: 12, charging: false } } });
  expect((await low.render())?.smallImage).toContain("1faab");
});

it("shows only what was chosen, in the chosen form", async () => {
  const render = (settings: Record<string, unknown>) => host({ settings }).render();
  expect(await render({ show: ["uptime"], timer: false })).toMatchObject({
    details: "Up 1 h 0 min",
  });
  expect((await render({ timer: false }))?.start).toBeUndefined();
  expect((await render({ show: ["memory"], memoryStyle: "percent" }))?.details).toBe("Memory 46%");
  expect((await render({ show: ["memory"], memoryStyle: "free", unit: "GiB" }))?.details).toBe(
    "Memory 8.6 GiB free",
  );
  expect((await render({ show: ["memory"] }))?.smallImage).toBeUndefined();
});

it("appears only while the computer is busy if asked to", async () => {
  const app = host({ settings: { minCpu: 50 } });
  expect(await app.render()).toBeNull();
  app.state.system.cpuPercent = 80;
  expect((await app.render())?.details).toContain("CPU 80%");
});

it("keeps the start time steady", async () => {
  const app = host();
  const first = (await app.render())?.start;
  vi.setSystemTime(now + 10_900);
  app.state.system.uptimeSeconds = 3610;
  expect((await app.render())?.start).toBe(first);
});

it("calls macOS by its name", async () => {
  const app = host({ system: { os: "Darwin", osVersion: "15.2" } });
  expect((await app.render())?.largeText).toBe("macOS 15.2");
});

it("formats values", () => {
  expect(memoryAmount(7.44 * GB, "GB")).toBe("7.4");
  expect(memoryAmount(16 * GB, "MB")).toBe("16384");
  expect(formatUptime(59)).toBe("0 min");
  expect(formatUptime(3 * 86_400 + 4 * 3600)).toBe("3 d 4 h");
  expect(bar(0)).toBe("▱▱▱▱▱▱▱▱▱▱");
  expect(bar(104)).toBe("▰▰▰▰▰▰▰▰▰▰");
  expect(shortCpuName("AMD Ryzen 7 7800X3D 8-Core Processor")).toBe("AMD Ryzen 7 7800X3D");
  expect(shortCpuName("Intel(R) Core(TM) i7-9750H CPU @ 2.60GHz")).toBe("Intel Core i7-9750H");
  expect(shortCpuName("13th Gen Intel(R) Core(TM) i5-13600K")).toBe("Intel Core i5-13600K");
  expect(shortCpuName("Apple M3 Pro")).toBe("Apple M3 Pro");
});
