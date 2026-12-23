/**
 * Turns a template and variables into what Discord accepts. Same rules as
 * crates/xrpc-core/src/render.rs, checked by testdata/render.json.
 */
import type { ActivityType, PresenceTemplate, StatusDisplay } from "./presence";
import { renderTemplate, type Variables } from "./template";

export interface RenderedPresence {
  type: ActivityType;
  name?: string;
  statusDisplay?: StatusDisplay;
  details?: string;
  detailsUrl?: string;
  state?: string;
  stateUrl?: string;
  largeImage?: string;
  largeText?: string;
  largeUrl?: string;
  smallImage?: string;
  smallText?: string;
  smallUrl?: string;
  buttons: { label: string; url: string }[];
  /** Unix milliseconds. */
  start?: number;
  end?: number;
  party?: [size: number, max: number];
}

export interface RenderClock {
  /** When the source became active. */
  since: number;
  /** The most recent local midnight. */
  midnight: number;
}

export const limits = { text: 128, label: 32, url: 512, image: 256, buttons: 2 } as const;

const cut = (value: string, limit: number) => {
  const chars = [...value];
  return chars.length <= limit
    ? value
    : `${chars
        .slice(0, limit - 1)
        .join("")
        .trimEnd()}…`;
};

function isWebUrl(value: string, limit: number): boolean {
  return /^https?:\/\/[^\s/?#]+([/?#]\S*)?$/i.test(value) && [...value].length <= limit;
}

export function renderPresence(
  template: PresenceTemplate,
  variables: Variables,
  clock: RenderClock,
): RenderedPresence {
  const raw = (source: string | undefined) => (source ? renderTemplate(source, variables) : "");
  /** Discord rejects texts of a single character, so those get an invisible second one. */
  const text = (source: string | undefined) => {
    const value = cut(raw(source), limits.text);
    if (!value) return undefined;
    return [...value].length === 1 ? `${value}\u2800` : value;
  };
  const link = (source: string | undefined) => {
    const value = raw(source);
    return isWebUrl(value, limits.url) ? value : undefined;
  };
  const image = (source: string | undefined) => {
    const value = raw(source);
    if (!value) return undefined;
    if (value.includes("://")) return isWebUrl(value, limits.image) ? value : undefined;
    return /^[\w:.-]+$/.test(value) && value.length <= limits.image ? value : undefined;
  };
  const integer = (source: string | undefined) => {
    const value = raw(source);
    return /^\d{1,15}(\.\d+)?$/.test(value) ? Math.floor(Number(value)) : undefined;
  };

  const result: RenderedPresence = { type: template.type, buttons: [] };
  const set = <K extends keyof RenderedPresence>(
    key: K,
    value: RenderedPresence[K] | undefined,
  ) => {
    if (value !== undefined) result[key] = value;
  };
  set("name", text(template.name));
  set("statusDisplay", template.statusDisplay);
  set("details", text(template.details));
  if (result.details) set("detailsUrl", link(template.detailsUrl));
  set("state", text(template.state));
  if (result.state) set("stateUrl", link(template.stateUrl));
  set("largeImage", image(template.largeImage));
  set("largeText", text(template.largeText));
  if (result.largeImage) set("largeUrl", link(template.largeUrl));
  set("smallImage", image(template.smallImage));
  if (result.smallImage) {
    set("smallText", text(template.smallText));
    set("smallUrl", link(template.smallUrl));
  }

  for (const button of template.buttons ?? []) {
    const label = cut(raw(button.label), limits.label);
    const url = link(button.url);
    if (label && url && result.buttons.length < limits.buttons) result.buttons.push({ label, url });
  }

  const timestamps = template.timestamps;
  if (timestamps?.mode === "session") result.start = clock.since;
  if (timestamps?.mode === "clock") result.start = clock.midnight;
  if (timestamps?.mode === "custom") {
    const start = integer(timestamps.start);
    const end = integer(timestamps.end);
    if (start) result.start = start;
    if (end && (!start || end > start)) result.end = end;
  }

  if (template.party) {
    const size = integer(template.party.size);
    const max = integer(template.party.max);
    if (size && max && max >= size) result.party = [size, max];
  }
  return result;
}
