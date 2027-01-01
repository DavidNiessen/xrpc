/** Words for what a manifest says, the same in the app and on the website. */
import { historyAppNames, readableAppNames } from "./apps";
import type { Category, PluginManifest } from "./manifest";

export const categoryNames: Record<Category, string> = {
  music: "Music",
  video: "Video",
  games: "Games",
  development: "Development",
  productivity: "Productivity",
  system: "System",
  social: "Social",
  "smart-home": "Smart home",
  fun: "Fun",
  other: "Other",
};

export const platformNames = { windows: "Windows", macos: "macOS", linux: "Linux" } as const;

/** What a plugin may do, in words that need no knowledge of the manifest. */
export function explainPermissions({
  permissions,
  settings,
}: Pick<PluginManifest, "permissions" | "settings">): { title: string; text: string }[] {
  const list: { title: string; text: string }[] = [];
  const find = (host: string) => {
    const key = /^\{settings\.(.+)\}$/.exec(host)?.[1];
    return settings.find((setting) => setting.key === key);
  };
  // First, because it reaches furthest.
  for (const app of permissions.accessibility ?? []) {
    list.push({
      title: `Read the window of ${readableAppNames[app]}`,
      text: "Texts and controls in its main window, the way a screen reader does. Lists and password fields are left out, and nothing can be pressed or changed.",
    });
  }
  for (const app of permissions.history ?? []) {
    list.push({
      title: `Read the play history of ${historyAppNames[app]}`,
      text: "Title, artist, tempo, key, deck and start of the tracks played in the last twelve hours, and whether it plays right now. Nothing else from its library, and nothing can be changed.",
    });
  }
  for (const host of permissions.network ?? []) {
    const setting = find(host);
    if (!setting) {
      list.push({
        title: `Connect to ${host}`,
        text: "Over HTTPS. Every other host is refused.",
      });
      continue;
    }
    const address = "default" in setting && setting.default ? String(setting.default) : null;
    list.push({
      title: address ? `Connect to ${address}` : "Connect to a server you enter",
      text: address
        ? `Or to another address that you put into “${setting.label}”. It may be inside your own network.`
        : `The one in the setting “${setting.label}”. It may be inside your own network.`,
    });
  }
  for (const host of permissions.images ?? []) {
    const setting = find(host);
    if (setting) {
      list.push({
        title: "Show pictures you choose",
        text: `From the addresses in the setting “${setting.label}”.`,
      });
      continue;
    }
    list.push({
      title: host === "*" ? "Show pictures from anywhere" : `Show pictures from ${host}`,
      text: "Discord and this app load them there. Their address can tell that server what is shown.",
    });
  }
  if (permissions.media) {
    list.push({
      title: "See what is playing",
      text: "Title, artist, album, position and player of the media sessions on this computer.",
    });
  }
  if (permissions.activeWindow) {
    list.push({
      title: "See the window in front",
      text: "Its title and the name of the program. Not what is inside.",
    });
  }
  if (permissions.processes === "*") {
    list.push({
      title: "See all running programs",
      text: "Their names, nothing else about them.",
    });
  } else if (permissions.processes) {
    const { length } = permissions.processes;
    list.push({
      title: "Check whether certain programs run",
      text: `Only the ${length} names in its manifest, nothing about other programs.`,
    });
  }
  if (permissions.system) {
    list.push({
      title: "Read system figures",
      text: "Processor, memory, battery, uptime and the name of the operating system.",
    });
  }
  return list;
}
