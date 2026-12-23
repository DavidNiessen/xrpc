export type Os = "windows" | "macos" | "linux";

export interface System {
  /** Missing on phones and on anything unknown. */
  os?: Os;
  label?: string;
  arch?: "arm64" | "x64";
}

interface BrandedNavigator extends Navigator {
  userAgentData?: {
    platform: string;
    mobile: boolean;
    getHighEntropyValues(hints: string[]): Promise<{ architecture?: string }>;
  };
}

const labels: Record<Os, string> = { windows: "Windows", macos: "macOS", linux: "Linux" };

/** Only Chromium tells the processor. Safari and Firefox claim Intel on every Mac. */
export async function detectSystem(): Promise<System> {
  const { userAgent, userAgentData: data, maxTouchPoints } = navigator as BrandedNavigator;
  // An iPad calls itself a Mac, but no Mac has a touch screen.
  const tablet = /Macintosh/.test(userAgent) && maxTouchPoints > 1;
  if (data?.mobile || tablet || /Android|iPhone|iPad|Mobile/.test(userAgent)) return {};
  const os = /Windows/.test(userAgent)
    ? "windows"
    : /Macintosh|Mac OS X/.test(userAgent)
      ? "macos"
      : /Linux|X11/.test(userAgent) && !/CrOS/.test(userAgent)
        ? "linux"
        : undefined;
  if (!os) return {};
  const hints = await data?.getHighEntropyValues(["architecture"]).catch(() => undefined);
  const arch = { arm: "arm64", x86: "x64" } as const;
  return { os, label: labels[os], arch: arch[hints?.architecture as keyof typeof arch] };
}
