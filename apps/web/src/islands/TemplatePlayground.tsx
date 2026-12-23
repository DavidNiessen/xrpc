import "./playground.css";
import { renderTemplate, type Variables } from "@xrpc/schema";
import { useState } from "react";
import TemplateInput from "./TemplateInput";

const examples = [
  ["Optional part", "{title}[[ by {artist}]]"],
  ["Filters", "{artist|upper} · {title|truncate:10}"],
  ["Fallback", "Listening to {artist|default:somebody}"],
  ["Numbers", "{plays|number} plays, {length|duration} long"],
  ["Condition", "{title}[[{paused|then: (paused)}]]"],
] as const;

const start: Record<string, string> = {
  title: "Midnight City",
  artist: "M83",
  plays: "1284",
  length: "243000",
  paused: "",
};

/** Runs the renderer of the app on whatever the visitor types. */
export default function TemplatePlayground() {
  const [source, setSource] = useState<string>(examples[0][1]);
  const [values, setValues] = useState(start);
  const result = renderTemplate(source, values as Variables);
  return (
    <div className="playground" data-pagefind-ignore>
      <fieldset className="playground-examples">
        <legend>Try</legend>
        {examples.map(([name, text]) => (
          <button
            key={name}
            type="button"
            aria-pressed={source === text}
            onClick={() => setSource(text)}
          >
            {name}
          </button>
        ))}
      </fieldset>
      <TemplateInput label="Template" value={source} onChange={setSource} />
      <output className="playground-result" aria-label="Result">
        {result || <span>Empty, so the line is left out</span>}
      </output>
      <fieldset className="playground-values">
        <legend>Values. Clear one and see what happens</legend>
        {Object.entries(values).map(([key, value]) => (
          <label key={key}>
            <code>{key}</code>
            <input
              value={value}
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => setValues({ ...values, [key]: event.target.value })}
            />
          </label>
        ))}
      </fieldset>
    </div>
  );
}
