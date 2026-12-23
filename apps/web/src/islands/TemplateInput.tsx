import { parseTemplate } from "@xrpc/schema";
import { useId } from "react";
import TemplateText from "./TemplateText";

/** A text field with coloured variables. The colours lie behind the transparent text. */
export default function TemplateInput({
  label,
  value,
  onChange,
  onFocus,
  onBlur,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  onFocus?: () => void;
  onBlur?: () => void;
}) {
  const id = useId();
  const issue = parseTemplate(value).issues[0]?.message;
  return (
    <div className="template-input">
      <label htmlFor={id}>{label}</label>
      <div>
        <div aria-hidden="true">
          <TemplateText source={value} />
          {"\u200b"}
        </div>
        <textarea
          id={id}
          rows={1}
          value={value}
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="off"
          aria-invalid={issue ? true : undefined}
          aria-describedby={`${id}-issue`}
          onChange={(event) => onChange(event.target.value.replaceAll("\n", " "))}
          onFocus={onFocus}
          onBlur={onBlur}
        />
      </div>
      <p id={`${id}-issue`} role="status">
        {issue}
      </p>
    </div>
  );
}
