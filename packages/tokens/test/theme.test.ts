import { describe, expect, it } from "vitest";
import {
  contrast,
  defaultTheme,
  hexToOklch,
  normalizeTheme,
  oklchToHex,
  type ResolvedMode,
  themeColors,
  themePresets,
} from "../src/index";

describe("colour conversion", () => {
  it.each(["#ff4f2b", "#0c0b0a", "#ffffff", "#5865f2", "#00ff00"])("round-trips %s", (hex) => {
    expect(oklchToHex(hexToOklch(hex))).toBe(hex);
  });
});

describe("themeColors", () => {
  const accents = ["#000000", "#ffffff", "#ffff00", "#0000ff", "#777777"].map((accent) => ({
    ...defaultTheme,
    accent,
  }));
  const themes = [...themePresets.map(({ theme }) => ({ ...defaultTheme, ...theme })), ...accents];
  const modes: ResolvedMode[] = ["dark", "light", "black"];

  it("keeps text readable for every preset and for extreme accents", () => {
    for (const theme of themes) {
      for (const mode of modes) {
        const colors = themeColors(theme, mode) as Record<string, string>;
        const pair = (a: string, b: string) => contrast(colors[a] ?? "", colors[b] ?? "");
        const context = `${theme.accent} ${mode}`;
        for (const surface of ["--x-bg", "--x-surface", "--x-raised"]) {
          expect(pair("--x-text", surface), context).toBeGreaterThan(10);
          expect(pair("--x-muted", surface), context).toBeGreaterThan(4);
        }
        expect(pair("--x-accent-text", "--x-raised"), context).toBeGreaterThanOrEqual(4.5);
        expect(pair("--x-on-accent", "--x-accent"), context).toBeGreaterThan(4);
      }
    }
  });
});

describe("normalizeTheme", () => {
  it("replaces invalid values and keeps valid ones", () => {
    const theme = normalizeTheme({ mode: "neon", accent: "red", radius: 99, density: "roomy" });
    expect(theme).toMatchObject({ mode: "system", accent: "#ff4f2b", radius: 2, density: "roomy" });
    expect(normalizeTheme(null)).toEqual(defaultTheme);
  });
});
