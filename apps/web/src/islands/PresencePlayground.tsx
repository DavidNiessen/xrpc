import "./playground.css";
import { PresenceCard } from "@xrpc/preview";
import {
  type ActivityType,
  activityTypes,
  type PresenceTemplate,
  renderPresence,
  type TimestampMode,
} from "@xrpc/schema";
import { useMemo, useState } from "react";
import { localPicture } from "~/lib/demo";
import { SITE } from "~/lib/site";
import TemplateInput from "./TemplateInput";

const verbs: Record<ActivityType, string> = {
  playing: "Playing",
  listening: "Listening",
  watching: "Watching",
  competing: "Competing",
};
const timers: [TimestampMode, string][] = [
  ["none", "None"],
  ["session", "Session"],
  ["clock", "Clock"],
];
const fields = [
  ["name", "Name"],
  ["details", "First line"],
  ["state", "Second line"],
  ["largeText", "Third line"],
] as const;

/** A small version of the form in the app. */
export default function PresencePlayground() {
  const [template, setTemplate] = useState<PresenceTemplate>({
    type: "watching",
    name: "bread rise",
    details: "Second proof, no peeking",
    state: "Out of the oven around six",
    largeText: "Rye, this time",
    timestamps: { mode: "session" },
  });
  const [button, setButton] = useState("Ask for the recipe");
  const [highlight, setHighlight] = useState<string | null>(null);
  const [since] = useState(() => Date.now() - 754_000);
  const change = (part: Partial<PresenceTemplate>) =>
    setTemplate((before) => ({ ...before, ...part }));

  const presence = useMemo(
    () =>
      renderPresence(
        {
          ...template,
          largeImage: localPicture(`${SITE}/examples/cover-coral.png`),
          buttons: [{ label: button || "Get xrpc", url: SITE }],
        },
        {},
        { since, midnight: new Date(since).setHours(0, 0, 0, 0) },
      ),
    [template, button, since],
  );

  return (
    <div className="playground playground-split" data-pagefind-ignore>
      <div className="playground-card">
        <PresenceCard presence={presence} highlight={highlight} />
      </div>
      <div>
        <fieldset className="playground-examples">
          <legend>Type</legend>
          {activityTypes.map((type) => (
            <button
              key={type}
              type="button"
              aria-pressed={template.type === type}
              onClick={() => change({ type })}
            >
              {verbs[type]}
            </button>
          ))}
        </fieldset>
        {fields.map(([key, label]) => (
          <TemplateInput
            key={key}
            label={label}
            value={template[key] ?? ""}
            onChange={(value) => change({ [key]: value })}
            onFocus={() => setHighlight(key)}
            onBlur={() => setHighlight(null)}
          />
        ))}
        <TemplateInput
          label="Button"
          value={button}
          onChange={setButton}
          onFocus={() => setHighlight("buttons")}
          onBlur={() => setHighlight(null)}
        />
        <fieldset className="playground-examples">
          <legend>Timer</legend>
          {timers.map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              aria-pressed={template.timestamps?.mode === mode}
              onClick={() => change({ timestamps: { mode } })}
            >
              {label}
            </button>
          ))}
        </fieldset>
      </div>
    </div>
  );
}
