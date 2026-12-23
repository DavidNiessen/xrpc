import type { Theme } from "@xrpc/tokens";
import { create } from "zustand";
import type { InstallPreview } from "~/bindings/InstallPreview";
import type { LiveView } from "~/bindings/LiveView";
import type { MarketplaceView } from "~/bindings/MarketplaceView";
import type { Settings } from "~/bindings/Settings";
import type { Snapshot } from "~/bindings/Snapshot";
import type { UpdateStatus } from "~/bindings/UpdateStatus";
import { backend, call } from "./backend";

export interface Toast {
  id: number;
  text: string;
  kind: "info" | "success" | "error";
  action?: { label: string; run: () => void };
}

export interface Backup {
  config?: { theme?: unknown };
}

interface State {
  snapshot: Snapshot;
  live: LiveView;
  update: UpdateStatus;
  autostart: boolean;
  marketplaces: MarketplaceView[] | null;
  /** The plugin whose installation is up for review, or `loading`. */
  install: InstallPreview | "loading" | null;
  /** A backup that waits for a yes, because it replaces everything. */
  backup: Backup | null;
  /** A theme that waits for a yes, because it brings a style sheet. */
  theme: Theme | null;
  drag: "welcome" | "other" | null;
  palette: boolean;
  toasts: Toast[];
}

export const useStore = create<State>()(() => ({
  // Both are here before the first render, see `load`.
  snapshot: null as unknown as Snapshot,
  live: null as unknown as LiveView,
  update: { state: "none" },
  autostart: false,
  marketplaces: null,
  install: null,
  backup: null,
  theme: null,
  drag: null,
  palette: false,
  toasts: [],
}));

export const set = useStore.setState;
export const get = useStore.getState;

let lastToast = 0;

export function toast(text: string, options: Partial<Pick<Toast, "kind" | "action">> = {}) {
  const id = ++lastToast;
  const entry: Toast = { id, text, kind: "info", ...options };
  set(({ toasts }) => ({ toasts: [...toasts.slice(-2), entry] }));
  setTimeout(() => dismiss(id), options.action ? 8000 : 4500);
}

export function dismiss(id: number) {
  set(({ toasts }) => ({ toasts: toasts.filter((entry) => entry.id !== id) }));
}

/** Runs something that can fail and tells the user if it did. */
export async function attempt<T>(work: Promise<T> | (() => Promise<T>)): Promise<T | undefined> {
  try {
    return await (typeof work === "function" ? work() : work);
  } catch (error) {
    toast(typeof error === "string" ? error : String((error as Error)?.message ?? error), {
      kind: "error",
    });
    return undefined;
  }
}

export async function load() {
  await Promise.all([
    backend.listen("snapshot", (snapshot) => set({ snapshot })),
    backend.listen("live", (live) => set({ live })),
    backend.listen("update", (update) => set({ update })),
    backend.listen("drag", (drag) => set({ drag })),
  ]);
  const [snapshot, live, update] = await Promise.all([
    call("snapshot", {}),
    call("live", {}),
    call("update_status", {}),
  ]);
  set({ snapshot, live, update });
  // Asks the system, which can take a moment.
  void call("autostart", {}).then(
    (autostart) => set({ autostart }),
    () => {},
  );
}

export function changeSettings(part: Partial<Settings>) {
  const settings = { ...get().snapshot.settings, ...part };
  // Shown at once. The answer of the Rust part replaces it a moment later.
  set(({ snapshot }) => ({ snapshot: { ...snapshot, settings } }));
  return attempt(call("set_settings", { settings }));
}

export async function loadMarketplaces(refresh = false) {
  const marketplaces = await attempt(call("marketplaces", { refresh }));
  if (marketplaces) set({ marketplaces });
}
