import "./plugin-studio.css";
import { PresenceCard } from "@xrpc/preview";
import type { PresenceTemplate } from "@xrpc/schema";
import { useMemo, useState } from "react";
import { demoPresence, type Example } from "~/lib/demo";
import TemplateInput from "./TemplateInput";

const fields = [
  ["name", "Name"],
  ["details", "First line"],
  ["state", "Second line"],
  ["largeText", "Third line"],
] as const;

type Field = (typeof fields)[number][0];

/** The default template of a plugin with four of its lines open for changes. */
export default function PluginStudio({ example }: { example: Example }) {
  const [changes, setChanges] = useState<Partial<PresenceTemplate>>({});
  const [active, setActive] = useState<Field | null>(null);
  const presence = useMemo(() => demoPresence(example, changes), [example, changes]);
  const shown = fields.filter(
    ([key]) => key !== "largeText" || example.presence.type !== "playing",
  );

  return (
    <div className="plugin-studio">
      <div className="plugin-studio-fields">
        {shown.map(([key, label]) => (
          <TemplateInput
            key={key}
            label={label}
            value={changes[key] ?? example.presence[key] ?? ""}
            onChange={(value) => setChanges((before) => ({ ...before, [key]: value }))}
            onFocus={() => setActive(key)}
            onBlur={() => setActive(null)}
          />
        ))}
        <button
          type="button"
          disabled={!Object.keys(changes).length}
          onClick={() => setChanges({})}
        >
          Back to the default
        </button>
      </div>
      <div className="plugin-studio-card">
        <PresenceCard presence={presence} highlight={active} />
      </div>
    </div>
  );
}
