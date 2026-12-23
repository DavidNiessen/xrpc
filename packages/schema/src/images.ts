/**
 * Which pictures a plugin may show. Their address goes to Discord and to the
 * host, so it could carry data out like any request. Same rules as
 * crates/xrpc-plugins/src/http.rs, checked by testdata/images.json.
 */
import type { PluginPermissions } from "./manifest";
import type { PresenceTemplate } from "./presence";
import type { RenderedPresence } from "./render";

interface Address {
  protocol: string;
  hostname: string;
  port: string;
}

// Plugins are checked without the types of a browser, and they see this file.
const { URL: Url } = globalThis as unknown as { URL: new (address: string) => Address };

const parse = (address: string): Address | null => {
  try {
    return new Url(address);
  } catch {
    return null;
  }
};

/** The host of an address in a template, unless a value takes part in it. */
function literalHost(template: string): string | null {
  const [head = ""] = template.split("{");
  const rest = head.split("://")[1];
  if (rest === undefined || (head.length < template.length && !/[/?#]/.test(rest))) return null;
  return parse(head)?.hostname || null;
}

/**
 * Whether a picture may be shown. `written` is what the user put into the field,
 * if they did: a host in there is their own choice.
 */
export function allowsImage(
  { network = [], images = [] }: PluginPermissions,
  settings: Readonly<Record<string, unknown>>,
  address: string,
  written?: string | null,
): boolean {
  const url = parse(address);
  // Without an address it is the key of a picture that was uploaded to Discord.
  if (!url) return !address.includes("://");
  if (!url.hostname || images.includes("*")) return true;
  if (written && literalHost(written) === url.hostname) return true;
  return [...network, ...images].some((pattern) => {
    const key = /^\{settings\.(.+)\}$/.exec(pattern)?.[1];
    if (key) {
      return [settings[key]].flat().some((entry) => {
        const text = typeof entry === "string" ? entry.trim() : "";
        const own = text && parse(text.includes("://") ? text : `http://${text}`);
        return own && own.hostname === url.hostname && (!own.port || own.port === url.port);
      });
    }
    if (url.protocol !== "https:") return false;
    return pattern.startsWith("*.")
      ? url.hostname.endsWith(pattern.slice(1))
      : url.hostname === pattern;
  });
}

/** Takes out the pictures that a plugin has no permission for. */
export function limitImages(
  presence: RenderedPresence,
  permissions: PluginPermissions,
  settings: Readonly<Record<string, unknown>>,
  written: Partial<PresenceTemplate> = {},
): RenderedPresence {
  const { largeImage, smallImage } = presence;
  const result = { ...presence };
  if (largeImage && !allowsImage(permissions, settings, largeImage, written.largeImage)) {
    delete result.largeImage;
    delete result.largeUrl;
  }
  if (smallImage && !allowsImage(permissions, settings, smallImage, written.smallImage)) {
    delete result.smallImage;
    delete result.smallText;
    delete result.smallUrl;
  }
  return result;
}
