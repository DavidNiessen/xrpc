import { useEffect, useRef } from "react";
import { useStore } from "~/lib/store";
import { useTheme } from "~/lib/theme";
import { useRest, wake } from "./rest";

/** A grid of dots that the pointer pushes aside. */
function Dots({ still }: { still: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const theme = useTheme((state) => state.theme);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the colours of the dots come from the theme
  useEffect(() => {
    const element = canvas.current;
    const context = element?.getContext("2d");
    if (!element || !context) return;
    const gap = 26;
    const reach = 130;
    const pointer = { x: -999, y: -999 };
    const eased = { x: -999, y: -999 };
    let frame = 0;
    const draw = () => {
      frame = 0;
      const ratio = devicePixelRatio;
      const { clientWidth: width, clientHeight: height } = element;
      if (element.width !== width * ratio || element.height !== height * ratio) {
        element.width = width * ratio;
        element.height = height * ratio;
      }
      eased.x += (pointer.x - eased.x) * 0.16;
      eased.y += (pointer.y - eased.y) * 0.16;
      const style = getComputedStyle(document.documentElement);
      const [plain, bright] = ["--x-line-strong", "--x-accent"].map((n) =>
        style.getPropertyValue(n),
      );
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, width, height);
      for (let y = gap / 2; y < height; y += gap) {
        for (let x = gap / 2; x < width; x += gap) {
          const [dx, dy] = [x - eased.x, y - eased.y];
          const distance = Math.hypot(dx, dy) || 1;
          const near = Math.max(0, 1 - distance / reach) ** 2;
          context.fillStyle = (near > 0.04 ? bright : plain) as string;
          context.beginPath();
          const shift = (near * 16) / distance;
          context.arc(x + dx * shift, y + dy * shift, 1.1 + near * 1.6, 0, 7);
          context.fill();
        }
      }
      if (Math.hypot(pointer.x - eased.x, pointer.y - eased.y) > 0.5) request();
    };
    const request = () => {
      frame ||= requestAnimationFrame(draw);
    };
    const move = (event: PointerEvent) => {
      if (eased.x < -500) Object.assign(eased, { x: event.clientX, y: event.clientY });
      Object.assign(pointer, { x: event.clientX, y: event.clientY });
      request();
    };
    request();
    addEventListener("resize", request);
    if (!still) addEventListener("pointermove", move, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      removeEventListener("resize", request);
      removeEventListener("pointermove", move);
    };
  }, [still, theme]);
  return <canvas ref={canvas} />;
}

const RINGS = 6;
/** Seconds that a wave needs from the mark to the edge. */
const JOURNEY = 16;
/** Seconds of the strong wave that announces a new presence. */
const BURST = 1.9;
/** Seconds until the waves have come to a halt, or are up to speed again. */
const EASING = 1.2;
/** Fast screens gain nothing from more than about 70 pictures per second. */
const FRAME = 13;

/**
 * Waves that leave the mark. A new presence sends a stronger one. They move only
 * while there is a presence and somebody is there to see them.
 */
function Signal({ still }: { still: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const theme = useTheme((state) => state.theme);
  const resting = useRest((state) => state.resting);
  const shown = useStore(({ live }) => live.shown);
  const key = shown ? `${shown.source}${shown.presence.details}` : "";
  const waves = useRef({ phase: 0, pace: 0, burst: 1, key: "" });

  useEffect(() => {
    const element = canvas.current;
    const context = element?.getContext("2d");
    if (!element || !context) return;
    const state = waves.current;
    if (state.key !== key) {
      state.key = key;
      if (key && !still) state.burst = 0;
    }
    const goal = key && !still && !resting ? 1 : 0;
    let frame = 0;
    let last = 0;

    const draw = () => {
      const ratio = devicePixelRatio;
      const { clientWidth: width, clientHeight: height } = element;
      const [columns, rows] = [Math.round(width * ratio), Math.round(height * ratio)];
      if (element.width !== columns || element.height !== rows) {
        element.width = columns;
        element.height = rows;
      }
      const reach = Math.max(innerWidth, innerHeight) * 0.55;
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, width, height);
      context.strokeStyle = getComputedStyle(element).color;
      const ring = (radius: number, strength: number, line: number) => {
        context.globalAlpha = strength;
        context.lineWidth = line;
        context.beginPath();
        context.arc(width + reach * 0.07, height * 0.42, radius * reach, 0, 7);
        context.stroke();
      };
      for (let index = 0; index < RINGS; index++) {
        const at = (state.phase + index / RINGS) % 1;
        const strength = at < 0.14 ? at / 0.14 : (1 - at) / 0.86;
        ring(0.06 + at * 0.94, strength * (key ? 0.85 : 0.5), 1.5);
      }
      if (state.burst < 1) {
        const at = 1 - (1 - state.burst) ** 4;
        ring(0.05 + at * 0.95, (1 - at) * 0.8, 5 - at * 2);
      }
    };

    const step = (now: number) => {
      frame = requestAnimationFrame(step);
      if (now - last < FRAME) return;
      // The first picture has no time before it, and after a pause nothing should jump.
      const seconds = last ? Math.min(0.1, (now - last) / 1000) : 0;
      last = now;
      const change = seconds / EASING;
      state.pace += Math.max(-change, Math.min(change, goal - state.pace));
      state.phase = (state.phase + (seconds * theme.motionSpeed * state.pace) / JOURNEY) % 1;
      state.burst = Math.min(1, state.burst + (seconds * theme.motionSpeed) / BURST);
      draw();
      if (!goal && !state.pace && state.burst === 1) cancelAnimationFrame(frame);
    };
    frame = requestAnimationFrame(step);
    const size = new ResizeObserver(draw);
    size.observe(element);
    return () => {
      cancelAnimationFrame(frame);
      size.disconnect();
    };
  }, [key, resting, still, theme]);
  return <canvas ref={canvas} className="signal" />;
}

/** Lies behind everything, also behind the title bar. */
export function Backdrop() {
  const kind = useTheme((state) => state.theme.backdrop);
  const still = useTheme((state) => state.motion !== "full");
  const resting = useRest((state) => state.resting);
  const shown = useStore(({ live }) => live.shown);
  const news = `${shown?.source}${shown?.presence.details}`;
  // biome-ignore lint/correctness/useExhaustiveDependencies: something new is worth a wave
  useEffect(wake, [news]);
  if (kind === "none") return null;
  return (
    <div
      className="backdrop"
      data-kind={kind}
      data-resting={resting ? "" : undefined}
      aria-hidden="true"
    >
      {kind === "signal" ? <Signal still={still} /> : null}
      {kind === "dots" ? <Dots still={still} /> : null}
      {kind === "aurora" ? (
        <>
          <i />
          <i />
          <i />
        </>
      ) : null}
    </div>
  );
}
