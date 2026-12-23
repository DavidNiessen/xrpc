import { findRequest, normalizeTheme, resolveMode, type Theme, themeVariables } from "@xrpc/tokens";
import { create } from "zustand";
import { backend, call } from "./backend";
import { attempt } from "./store";

const dark = matchMedia("(prefers-color-scheme: dark)");
const reduced = matchMedia("(prefers-reduced-motion: reduce)");

export type Motion = "full" | "calm" | "off";

interface ThemeState {
  theme: Theme;
  motion: Motion;
}

export const useTheme = create<ThemeState>()(() => ({
  theme: normalizeTheme(backend.start.theme),
  motion: "full",
}));

const variables = document.createElement("style");
const own = document.createElement("style");

/** Dresses the page in the theme. */
function wear(theme: Theme) {
  const root = document.documentElement;
  const mode = resolveMode(theme.mode, dark.matches);
  // A sheet and not the style attribute, which no sheet of the user could win against.
  const lines = Object.entries(themeVariables(theme, mode)).map(
    ([name, value]) => `${name}: ${value};`,
  );
  variables.textContent = `:root { ${lines.join(" ")} }`;
  const motion = theme.motion === "system" ? (reduced.matches ? "off" : "full") : theme.motion;
  root.dataset.mode = mode;
  root.dataset.motion = motion;
  root.dataset.density = theme.density;
  root.style.colorScheme = mode === "light" ? "light" : "dark";
  // Last in the document, so that it wins at the same specificity.
  if (!own.isConnected || own.nextSibling) document.head.append(variables, own);
  // A style sheet that can reach the web could tell a server what is typed here.
  const css = findRequest(theme.customCss) ? "" : theme.customCss;
  if (own.textContent !== css) own.textContent = css;
  useTheme.setState({ theme, motion });
}

let saving: ReturnType<typeof setTimeout> | undefined;

function save(theme: Theme) {
  clearTimeout(saving);
  // A slider changes the theme with every pixel. One write at the end is enough.
  saving = setTimeout(() => void attempt(call("set_theme", { theme })), 250);
}

export function changeTheme(part: Partial<Theme>) {
  const theme = normalizeTheme({ ...useTheme.getState().theme, ...part });
  wear(theme);
  save(theme);
}

/** Changes the theme in a growing circle around the pointer, where the web view can do that. */
export function revealTheme(part: Partial<Theme>, from?: { clientX: number; clientY: number }) {
  if (!from || !document.startViewTransition || useTheme.getState().motion !== "full") {
    changeTheme(part);
    return;
  }
  // The keyboard reports the corner of the screen.
  const [x, y] = from.clientX || from.clientY ? [from.clientX, from.clientY] : [innerWidth / 2, 0];
  const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  const root = document.documentElement;
  root.dataset.reveal = "";
  const transition = document.startViewTransition(() => changeTheme(part));
  void transition.ready.then(() => {
    root.animate(
      { clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
      {
        duration: 520 / useTheme.getState().theme.motionSpeed,
        easing: "cubic-bezier(0.65, 0, 0.35, 1)",
        pseudoElement: "::view-transition-new(root)",
      },
    );
  });
  void transition.finished.finally(() => delete root.dataset.reveal);
}

/** Takes over what the Rust part says, for example after a backup was read. */
export function adoptTheme(input: unknown) {
  const next = normalizeTheme(input);
  if (JSON.stringify(next) !== JSON.stringify(useTheme.getState().theme)) wear(next);
}

export function startTheme() {
  wear(useTheme.getState().theme);
  const again = () => wear(useTheme.getState().theme);
  dark.addEventListener("change", again);
  reduced.addEventListener("change", again);
}
