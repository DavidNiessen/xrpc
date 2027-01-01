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

/**
 * Programs whose play history a plugin may read with the permission `history`. The app has the
 * same list in crates/xrpc-plugins/src/environment/history/mod.rs, held together by
 * testdata/history-apps.json.
 */
export const historyApps = ["djay"] as const;

export type HistoryApp = (typeof historyApps)[number];

export const historyAppNames: Record<HistoryApp, string> = {
  djay: "djay Pro",
};
