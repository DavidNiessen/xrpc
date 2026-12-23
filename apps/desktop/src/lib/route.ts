/** Pages live in the hash of the address, so that back and forward just work. */
import { useSyncExternalStore } from "react";

export const pages = [
  "now",
  "presences",
  "plugins",
  "marketplace",
  "appearance",
  "settings",
] as const;
export type Page = (typeof pages)[number];

export interface Route {
  page: Page;
  /** What is open on the page, for example the id of a plugin. */
  parts: string[];
}

function parse(hash: string): Route {
  const [page, ...parts] = hash.replace(/^#\/?/, "").split("/").map(decodeURIComponent);
  return { page: pages.includes(page as Page) ? (page as Page) : "now", parts };
}

let current = parse(location.hash);
const listeners = new Set<() => void>();
addEventListener("hashchange", () => {
  current = parse(location.hash);
  for (const listener of listeners) listener();
});

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const useRoute = () => useSyncExternalStore(subscribe, () => current);

export const href = (page: Page, ...parts: string[]) =>
  `#/${[page, ...parts].map(encodeURIComponent).join("/")}`;

export function go(page: Page, ...parts: string[]) {
  location.hash = href(page, ...parts);
}
