import { useEffect, useRef } from "react";
import { useStore } from "~/lib/store";
import { useTheme } from "~/lib/theme";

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

const rings = [0, 1, 2, 3, 4, 5];

/** Waves that leave the mark. A new presence sends a stronger one. */
function Signal() {
  const shown = useStore(({ live }) => live.shown);
  const key = shown ? `${shown.source}${shown.presence.details}` : "";
  return (
    <div className="signal" data-live={shown ? "" : undefined}>
      {rings.map((ring) => (
        <i key={ring} style={{ "--at": ring } as React.CSSProperties} />
      ))}
      {key ? <b key={key} /> : null}
    </div>
  );
}

/** Lies behind everything, also behind the title bar. */
export function Backdrop() {
  const kind = useTheme((state) => state.theme.backdrop);
  const still = useTheme((state) => state.motion !== "full");
  if (kind === "none") return null;
  return (
    <div className="backdrop" data-kind={kind} aria-hidden="true">
      {kind === "signal" ? <Signal /> : null}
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
