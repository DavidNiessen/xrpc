import { examplePresence } from "@xrpc/preview";
import type { PluginManifest, PresenceTemplate, RenderedPresence } from "@xrpc/schema";
import { SITE } from "./site";

/**
 * Pictures that plugins load from elsewhere at runtime. The site makes no
 * requests to other servers, so it holds copies (both sets are MIT licensed).
 */
const copies: [from: RegExp, to: string][] = [
  [/^https:\/\/cdn\.jsdelivr\.net\/npm\/@lobehub\/fluent-emoji-3d@[\d.]+\/assets\//, "emoji/"],
  [/^https:\/\/cdn\.jsdelivr\.net\/npm\/programming-languages-logos@.*\//, "languages/"],
  [/^https:\/\/avatars\.githubusercontent\.com\/.*/, "small/avatar-coral.webp"],
  [/^https:\/\/xrpc\.niessen\.dev\/examples\/([\w-]+)\.png$/, "small/$1.webp"],
];

const examples = `${SITE}/examples/`;

/** Same address on the server and in the browser, wherever the site runs. See middleware.ts. */
export function localPicture(address: string): string {
  let url = address;
  for (const [from, to] of copies) url = url.replace(from, examples + to);
  return import.meta.env.SSR ? url : url.replace(SITE, location.origin);
}

/** The parts of a manifest that a preview needs. */
export type Example = Pick<PluginManifest, "presence" | "variables">;

export const toExample = ({ presence, variables }: Example): Example => ({ presence, variables });

/** The example of a plugin as it is shown on this site. */
export function demoPresence(
  example: Example,
  overrides?: Partial<PresenceTemplate>,
): RenderedPresence {
  const now = Date.now();
  const presence = examplePresence(example as PluginManifest, now, overrides);
  for (const key of ["largeImage", "smallImage"] as const) {
    if (presence[key]) presence[key] = localPicture(presence[key]);
  }
  // Timers sit in the middle of a second, so that the server and the browser agree on the text.
  const anchor = presence.start ?? presence.end;
  if (anchor) {
    const middle = Math.floor(Math.abs(anchor - now) / 1000) * 1000 + 500;
    const shift = now + Math.sign(anchor - now) * middle - anchor;
    if (presence.start) presence.start += shift;
    if (presence.end) presence.end += shift;
  }
  return presence;
}
