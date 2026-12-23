import { filterDocs, parseTemplate } from "@xrpc/schema";
import { RotateCcw } from "lucide-react";
import { type RefObject, useId, useLayoutEffect, useRef, useState } from "react";
import { IconButton } from "~/ui";

/** A value that a template can use. */
export interface TemplateValue {
  key: string;
  label?: string;
  value: string;
}

/** Colours a template: variables with their filters and optional parts. */
export function TemplateText({ source }: { source: string }) {
  let at = 0;
  return source.split(/(\{(?:\\.|[^}])*\}?|\[\[|\]\])/).map((piece) => {
    const key = at;
    at += piece.length;
    const kind = piece.startsWith("{")
      ? "t-variable"
      : piece === "[[" || piece === "]]"
        ? "t-optional"
        : null;
    return kind ? (
      <span key={key} className={kind}>
        {piece}
      </span>
    ) : (
      piece
    );
  });
}

interface Suggestion {
  text: string;
  hint: string;
  /** What replaces the part that was typed. */
  insert: string;
}

interface Typing {
  /** Where the part that is being typed starts. */
  from: number;
  suggestions: Suggestion[];
}

/** Looks at what stands before the caret: an open brace asks for a variable, a bar for a filter. */
export function suggest(source: string, caret: number, values: TemplateValue[]): Typing | null {
  const open = source.slice(0, caret).lastIndexOf("{");
  if (open < 0 || source.slice(open, caret).includes("}") || source[open - 1] === "\\") return null;
  const typed = source.slice(open + 1, caret);
  const bar = typed.lastIndexOf("|");
  const closed = /^[^{]*\}/.test(source.slice(caret));
  const end = closed ? "" : "}";
  if (bar < 0) {
    const query = typed.trim().toLowerCase();
    const suggestions = values
      .filter(({ key, label }) => `${key} ${label ?? ""}`.toLowerCase().includes(query))
      .sort((a, b) => Number(b.key.startsWith(query)) - Number(a.key.startsWith(query)))
      .map(({ key, value, label }) => ({
        text: key,
        hint: value || label || "Empty right now",
        insert: `${key}${end}`,
      }));
    return { from: open + 1, suggestions };
  }
  const part = typed.slice(bar + 1);
  if (part.includes(":")) return null;
  const suggestions = Object.entries(filterDocs)
    .filter(([name]) => name.startsWith(part.trim().toLowerCase()))
    .map(([name, { args, hint }]) => ({
      text: name,
      hint,
      insert: args ? `${name}:` : `${name}${end}`,
    }));
  return { from: open + 1 + bar + 1, suggestions };
}

export function TemplateInput({
  label,
  hint,
  value,
  onChange,
  onFocus,
  onBlur,
  values,
  placeholder,
  onReset,
  inputRef,
}: {
  label: string;
  hint?: string;
  value: string;
  onChange: (value: string) => void;
  onFocus?: () => void;
  onBlur?: () => void;
  values: TemplateValue[];
  placeholder?: string;
  /** Given when the field differs from the default of the plugin. */
  onReset?: () => void;
  inputRef?: RefObject<HTMLTextAreaElement | null>;
}) {
  const id = useId();
  const own = useRef<HTMLTextAreaElement>(null);
  const input = inputRef ?? own;
  const [typing, setTyping] = useState<Typing | null>(null);
  const [at, setAt] = useState(0);
  const caret = useRef<number | null>(null);
  const issue = parseTemplate(value).issues[0]?.message;
  const suggestions = typing?.suggestions.slice(0, 40) ?? [];
  const current = suggestions[at];

  // React puts the caret at the end when a value is set from outside.
  useLayoutEffect(() => {
    if (caret.current === null) return;
    input.current?.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  });

  const look = (source: string, position: number) => {
    const next = suggest(source, position, values);
    setTyping(next?.suggestions.length ? next : null);
    setAt(0);
  };
  const accept = (suggestion: Suggestion | undefined) => {
    const element = input.current;
    if (!typing || !suggestion || !element) return;
    const { from } = typing;
    const before = value.slice(0, from) + suggestion.insert;
    const next = before + value.slice(element.selectionStart);
    caret.current = before.length;
    onChange(next);
    // A filter with an argument goes on, everything else is done.
    setTyping(null);
    element.focus();
  };

  return (
    <div className="template">
      <div className="field-label">
        <label htmlFor={id}>{label}</label>
        {onReset ? (
          <IconButton label="Back to the default of the plugin" onClick={onReset}>
            <RotateCcw />
          </IconButton>
        ) : null}
      </div>
      <div className="template-box">
        <div aria-hidden="true" className="template-colors">
          <TemplateText source={value} />
          {"\u200b"}
        </div>
        <textarea
          ref={input}
          id={id}
          rows={1}
          value={value}
          placeholder={placeholder}
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="off"
          // A text area cannot be a combobox. As a text box it may still point to its suggestions.
          aria-controls={suggestions.length ? `${id}-list` : undefined}
          aria-autocomplete="list"
          aria-activedescendant={current ? `${id}-${at}` : undefined}
          aria-invalid={issue ? true : undefined}
          aria-describedby={`${id}-hint`}
          onChange={(event) => {
            const next = event.target.value.replaceAll("\n", " ");
            onChange(next);
            look(next, event.target.selectionStart);
          }}
          onFocus={onFocus}
          onClick={(event) => look(value, event.currentTarget.selectionStart)}
          onBlur={() => {
            setTyping(null);
            onBlur?.();
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !suggestions.length) event.preventDefault();
            if (!suggestions.length) return;
            const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
            if (step) setAt((at + step + suggestions.length) % suggestions.length);
            else if (event.key === "Enter" || event.key === "Tab") accept(current);
            else if (event.key === "Escape") setTyping(null);
            else return;
            event.preventDefault();
            event.stopPropagation();
          }}
        />
        {suggestions.length ? (
          <div
            className="popup template-popup"
            id={`${id}-list`}
            role="listbox"
            aria-label="Suggestions"
          >
            {suggestions.map((suggestion, index) => (
              // biome-ignore lint/a11y/useFocusableInteractive: focus stays in the field
              // biome-ignore lint/a11y/useKeyWithClickEvents: the field handles the keys
              <div
                key={suggestion.text}
                id={`${id}-${index}`}
                role="option"
                aria-selected={index === at}
                className="item"
                data-highlighted={index === at ? "" : undefined}
                ref={
                  index === at ? (item) => item?.scrollIntoView({ block: "nearest" }) : undefined
                }
                onPointerMove={() => setAt(index)}
                // The field would lose the focus before a click arrives.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => accept(suggestion)}
              >
                <span className="mono">{suggestion.text}</span>
                <span className="muted small truncate">{suggestion.hint}</span>
              </div>
            ))}
          </div>
        ) : null}
      </div>
      <p
        id={`${id}-hint`}
        className={issue ? "field-issue" : "field-hint"}
        hidden={!issue && !hint}
      >
        {issue ?? hint}
      </p>
    </div>
  );
}
