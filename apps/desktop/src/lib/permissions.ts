import type { PluginManifest, PluginPermissions } from "@xrpc/schema";

export interface Permission {
  key: string;
  /** Only this one, in the form of the manifest. */
  permissions: PluginPermissions;
  add: (to: PluginPermissions) => PluginPermissions;
  remove: (from: PluginPermissions) => PluginPermissions;
}

/** Takes the permissions of a manifest apart, so that each can have a switch. */
export function splitPermissions(all: PluginPermissions): Permission[] {
  const hosts = (["accessibility", "history", "network", "images"] as const).flatMap((kind) =>
    (all[kind] ?? []).map(
      (host): Permission => ({
        key: `${kind}:${host}`,
        permissions: { [kind]: [host] },
        add: (to) => ({ ...to, [kind]: [...(to[kind] ?? []), host] }),
        remove: (from) => ({ ...from, [kind]: from[kind]?.filter((other) => other !== host) }),
      }),
    ),
  );
  const rest = (["media", "activeWindow", "processes", "system"] as const)
    .filter((key) => all[key])
    .map(
      (key): Permission => ({
        key,
        permissions: { [key]: all[key] },
        add: (to) => ({ ...to, [key]: all[key] }),
        remove: ({ [key]: _, ...from }) => from,
      }),
    );
  return [...hosts, ...rest];
}

/** The settings of a plugin with what the user has put in, for the words about its permissions. */
export function withValues(
  settings: PluginManifest["settings"],
  values: Readonly<Record<string, unknown>>,
): PluginManifest["settings"] {
  return settings.map((setting) =>
    setting.type === "text" && setting.key in values
      ? { ...setting, default: String(values[setting.key] ?? "") }
      : setting,
  );
}
