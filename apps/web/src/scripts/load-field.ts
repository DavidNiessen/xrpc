/** Brings the WebGL field in once everything that matters has loaded. */
export function loadField(ready?: () => void) {
  const canvas = document.querySelector<HTMLCanvasElement>("[data-field]");
  const anchor = document.querySelector("[data-anchor]");
  if (!canvas || !anchor) return;
  const start = () =>
    setTimeout(async () => {
      const { startField } = await import("./field");
      startField(canvas, { anchor });
      ready?.();
    }, 80);
  if (document.readyState === "complete") start();
  else addEventListener("load", start, { once: true });
}
