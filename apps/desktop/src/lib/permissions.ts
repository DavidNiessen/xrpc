import type { PluginPermissions } from "@xrpc/schema";

export interface Permission {
  key: string;
  /** Only this one, in the form of the manifest. */
  permissions: PluginPermissions;
  add: (to: PluginPermissions) => PluginPermissions;
  remove: (from: PluginPermissions) => PluginPermissions;
}

/** Takes the permissions of a manifest apart, so that each can have a switch. */
export function splitPermissions(all: PluginPermissions): Permission[] {
  const hosts = (all.network ?? []).map(
    (host): Permission => ({
      key: `network:${host}`,
      permissions: { network: [host] },
      add: (to) => ({ ...to, network: [...(to.network ?? []), host] }),
      remove: (from) => ({ ...from, network: from.network?.filter((other) => other !== host) }),
    }),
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
