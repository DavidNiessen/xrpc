import { contrast, hexToOklch, isHex, oklchToHex, readableOn } from "./color";

export const themeModes = ["system", "dark", "light", "black"] as const;
export const densities = ["compact", "cozy", "roomy"] as const;
export const motionLevels = ["system", "full", "calm", "off"] as const;
export const backdrops = ["signal", "aurora", "dots", "none"] as const;
export const interfaceFonts = ["geist", "system", "anybody", "mono"] as const;
export const navigationStyles = ["full", "rail"] as const;

export interface Theme {
  mode: (typeof themeModes)[number];
  accent: string;
  /** Hue the neutral colours lean towards. */
  tint: string;
  /** 0 is plain grey, 1 is clearly coloured. */
  tintStrength: number;
  /** 0 is standard, 1 is highest contrast. */
  contrast: number;
  /** Multiplies every corner radius. */
  radius: number;
  density: (typeof densities)[number];
  font: (typeof interfaceFonts)[number];
  fontScale: number;
  /** Width axis of display type, 50 to 150. */
  displayWidth: number;
  motion: (typeof motionLevels)[number];
  /** Multiplies animation speed. */
  motionSpeed: number;
  backdrop: (typeof backdrops)[number];
  backdropStrength: number;
  navigation: (typeof navigationStyles)[number];
  customCss: string;
}

export const defaultTheme: Theme = {
  mode: "system",
  accent: "#ff4f2b",
  tint: "#ff9a5c",
  tintStrength: 0.35,
  contrast: 0.2,
  radius: 1,
  density: "cozy",
  font: "geist",
  fontScale: 1,
  displayWidth: 118,
  motion: "system",
  motionSpeed: 1,
  backdrop: "signal",
  backdropStrength: 0.6,
  navigation: "full",
  customCss: "",
};

export interface ThemePreset {
  id: string;
  name: string;
  theme: Partial<Theme>;
}

export const themePresets: ThemePreset[] = [
  { id: "pulse", name: "Pulse", theme: {} },
  {
    id: "tidal",
    name: "Tidal",
    theme: { accent: "#36c5d9", tint: "#3b82f6", tintStrength: 0.6, backdrop: "aurora" },
  },
  {
    id: "moss",
    name: "Moss",
    theme: { accent: "#9bd34a", tint: "#6b8f3a", tintStrength: 0.7, displayWidth: 90 },
  },
  {
    id: "orchid",
    name: "Orchid",
    theme: {
      accent: "#e86bd0",
      tint: "#a855f7",
      tintStrength: 0.6,
      backdrop: "aurora",
      radius: 1.4,
    },
  },
  {
    id: "paper",
    name: "Paper",
    theme: {
      mode: "light",
      accent: "#1f1d1a",
      tint: "#c8a86b",
      tintStrength: 0.8,
      radius: 0.4,
      backdrop: "none",
    },
  },
  {
    id: "terminal",
    name: "Terminal",
    theme: {
      mode: "black",
      accent: "#4be38a",
      tint: "#4be38a",
      tintStrength: 0.15,
      radius: 0,
      font: "mono",
      density: "compact",
      displayWidth: 75,
      backdrop: "dots",
    },
  },
  {
    id: "blurple",
    name: "Blurple",
    theme: { accent: "#7b86f8", tint: "#5865f2", tintStrength: 0.45, displayWidth: 100 },
  },
  {
    id: "mono",
    name: "Mono",
    theme: { accent: "#f3efe8", tint: "#808080", tintStrength: 0, backdrop: "none", radius: 0.6 },
  },
];

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** Accepts anything, for example an imported file, and returns a usable theme. */
export function normalizeTheme(input: unknown): Theme {
  const source = (typeof input === "object" && input !== null ? input : {}) as Record<
    string,
    unknown
  >;
  const oneOf = <T extends string>(key: keyof Theme, allowed: readonly T[]): T =>
    allowed.includes(source[key] as T) ? (source[key] as T) : (defaultTheme[key] as T);
  const number = (key: keyof Theme, low: number, high: number) =>
    typeof source[key] === "number" && Number.isFinite(source[key])
      ? clamp(source[key] as number, low, high)
      : (defaultTheme[key] as number);
  const color = (key: keyof Theme) =>
    typeof source[key] === "string" && isHex(source[key] as string)
      ? (source[key] as string).toLowerCase()
      : (defaultTheme[key] as string);
  return {
    mode: oneOf("mode", themeModes),
    accent: color("accent"),
    tint: color("tint"),
    tintStrength: number("tintStrength", 0, 1),
    contrast: number("contrast", 0, 1),
    radius: number("radius", 0, 2),
    density: oneOf("density", densities),
    font: oneOf("font", interfaceFonts),
    fontScale: number("fontScale", 0.85, 1.3),
    displayWidth: number("displayWidth", 50, 150),
    motion: oneOf("motion", motionLevels),
    motionSpeed: number("motionSpeed", 0.5, 2),
    backdrop: oneOf("backdrop", backdrops),
    backdropStrength: number("backdropStrength", 0, 1),
    navigation: oneOf("navigation", navigationStyles),
    customCss:
      typeof source.customCss === "string"
        ? source.customCss.slice(0, 50_000)
        : defaultTheme.customCss,
  };
}

export type ResolvedMode = Exclude<Theme["mode"], "system">;

export function resolveMode(mode: Theme["mode"], systemDark: boolean): ResolvedMode {
  if (mode === "system") return systemDark ? "dark" : "light";
  return mode;
}

const fontStacks: Record<Theme["font"], string> = {
  geist: '"Geist Variable", system-ui, sans-serif',
  system: 'system-ui, "Segoe UI Variable", "Segoe UI", sans-serif',
  anybody: '"Anybody Variable", system-ui, sans-serif',
  mono: '"Geist Mono Variable", ui-monospace, monospace',
};

const surfaceLightness = {
  dark: { bg: 0.158, surface: 0.196, raised: 0.236, overlay: 0.262 },
  black: { bg: 0, surface: 0.135, raised: 0.185, overlay: 0.21 },
  light: { bg: 0.952, surface: 0.984, raised: 1, overlay: 1 },
} as const;

/** Every colour variable of a theme. Text colours always meet their contrast target. */
export function themeColors(theme: Theme, mode: ResolvedMode): Record<string, string> {
  const dark = mode !== "light";
  const { h } = hexToOklch(theme.tint);
  const chroma = theme.tintStrength * (dark ? 0.028 : 0.03);
  const neutral = (l: number, scale = 1) => oklchToHex({ l, c: chroma * scale, h });
  const levels = surfaceLightness[mode];
  const bg = neutral(levels.bg);
  const surface = neutral(levels.surface);
  const raised = neutral(levels.raised, dark ? 1 : 0.4);
  const boost = theme.contrast;
  const text = neutral(dark ? 0.95 + boost * 0.05 : 0.2 - boost * 0.12);
  // Text stands on the page as well as on cards, and either can be the harder one.
  const readable = (color: string, ratio: number) =>
    readableOn(readableOn(color, raised, ratio), bg, ratio);
  const muted = readable(neutral(dark ? 0.72 + boost * 0.12 : 0.48 - boost * 0.12), 5.4);
  const faint = readable(neutral(dark ? 0.58 + boost * 0.12 : 0.6 - boost * 0.12), 4.6);
  const lineAlpha = (dark ? 0.1 : 0.12) + boost * 0.14;
  const line = (alpha: number) =>
    `color-mix(in oklab, ${text} ${Math.round(alpha * 100)}%, transparent)`;
  const accentText = readable(theme.accent, 4.7);
  const ink = "#0c0b0a";
  const onAccent =
    contrast(theme.accent, ink) >= contrast(theme.accent, "#ffffff") ? ink : "#ffffff";
  // An accent close to the surface would vanish as a fill, so it is moved until it stands out.
  const accent = readableOn(theme.accent, surface, 1.9);
  const signal = (hue: number, c: number) =>
    readable(oklchToHex({ l: dark ? 0.8 : 0.52, c, h: hue }), 4.7);
  return {
    "--x-bg": bg,
    "--x-surface": surface,
    "--x-raised": raised,
    "--x-overlay": neutral(levels.overlay, dark ? 1 : 0.4),
    "--x-text": text,
    "--x-muted": muted,
    "--x-faint": faint,
    "--x-line": line(lineAlpha),
    "--x-line-strong": line(lineAlpha * 2),
    "--x-hover": line(dark ? 0.06 : 0.05),
    "--x-accent": accent,
    "--x-accent-text": accentText,
    "--x-on-accent":
      accent === theme.accent ? onAccent : contrast(accent, ink) >= 4.5 ? ink : "#ffffff",
    "--x-accent-soft": `color-mix(in oklab, ${accent} 16%, transparent)`,
    "--x-live": signal(158, 0.15),
    "--x-warn": signal(80, 0.15),
    "--x-danger": signal(22, 0.17),
  };
}

const densityScale = { compact: 0.82, cozy: 1, roomy: 1.18 } as const;

export function themeVariables(theme: Theme, mode: ResolvedMode): Record<string, string> {
  return {
    ...themeColors(theme, mode),
    "--x-radius": String(theme.radius),
    "--x-density": String(densityScale[theme.density]),
    "--x-font-scale": String(theme.fontScale),
    "--x-font": fontStacks[theme.font],
    "--x-display-width": String(theme.displayWidth),
    "--x-speed": String(theme.motionSpeed),
    "--x-backdrop": String(theme.backdropStrength),
  };
}
