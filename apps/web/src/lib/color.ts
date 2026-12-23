import { contrast, hexToOklch } from "@xrpc/tokens";

/** Text on a plugin's colour. One of the last two always reaches the contrast of WCAG AA. */
export const textOn = (accent: string) =>
  ["#0c0b0a", "#ffffff"].find((text) => contrast(accent, text) >= 4.5) ?? "#000000";

export const hue = (accent: string) => hexToOklch(accent).h;
