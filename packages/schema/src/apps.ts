/**
 * Programs whose window a plugin may read with the permission `accessibility`. The app has the
 * same list in crates/xrpc-plugins/src/environment/screen/mod.rs, and testdata/apps.json holds
 * both to it. It is closed on purpose: a plugin should never be able to name a browser.
 */
export const readableApps = ["rekordbox"] as const;

export type ReadableApp = (typeof readableApps)[number];

export const readableAppNames: Record<ReadableApp, string> = {
  rekordbox: "rekordbox",
};
