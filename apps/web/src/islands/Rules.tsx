import "./rules.css";
import { PresenceCard } from "@xrpc/preview";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { demoPresence, type Example } from "~/lib/demo";
import { calm } from "~/scripts/motion";
import { ScrollTrigger } from "~/scripts/scroll";

export interface Source {
  id: string;
  name: string;
  accent: string;
  rule: string;
  /** Hours in which the source has something to show. */
  active: [from: number, to: number][];
  example: Example;
}

const START = 7;
const END = 24;
const AWAY: [number, number] = [22.75, 24];
const span = END - START;
const share = (hour: number) => `${((hour - START) / span) * 100}%`;
const within = (hour: number, [from, to]: [number, number]) => hour >= from && hour < to;

function clock(hour: number): string {
  const minutes = Math.round(hour * 60) % 1440;
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

/** A day with several sources, to try out how one of them is chosen. */
export default function Rules({ sources }: { sources: Source[] }) {
  const root = useRef<HTMLDivElement>(null);
  const touched = useRef(false);
  const [hour, setHour] = useState(14.5);
  const [order, setOrder] = useState(() => sources.map(({ id }) => id));
  const [rotate, setRotate] = useState(false);
  const [turn, setTurn] = useState(0);
  const [presences] = useState(
    () => new Map(sources.map(({ id, example }) => [id, demoPresence(example)])),
  );

  useEffect(() => {
    if (!root.current || calm()) return;
    const trigger = ScrollTrigger.create({
      trigger: root.current,
      start: "top 85%",
      end: "bottom 35%",
      onUpdate: ({ progress }) => {
        if (!touched.current) setHour(Math.round((START + 0.75 + progress * 15.6) * 12) / 12);
      },
    });
    return () => trigger.kill();
  }, []);

  useEffect(() => {
    if (!rotate) return;
    const timer = setInterval(() => setTurn((value) => value + 1), 2600);
    return () => clearInterval(timer);
  }, [rotate]);

  const sorted = useMemo(
    () => order.map((id) => sources.find((source) => source.id === id) as Source),
    [order, sources],
  );
  const away = within(hour, AWAY);
  const active = away
    ? []
    : sorted.filter((source) => source.active.some((range) => within(hour, range)));
  const winner = active[rotate ? turn % Math.max(1, active.length) : 0];

  const move = (index: number, by: number) => {
    const next = [...order];
    const [id] = next.splice(index, 1);
    if (id) next.splice(index + by, 0, id);
    setOrder(next);
  };

  let reason = "Nobody has anything to show, so the profile stays empty.";
  if (away) reason = "You have not touched the computer for a while. The presence steps aside.";
  else if (winner && rotate && active.length > 1) {
    reason = `${active.length} sources are active and take turns.`;
  } else if (winner && active.length > 1) {
    reason = `${winner.name} is higher up than ${active
      .slice(1)
      .map(({ name }) => name)
      .join(" and ")}.`;
  } else if (winner) reason = `Only ${winner.name} is active.`;

  return (
    <div ref={root} className="rules">
      <div className="rules-now">
        <output className="rules-clock" htmlFor="rules-hour">
          {clock(hour)}
        </output>
        <div className="rules-card">
          <PresenceCard
            presence={winner ? (presences.get(winner.id) ?? null) : null}
            empty={away ? "Away" : "Nothing is shown right now"}
          />
        </div>
        <p aria-live="polite">{reason}</p>
        <div className="rules-mode">
          {[false, true].map((value) => (
            <button
              key={String(value)}
              type="button"
              aria-pressed={rotate === value}
              onClick={() => setRotate(value)}
            >
              {value ? "Take turns" : "By priority"}
            </button>
          ))}
        </div>
      </div>
      <div className="rules-day">
        <ol>
          <AnimatePresence initial={false}>
            {sorted.map((source, index) => (
              <motion.li
                key={source.id}
                layout
                transition={{ type: "spring", stiffness: 420, damping: 36 }}
                data-winner={winner?.id === source.id ? "" : undefined}
                style={{ "--source": source.accent } as React.CSSProperties}
              >
                <div className="rules-name">
                  <strong>{source.name}</strong>
                  <span>{source.rule}</span>
                </div>
                <div className="rules-move">
                  <button
                    type="button"
                    disabled={index === 0}
                    aria-label={`Move ${source.name} up`}
                    onClick={() => move(index, -1)}
                  >
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <path d="M3 10.5 8 5.5l5 5" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    disabled={index === sorted.length - 1}
                    aria-label={`Move ${source.name} down`}
                    onClick={() => move(index, 1)}
                  >
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <path d="m3 5.5 5 5 5-5" />
                    </svg>
                  </button>
                </div>
                <div className="rules-track">
                  {source.active.map(([from, to]) => (
                    <i
                      key={from}
                      style={{ left: share(from), width: `${((to - from) / span) * 100}%` }}
                    />
                  ))}
                  <s style={{ left: share(AWAY[0]) }} />
                  <b style={{ left: share(hour) }} />
                </div>
              </motion.li>
            ))}
          </AnimatePresence>
        </ol>
        <div className="rules-time">
          <span style={{ left: share(AWAY[0]) }}>Idle</span>
          <input
            id="rules-hour"
            type="range"
            min={START}
            max={END - 1 / 12}
            step={1 / 12}
            value={hour}
            aria-label="Time of day"
            aria-valuetext={clock(hour)}
            onChange={(event) => {
              touched.current = true;
              setHour(Number(event.target.value));
            }}
          />
        </div>
      </div>
    </div>
  );
}
