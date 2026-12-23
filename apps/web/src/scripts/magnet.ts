import { calm } from "./motion";

/** Buttons lean towards the pointer and spring back when it leaves. */
export function startMagnets() {
  if (calm() || !matchMedia("(hover: hover)").matches) return;
  for (const element of document.querySelectorAll<HTMLElement>("[data-magnetic]")) {
    element.addEventListener("pointermove", (event) => {
      const box = element.getBoundingClientRect();
      const x = (event.clientX - box.left) / box.width - 0.5;
      const y = (event.clientY - box.top) / box.height - 0.5;
      element.style.transition = "translate 120ms linear";
      element.style.translate = `${(x * 14).toFixed(1)}px ${(y * 10).toFixed(1)}px`;
    });
    element.addEventListener("pointerleave", () => {
      element.style.transition = "translate 620ms var(--x-ease-spring)";
      element.style.translate = "0 0";
    });
  }
}
