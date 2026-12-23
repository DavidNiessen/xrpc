import { contrast, hexToOklch } from "@xrpc/tokens";

/** Ink or bone, whichever reads better. */
export const textOn = (accent: string) =>
  contrast(accent, "#0c0b0a") >= contrast(accent, "#f3efe8") ? "#0c0b0a" : "#f3efe8";

export const hue = (accent: string) => hexToOklch(accent).h;
