import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import Lenis from "lenis";
import { calm } from "./motion";

gsap.registerPlugin(ScrollTrigger);

let lenis: Lenis | undefined;

/** Smooth scrolling for pages that tell a story. */
export function startScroll() {
  if (calm() || lenis) return;
  lenis = new Lenis({ lerp: 0.12, anchors: true });
  lenis.on("scroll", ScrollTrigger.update);
  gsap.ticker.add((time) => lenis?.raf(time * 1000));
  gsap.ticker.lagSmoothing(0);
}

export function scrollToPosition(top: number) {
  if (lenis) lenis.scrollTo(top, { duration: 0.9 });
  else scrollTo({ top });
}

/**
 * Calls back with 0 to 1 while the visitor scrolls through a tall section whose
 * content sticks to the window. Without motion the section keeps its final state.
 */
export function onProgress(section: Element, update: (progress: number) => void): () => void {
  if (calm()) return () => {};
  const trigger = ScrollTrigger.create({
    trigger: section,
    start: "top top",
    end: "bottom bottom",
    onUpdate: ({ progress }) => update(progress),
    onRefresh: ({ progress }) => update(progress),
  });
  return () => trigger.kill();
}

export { gsap, ScrollTrigger };
