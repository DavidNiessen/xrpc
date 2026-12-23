/** Whether the visitor asked for less movement. */
export const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Says that the shown presence changed. Fields and headlines answer with a wave. */
export function sendSignal(accent: string) {
  dispatchEvent(new CustomEvent("xrpc:signal", { detail: { accent } }));
}

declare global {
  interface WindowEventMap {
    "xrpc:signal": CustomEvent<{ accent: string }>;
    /** The colours of the page changed. */
    "xrpc:theme": Event;
  }
}
