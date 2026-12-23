import "./assembly.css";
import { PresenceCard } from "@xrpc/preview";
import { type PresenceTemplate, renderPresence } from "@xrpc/schema";
import { Fragment, memo, useEffect, useMemo, useRef, useState } from "react";
import { localPicture } from "~/lib/demo";
import { SITE } from "~/lib/site";
import { onProgress } from "~/scripts/scroll";
import TemplateText from "./TemplateText";

interface Step {
  part: string;
  field: string;
  text: string;
  note: string;
  adds: Partial<PresenceTemplate>;
}

const steps: Step[] = [
  {
    part: "type",
    field: "type",
    text: "listening",
    note: "Pick the verb: playing, listening, watching or competing.",
    adds: { type: "listening", name: " " },
  },
  {
    part: "type",
    field: "name",
    text: "the night drive",
    note: "Replace the name of the app with your own.",
    adds: { name: "the night drive" },
  },
  {
    part: "details",
    field: "details",
    text: "{title}",
    note: "Words in braces are live. This one follows the song.",
    adds: { details: "{title}" },
  },
  {
    part: "state",
    field: "state",
    text: "by {artist|upper}[[ and {guest}]]",
    note: "Filters change a value. A part in brackets disappears when its value is missing.",
    adds: { state: "by {artist|upper}[[ and {guest}]]" },
  },
  {
    part: "largeImage",
    field: "largeImage",
    text: "{artwork}",
    note: "Any picture on the web, or one that a plugin finds for you.",
    adds: { largeImage: "{artwork}" },
  },
  {
    part: "timestamps",
    field: "timestamps",
    text: "{startedAt} {endsAt}",
    note: "Count up, count down, show a progress bar or the time of day.",
    adds: { timestamps: { mode: "custom", start: "{startedAt}", end: "{endsAt}" } },
  },
  {
    part: "buttons",
    field: "buttons",
    text: "Play it too",
    note: "Two buttons that lead wherever you like. Without any, a small one points to xrpc, unless you turn it off.",
    adds: { buttons: [{ label: "Play it too", url: "https://xrpc.niessen.dev" }] },
  },
];

const total = steps.length;
const hold = 0.35;

const Card = memo(function Card({ count }: { count: number }) {
  const [now] = useState(() => Date.now());
  const presence = useMemo(() => {
    const template = steps
      .slice(0, count)
      .reduce<PresenceTemplate>((all, { adds }) => ({ ...all, ...adds }), { type: "playing" });
    const variables = {
      title: "Midnight City",
      artist: "M83",
      artwork: localPicture(`${SITE}/examples/cover-dusk.png`),
      startedAt: now - 84_000,
      endsAt: now + 159_000,
    };
    const rendered = renderPresence(template, variables, { since: now, midnight: now });
    return count ? rendered : null;
  }, [count, now]);
  return (
    <PresenceCard
      presence={presence}
      user={{
        name: "ada",
        handle: "ada.lovelace",
        avatar: localPicture(`${SITE}/examples/avatar-coral.png`),
      }}
      highlight={steps[count - 1]?.part ?? null}
      empty="An empty card. Scroll to write it."
    />
  );
});

export default function Assembly() {
  const root = useRef<HTMLDivElement>(null);
  /** Finished lines plus the finished share of the next one. */
  const [position, setPosition] = useState(total);

  useEffect(() => {
    const section = root.current?.closest("section");
    if (!section) return;
    return onProgress(section, (progress) => {
      const raw = Math.min(total, progress * (total + 0.6));
      const line = Math.floor(raw);
      const typed = Math.min(1, (raw - line) / (1 - hold));
      // Whole letters only, so that React has nothing to do between them.
      const letters = (steps[line]?.text.length ?? 0) + 1;
      setPosition(line + Math.floor(typed * letters) / letters);
    });
  }, []);

  const count = Math.floor(position);
  const active = Math.min(total - 1, position === count ? Math.max(0, count - 1) : count);
  return (
    <div ref={root} className="assembly">
      <div className="assembly-code">
        <dl>
          {steps.map(({ field, text }, at) => {
            const share = Math.min(1, Math.max(0, position - at));
            const shown = Math.floor(share * (text.length + 1));
            return (
              <Fragment key={field}>
                <dt data-state={at === active ? "active" : share > 0 ? "done" : "open"}>{field}</dt>
                <dd data-typing={share > 0 && share < 1 ? "" : undefined}>
                  <span className="sr-only">{text}</span>
                  <span aria-hidden="true">
                    <TemplateText source={text.slice(0, shown)} />
                  </span>
                </dd>
              </Fragment>
            );
          })}
        </dl>
        <p className="assembly-note" key={active}>
          {steps[active]?.note}
        </p>
      </div>
      <div className="assembly-card">
        <Card count={count} />
      </div>
    </div>
  );
}
