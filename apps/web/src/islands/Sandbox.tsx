import "./sandbox.css";
import { useEffect, useRef, useState } from "react";
import { calm } from "~/scripts/motion";

type Grant = "media" | "network";

interface Attempt {
  text: string;
  /** Permission that lets it pass. Without one there is no way through. */
  needs?: Grant;
  refused: string;
}

const attempts: Attempt[] = [
  { text: "media.current()", needs: "media", refused: "media was taken away" },
  { text: "GET itunes.apple.com", needs: "network", refused: "host was taken away" },
  { text: "GET ads.example.com", refused: "host was never declared" },
  { text: "open ~/Documents", refused: "there is no file access at all" },
  { text: "media.sessions()", needs: "media", refused: "media was taken away" },
  { text: "GET 192.168.1.1", refused: "local addresses are off limits" },
  { text: "window.active()", refused: "permission was never declared" },
];

const grants: { key: Grant; title: string; text: string }[] = [
  { key: "media", title: "See what is playing", text: "Title, artist, position and player" },
  { key: "network", title: "Connect to itunes.apple.com", text: "To look up covers and links" },
];

/** Where the tip of the left arc stands, in percent of the stage. */
const TIP = 47;
const DEPTH = 13;
const left = (bend: number) => `M${TIP - DEPTH} 5Q${TIP + DEPTH + bend * 2} 50 ${TIP - DEPTH} 95`;
const right = (bend: number) =>
  `M${TIP + DEPTH + 14} 5Q${TIP - DEPTH + 14 + bend} 50 ${TIP + DEPTH + 14} 95`;

/**
 * Requests of a plugin fly towards the computer. Only what the visitor allows
 * gets past the arcs, which are the mark of xrpc once more.
 */
export default function Sandbox() {
  const stage = useRef<HTMLDivElement>(null);
  const wall = useRef<SVGPathElement>(null);
  const behind = useRef<SVGPathElement>(null);
  const dot = useRef<HTMLElement>(null);
  const [allowed, setAllowed] = useState<Record<Grant, boolean>>({ media: true, network: true });
  const current = useRef(allowed);
  current.current = allowed;

  useEffect(() => {
    const host = stage.current;
    const path = wall.current;
    if (!host || !path || calm()) return;
    let visible = false;
    let count = 0;
    let bend = 0;
    let speed = 0;
    let frame = 0;
    const settle = () => {
      speed += -bend * 0.16;
      speed *= 0.84;
      bend += speed;
      path.setAttribute("d", left(bend));
      behind.current?.setAttribute("d", right(bend));
      frame = Math.abs(bend) + Math.abs(speed) > 0.05 ? requestAnimationFrame(settle) : 0;
    };
    const push = (force: number, color: string) => {
      speed += force;
      if (!frame) frame = requestAnimationFrame(settle);
      path.animate([{ stroke: color }, {}], { duration: 700, easing: "ease-out" });
    };

    const send = async () => {
      const attempt = attempts[count % attempts.length] as Attempt;
      const lane = [28, 62, 44, 74][count % 4] as number;
      count++;
      const chip = document.createElement("span");
      chip.textContent = attempt.text;
      chip.style.top = `${lane}%`;
      host.append(chip);
      const width = host.clientWidth;
      // The arc is a parabola with its tip in the middle.
      const depth = DEPTH * ((lane - 50) / 45) ** 2;
      const edge = () => (width * (TIP - depth)) / 100 - chip.offsetWidth - 20;
      const at = (x: number, extra: Keyframe = {}): Keyframe => ({
        transform: `translate(${x}px, -50%)`,
        ...extra,
      });
      const from = -chip.offsetWidth * 0.3;
      await chip.animate([at(from, { opacity: 0 }), { opacity: 1, offset: 0.25 }, at(edge())], {
        duration: 1100,
        easing: "cubic-bezier(0.5, 0, 0.9, 0.6)",
        fill: "forwards",
      }).finished;
      const passes = attempt.needs !== undefined && current.current[attempt.needs];
      chip.dataset.verdict = passes ? "allowed" : "refused";
      if (passes) {
        push(0.6, "var(--live)");
        dot.current?.animate([{ background: "var(--live)", scale: 1.9 }, {}], {
          duration: 900,
          easing: "ease-out",
        });
        await chip.animate([at(edge()), { opacity: 1, offset: 0.7 }, at(width, { opacity: 0 })], {
          duration: 1500,
          easing: "cubic-bezier(0.2, 0.5, 0.6, 1)",
          fill: "forwards",
        }).finished;
      } else {
        chip.textContent = attempt.refused;
        const back = Math.max(0, edge());
        push(2.2, "var(--pulse)");
        await chip.animate(
          [
            at(back),
            at(Math.max(0, back - 46), { offset: 0.16, easing: "ease-in-out" }),
            at(Math.max(0, back - 40), { opacity: 1, offset: 0.75 }),
            at(Math.max(0, back - 40), { opacity: 0 }),
          ],
          { duration: 2300, easing: "cubic-bezier(0.2, 0.8, 0.3, 1)", fill: "forwards" },
        ).finished;
      }
      chip.remove();
    };

    const timer = setInterval(() => {
      if (visible && !document.hidden) void send();
    }, 1250);
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry?.isIntersecting ?? false;
      if (visible && !count) void send();
    });
    observer.observe(host);
    return () => {
      clearInterval(timer);
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <div className="sandbox">
      <div ref={stage} className="sandbox-stage" aria-hidden="true">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none">
          <path ref={wall} d={left(0)} vectorEffect="non-scaling-stroke" />
          <path ref={behind} d={right(0)} vectorEffect="non-scaling-stroke" />
        </svg>
        <i ref={dot} style={{ left: `${TIP + 7}%` }} />
        <b>Plugin</b>
        <b>Your computer</b>
      </div>
      <div className="sandbox-grants">
        <h3>Apple Music may</h3>
        {grants.map(({ key, title, text }) => (
          <label key={key}>
            <input
              type="checkbox"
              role="switch"
              checked={allowed[key]}
              onChange={(event) => setAllowed({ ...allowed, [key]: event.target.checked })}
            />
            <span>
              <strong>{title}</strong>
              {text}
            </span>
          </label>
        ))}
        <p>Switch one off and watch. It works the same in the app, at any time.</p>
      </div>
      <ul className="sandbox-log" aria-label="Requests of the plugin">
        {attempts.map(({ text, needs, refused }) => {
          const passes = needs !== undefined && allowed[needs];
          return (
            <li key={text} data-verdict={passes ? "allowed" : "refused"}>
              <code>{text}</code>
              <span>{passes ? "passes" : refused}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
