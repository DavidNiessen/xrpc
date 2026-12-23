import { definePlugin, type SystemInfo } from "@xrpc/sdk";

type Unit = "GB" | "GiB" | "MB";

interface Settings {
  show: string[];
  memoryStyle: "used" | "free" | "percent";
  unit: Unit;
  timer: boolean;
  minCpu: number;
}

const picture = (code: string) =>
  `https://cdn.jsdelivr.net/npm/@lobehub/fluent-emoji-3d@1.1.0/assets/${code}.webp`;

/** Order in which the values appear. */
const order = ["cpu", "memory", "battery", "uptime", "cpuName", "system"];

let bootedAt = 0;

/** A bare number, so that "7.4 of 16 GB" names the unit once. */
export function memoryAmount(bytes: number, unit: Unit): string {
  const megabytes = bytes / 1024 ** 2;
  if (unit === "MB") return String(Math.round(megabytes));
  return String(Math.round((megabytes / 1024) * 10) / 10);
}

export function formatUptime(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (days) return `${days} d ${hours % 24} h`;
  return hours ? `${hours} h ${minutes % 60} min` : `${minutes} min`;
}

export const bar = (percent: number) => {
  const filled = Math.min(10, Math.max(0, Math.round(percent / 10)));
  return "▰".repeat(filled) + "▱".repeat(10 - filled);
};

/** "AMD Ryzen 7 7800X3D 8-Core Processor" and "Intel(R) Core(TM) i7-9750H CPU @ 2.60GHz" */
export const shortCpuName = (name: string) =>
  name
    .replace(/\((R|TM)\)/gi, "")
    .replace(/^\d+(st|nd|rd|th) Gen\s+/i, "")
    .replace(/\s+(\d+-Core\s+)?Processor\b.*$/i, "")
    .replace(/\s+(CPU\s*)?@.*$/i, "")
    .replace(/\s+CPU$/i, "")
    .replace(/\s+/g, " ")
    .trim();

function batteryOf({ battery }: SystemInfo) {
  if (!battery) return { percent: null, state: null, text: null, image: null };
  const percent = Math.round(battery.percent);
  const state = battery.charging ? "Charging" : "On battery";
  const image = picture(battery.charging ? "1f50c" : percent <= 20 ? "1faab" : "1f50b");
  const text = `Battery ${percent}%${battery.charging && percent < 100 ? ", charging" : ""}`;
  return { percent, state, text, image };
}

export default definePlugin<Settings>({
  async update(ctx) {
    const { settings } = ctx;
    const info = await ctx.system.info();
    const cpu = Math.round(info.cpuPercent);
    if (cpu < settings.minCpu) return null;

    // Uptime is in whole seconds, so the start time would move back and forth by one.
    const booted = Date.now() - info.uptimeSeconds * 1000;
    if (Math.abs(booted - bootedAt) > 5000) bootedAt = booted;

    const memory = info.memoryTotal ? Math.round((info.memoryUsed / info.memoryTotal) * 100) : 0;
    const amount = (bytes: number) => memoryAmount(bytes, settings.unit);
    const used = amount(info.memoryUsed);
    const total = amount(info.memoryTotal);
    const free = amount(Math.max(0, info.memoryTotal - info.memoryUsed));
    const battery = batteryOf(info);
    const uptime = formatUptime(info.uptimeSeconds);
    const system = `${info.os === "Darwin" ? "macOS" : info.os} ${info.osVersion}`.trim();
    const cpuName = shortCpuName(info.cpuName);

    const texts: Record<string, string | null> = {
      cpu: `CPU ${cpu}%`,
      memory: {
        used: `Memory ${used} of ${total} ${settings.unit}`,
        free: `Memory ${free} ${settings.unit} free`,
        percent: `Memory ${memory}%`,
      }[settings.memoryStyle],
      battery: battery.text,
      uptime: `Up ${uptime}`,
      cpuName,
      system,
    };
    const lines = order.filter((key) => settings.show.includes(key) && texts[key]);
    const half = Math.ceil(lines.length / 2);
    const join = (keys: string[]) => keys.map((key) => texts[key]).join(" · ");
    return {
      variables: {
        line1: join(lines.slice(0, half)),
        line2: join(lines.slice(half)),
        cpu,
        cpuBar: bar(cpu),
        cpuName,
        memory,
        memoryBar: bar(memory),
        memoryUsed: `${used} ${settings.unit}`,
        memoryFree: `${free} ${settings.unit}`,
        memoryTotal: `${total} ${settings.unit}`,
        battery: battery.percent,
        batteryState: battery.state,
        batteryImage: settings.show.includes("battery") ? battery.image : null,
        uptime,
        bootedAt: settings.timer ? bootedAt : null,
        system,
      },
    };
  },
});
