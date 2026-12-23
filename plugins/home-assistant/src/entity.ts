/** https://developers.home-assistant.io/docs/api/rest/ */
export interface EntityState {
  entity_id: string;
  state: string;
  last_changed: string;
  attributes: Record<string, unknown>;
}

const picture = (code: string) =>
  `https://cdn.jsdelivr.net/npm/@lobehub/fluent-emoji-3d@1.1.0/assets/${code}.webp`;

/** What on and off mean, from https://www.home-assistant.io/integrations/binary_sensor/ */
const onOff: Record<string, [on: string, off: string]> = {
  battery: ["Low", "Normal"],
  battery_charging: ["Charging", "Not charging"],
  carbon_monoxide: ["Detected", "Clear"],
  cold: ["Cold", "Normal"],
  connectivity: ["Connected", "Disconnected"],
  door: ["Open", "Closed"],
  garage_door: ["Open", "Closed"],
  gas: ["Detected", "Clear"],
  glass_break: ["Glass break detected", "Clear"],
  heat: ["Hot", "Normal"],
  light: ["Light detected", "No light"],
  lock: ["Unlocked", "Locked"],
  moisture: ["Wet", "Dry"],
  motion: ["Detected", "Clear"],
  moving: ["Moving", "Not moving"],
  occupancy: ["Detected", "Clear"],
  opening: ["Open", "Closed"],
  plug: ["Plugged in", "Unplugged"],
  presence: ["Home", "Away"],
  problem: ["Problem", "OK"],
  running: ["Running", "Not running"],
  safety: ["Unsafe", "Safe"],
  smoke: ["Detected", "Clear"],
  sound: ["Detected", "Clear"],
  tamper: ["Tampering detected", "Clear"],
  update: ["Update available", "Up-to-date"],
  vibration: ["Detected", "Clear"],
  window: ["Open", "Closed"],
};

const byClass: Record<string, [emoji: string, code: string]> = {
  battery: ["🔋", "1f50b"],
  door: ["🚪", "1f6aa"],
  energy: ["⚡", "26a1"],
  garage_door: ["🚗", "1f697"],
  humidity: ["💧", "1f4a7"],
  moisture: ["💧", "1f4a7"],
  motion: ["🏃", "1f3c3"],
  power: ["⚡", "26a1"],
  temperature: ["🌡️", "1f321-fe0f"],
  window: ["🪟", "1fa9f"],
};

const byDomain: Record<string, [emoji: string, code: string]> = {
  alarm_control_panel: ["🚨", "1f6a8"],
  climate: ["🌡️", "1f321-fe0f"],
  cover: ["🪟", "1fa9f"],
  device_tracker: ["📍", "1f4cd"],
  fan: ["🌀", "1f300"],
  light: ["💡", "1f4a1"],
  lock: ["🔒", "1f512"],
  media_player: ["📺", "1f4fa"],
  person: ["🧑", "1f9d1"],
  plant: ["🪴", "1fab4"],
  scene: ["🎨", "1f3a8"],
  sun: ["🌅", "1f305"],
  switch: ["🔌", "1f50c"],
  timer: ["⏲️", "23f2-fe0f"],
  vacuum: ["🧹", "1f9f9"],
  weather: ["⛅", "26c5"],
};

const text = (value: unknown) => (typeof value === "string" ? value : "");

/** "not_home" becomes "Not home". Texts that already look right stay as they are. */
export function readable(state: string): string {
  if (!/^[a-z0-9_-]+$/.test(state) || /^\d/.test(state)) return state;
  const words = state.replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const isNumber = (value: string) => /^-?\d+(\.\d+)?$/.test(value);

const rounded = (value: string, decimals: number | null) =>
  decimals === null || !isNumber(value) ? value : String(Number(Number(value).toFixed(decimals)));

/** Follows "forecast.0.temperature" into lists and objects. */
function pick(attributes: Record<string, unknown>, path: string): unknown {
  let value: unknown = attributes;
  for (const key of path.trim().split(".")) {
    if (typeof value !== "object" || value === null) return null;
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}

function attributeText(value: unknown, decimals: number | null): string {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return value.map((item) => attributeText(item, decimals)).join(", ");
  if (typeof value === "object") return "";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return typeof value === "number" ? rounded(String(value), decimals) : readable(String(value));
}

export interface Options {
  name: string;
  attribute: string;
  decimals: number | null;
}

export const isMissing = (state: string) => ["unavailable", "unknown", ""].includes(state);

export function describeEntity(entity: EntityState, options: Options) {
  const { attributes } = entity;
  const [domain = "", id = ""] = entity.entity_id.split(".");
  const deviceClass = text(attributes.device_class);
  const unit = text(attributes.unit_of_measurement);
  const words = domain === "binary_sensor" ? onOff[deviceClass] : undefined;
  const state =
    words && entity.state === "on"
      ? words[0]
      : words && entity.state === "off"
        ? words[1]
        : rounded(readable(entity.state), options.decimals);
  const [emoji, code] = byClass[deviceClass] ?? byDomain[domain] ?? ["🏠", "1f3e0"];
  // Home Assistant writes "21 °C" but "58%".
  const gap = unit && unit !== "%" ? " " : "";
  return {
    name: options.name.trim() || text(attributes.friendly_name) || readable(id),
    state,
    value: `${state}${gap}${unit}`,
    rawState: entity.state,
    unit,
    attribute: options.attribute.trim()
      ? attributeText(pick(attributes, options.attribute), options.decimals)
      : "",
    emoji,
    image: picture(code),
    changedAt: Date.parse(entity.last_changed) || null,
  };
}
