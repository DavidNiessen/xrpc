import {
  type ActivityType,
  type PluginManifest,
  type PresenceTemplate,
  type RenderedPresence,
  renderPresence,
  type Variables,
} from "@xrpc/schema";

export const verbs: Record<ActivityType, string> = {
  playing: "Playing",
  listening: "Listening to",
  watching: "Watching",
  competing: "Competing in",
};

/** The line above the card. Games are only called "Playing", their name is part of the card. */
export function headline(presence: RenderedPresence, fallback: string): string {
  if (presence.type === "playing") return verbs.playing;
  return `${verbs[presence.type]} ${presence.name ?? fallback}`;
}

export function formatTimer(milliseconds: number): string {
  const total = Math.max(0, Math.floor(milliseconds / 1000));
  const pad = (value: number) => String(value).padStart(2, "0");
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  return hours
    ? `${hours}:${pad(minutes)}:${pad(total % 60)}`
    : `${pad(minutes)}:${pad(total % 60)}`;
}

/** Values for a preview of a plugin that is not running, with timers that look alive. */
export function exampleVariables(manifest: PluginManifest, now: number): Variables {
  const variables: Variables = Object.fromEntries(
    manifest.variables.map((variable) => [variable.key, variable.example]),
  );
  const timestamps = manifest.presence.timestamps;
  const key = (source: string | undefined) => /^\{(\w+)\}$/.exec(source ?? "")?.[1];
  const [start, end] = [key(timestamps?.start), key(timestamps?.end)];
  const length = Number(variables.duration) || 214_000;
  const elapsed = Math.round(length * 0.35);
  if (start) variables[start] = now - elapsed;
  if (end) variables[end] = now - elapsed + length;
  return variables;
}

export function examplePresence(
  manifest: PluginManifest,
  now: number,
  overrides: Partial<PresenceTemplate> = {},
): RenderedPresence {
  const template = { ...manifest.presence, ...overrides };
  const clock = { since: now - 754_000, midnight: new Date(now).setHours(0, 0, 0, 0) };
  const presence = renderPresence(template, exampleVariables(manifest, now), clock);
  if (!presence.buttons.length && !overrides.buttons) {
    presence.buttons.push({ label: "Get xrpc", url: "https://xrpc.niessen.dev" });
  }
  return presence;
}
