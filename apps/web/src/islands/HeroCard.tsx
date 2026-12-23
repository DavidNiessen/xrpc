import { PresenceCard } from "@xrpc/preview";
import { useEffect, useRef, useState } from "react";
import { demoPresence, type Example } from "~/lib/demo";
import { calm, sendSignal } from "~/scripts/motion";

export interface Show {
  name: string;
  icon: string;
  accent: string;
  example: Example;
}

const PAUSE = 5200;

/** A presence that changes by itself until the visitor takes over. */
export default function HeroCard({ shows }: { shows: Show[] }) {
  const root = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const [auto, setAuto] = useState(true);
  const [presences] = useState(() => shows.map(({ example }) => demoPresence(example)));

  const show = (next: number) => {
    setIndex(next);
    sendSignal(shows[next]?.accent ?? "#ff4f2b");
  };

  useEffect(() => {
    if (!auto || calm() || shows.length < 2) return;
    const timer = setTimeout(() => {
      const box = root.current?.getBoundingClientRect();
      const visible = box && box.bottom > 0 && !document.hidden && !root.current?.matches(":hover");
      if (visible) show((index + 1) % shows.length);
      else setAuto((value) => value);
    }, PAUSE);
    return () => clearTimeout(timer);
  });

  return (
    <div ref={root} className="hero-card">
      <PresenceCard presence={presences[index] ?? null} />
      <fieldset hidden={shows.length < 2}>
        <legend className="sr-only">Example shown in the card</legend>
        {shows.map(({ name, icon }, at) => (
          <button
            key={name}
            type="button"
            aria-label={name}
            aria-pressed={at === index}
            title={name}
            onClick={() => {
              setAuto(false);
              show(at);
            }}
          >
            <img src={icon} alt="" width="32" height="32" />
          </button>
        ))}
      </fieldset>
    </div>
  );
}
