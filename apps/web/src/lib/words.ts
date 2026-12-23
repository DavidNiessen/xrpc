import type { Category, PluginManifest } from "@xrpc/schema";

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
}: PluginManifest): { title: string; text: string }[] {
  const list: { title: string; text: string }[] = [];
  for (const host of permissions.network ?? []) {
    const key = /^\{settings\.(.+)\}$/.exec(host)?.[1];
    const label = settings.find((setting) => setting.key === key)?.label;
    list.push(
      key
        ? {
            title: "Connect to a server you enter",
            text: `The one in the setting “${label}”. It may be inside your own network.`,
          }
        : { title: `Connect to ${host}`, text: "Over HTTPS. Every other host is refused." },
    );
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

export const formatBytes = (bytes: number) => `${(bytes / 1024).toFixed(1)} KB`;

export const formatDate = (date: string) =>
  new Date(date).toLocaleDateString("en", { dateStyle: "long", timeZone: "UTC" });
