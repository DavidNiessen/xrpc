/** Sources are the presences of the user and the plugins, in one list. */

import type { DiscordState } from "~/bindings/DiscordState";
import type { Snapshot } from "~/bindings/Snapshot";
import type { SourceState } from "~/bindings/SourceState";

export const presenceSource = (id: string) => `presence:${id}`;
export const pluginSource = (id: string) => `plugin:${id}`;

export interface Source {
  id: string;
  kind: "presence" | "plugin";
  key: string;
  name: string;
  icon: string | null;
  enabled: boolean;
}

export function listSources({ order, presences, plugins }: Snapshot): Source[] {
  return order.flatMap((id): Source[] => {
    const [kind, key = ""] = id.split(/:(.*)/);
    if (kind === "presence") {
      const found = presences.find((presence) => presence.id === key);
      if (!found) return [];
      return [{ id, kind, key, name: found.name, icon: null, enabled: found.enabled }];
    }
    const found = plugins.find((plugin) => plugin.id === key);
    if (!found) return [];
    const { name, icon, enabled } = found;
    return [{ id, kind: "plugin", key, name, icon, enabled }];
  });
}

export type Tone = "live" | "ready" | "quiet" | "warn" | "danger";

/** What a state means, in a few words. */
export function describeState(
  state: SourceState | undefined,
  discord: DiscordState,
): { text: string; tone: Tone } {
  switch (state?.state) {
    case "shown":
      return discord.status === "connected"
        ? { text: "On your profile", tone: "live" }
        : { text: "Waits for Discord", tone: "quiet" };
    case "ready":
      return { text: "Ready", tone: "ready" };
    case "waiting":
      return { text: "Waits for its rules", tone: "quiet" };
    case "inactive":
      return { text: "Nothing to show", tone: "quiet" };
    case "starting":
      return { text: "Starting", tone: "quiet" };
    case "needsSettings":
      return { text: "Needs settings", tone: "warn" };
    case "notInstalled":
      return { text: "Not installed", tone: "warn" };
    case "failed":
      return { text: "Tries again soon", tone: "danger" };
    case "stopped":
      return { text: "Stopped after errors", tone: "danger" };
    default:
      return { text: "Off", tone: "quiet" };
  }
}
