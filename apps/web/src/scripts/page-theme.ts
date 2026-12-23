import { type ResolvedMode, type Theme, themeColors } from "@xrpc/tokens";

const KEY = "xrpc-page-theme";

/** Translates a theme of the app into the two colour worlds of the site. */
function pageVariables(theme: Theme): Record<string, string> {
  const dark = themeColors(theme, theme.mode === "black" ? "black" : "dark");
  const light = themeColors(theme, "light" satisfies ResolvedMode);
  const pick = (from: Record<string, string>, name: string) => from[`--x-${name}`] as string;
  return {
    "--ink": pick(dark, "bg"),
    "--ink-raised": pick(dark, "surface"),
    "--ink-fg": pick(dark, "text"),
    "--ink-muted": pick(dark, "muted"),
    "--ink-accent": pick(dark, "accent-text"),
    "--bone": pick(light, "bg"),
    "--bone-raised": pick(light, "surface"),
    "--bone-fg": pick(light, "text"),
    "--bone-muted": pick(light, "muted"),
    "--bone-accent": pick(light, "accent-text"),
    "--pulse": pick(dark, "accent"),
    "--on-pulse": pick(dark, "on-accent"),
    "--live": pick(dark, "live"),
  };
}

export function readPageTheme(): Theme | null {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) ?? "null")?.theme ?? null;
  } catch {
    return null;
  }
}

/** Lasts until the tab is closed. The script in the head of every page puts it on again. */
export function wearPageTheme(theme: Theme) {
  const variables = pageVariables(theme);
  const { style } = document.documentElement;
  for (const [name, value] of Object.entries(variables)) style.setProperty(name, value);
  sessionStorage.setItem(KEY, JSON.stringify({ theme, variables }));
  dispatchEvent(new Event("xrpc:theme"));
}

export function forgetPageTheme() {
  const { style } = document.documentElement;
  for (const name of [...style]) {
    if (/^--(ink|bone|pulse|on-pulse|live)/.test(name)) style.removeProperty(name);
  }
  sessionStorage.removeItem(KEY);
  dispatchEvent(new Event("xrpc:theme"));
}
