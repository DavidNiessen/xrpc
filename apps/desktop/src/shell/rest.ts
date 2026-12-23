import { create } from "zustand";

/** How long the app stays lively after somebody used it. */
const PATIENCE = 8_000;

/**
 * What moves only for decoration does so while somebody is there. An open window
 * that nobody uses then draws nothing and costs nothing.
 */
export const useRest = create<{ resting: boolean }>()(() => ({ resting: false }));

let focused = true;
let timer: ReturnType<typeof setTimeout> | undefined;

function rest() {
  clearTimeout(timer);
  timer = undefined;
  useRest.setState({ resting: true });
}

/** Call this for everything worth a little motion. */
export function wake() {
  if (!focused) return;
  clearTimeout(timer);
  timer = setTimeout(rest, PATIENCE);
  if (useRest.getState().resting) useRest.setState({ resting: false });
}

export function setFocused(next: boolean) {
  focused = next;
  if (focused) wake();
  else rest();
}

for (const event of ["pointermove", "pointerdown", "wheel", "keydown"]) {
  addEventListener(event, wake, { passive: true });
}
wake();
