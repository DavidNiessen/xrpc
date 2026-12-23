import "./editor.css";
import { PresenceCard } from "@xrpc/preview";
import {
  type ActivityType,
  type RenderedPresence,
  renderPresence,
  type StatusDisplay,
  type TimestampMode,
  type Variables,
} from "@xrpc/schema";
import { Eye, Gamepad2, Headphones, Plus, RotateCcw, Trash2, Trophy } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { type ReactNode, type RefObject, useRef, useState } from "react";
import type { PresenceTemplate } from "~/bindings/PresenceTemplate";
import { useStore } from "~/lib/store";
import { Button, IconButton, Segmented, Select } from "~/ui";
import { TemplateInput, type TemplateValue } from "./TemplateInput";

const SITE = "https://xrpc.niessen.dev";

type TextKey = {
  [K in keyof PresenceTemplate]-?: NonNullable<PresenceTemplate[K]> extends string ? K : never;
}[keyof PresenceTemplate];

const types: { value: ActivityType; label: ReactNode }[] = [
  { value: "playing", label: <TypeLabel icon={<Gamepad2 />} text="Playing" /> },
  { value: "listening", label: <TypeLabel icon={<Headphones />} text="Listening to" /> },
  { value: "watching", label: <TypeLabel icon={<Eye />} text="Watching" /> },
  { value: "competing", label: <TypeLabel icon={<Trophy />} text="Competing in" /> },
];

function TypeLabel({ icon, text }: { icon: ReactNode; text: string }) {
  return (
    <>
      {icon}
      {text}
    </>
  );
}

const timers: { value: TimestampMode; label: string }[] = [
  { value: "none", label: "None" },
  { value: "session", label: "Since it is on" },
  { value: "clock", label: "Time of day" },
  { value: "custom", label: "Custom" },
];

const statusLines: { value: StatusDisplay; label: string }[] = [
  { value: "name", label: "Name" },
  { value: "details", label: "First line" },
  { value: "state", label: "Second line" },
];

/** Sections close again, but not while something in them has a value. */
function Section({
  title,
  text,
  open: startOpen,
  children,
}: {
  title: string;
  text?: string;
  open: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(startOpen);
  return (
    <section className="editor-section">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        <h2>{title}</h2>
        {text ? <span className="muted small truncate">{text}</span> : null}
        <Plus aria-hidden="true" />
      </button>
      <AnimatePresence initial={false}>
        {open ? (
          <motion.div
            className="editor-fold"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1, transitionEnd: { overflow: "visible" } }}
            exit={{ height: 0, opacity: 0, overflow: "hidden" }}
          >
            <div className="editor-fields">{children}</div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </section>
  );
}

export interface EditorProps {
  /** For a plugin only what the user changed, for a presence everything. */
  value: PresenceTemplate;
  onChange: (value: PresenceTemplate) => void;
  /** The template of the plugin, which holds where `value` has nothing. */
  base?: PresenceTemplate;
  variables: Variables;
  /** What can be used in the fields, the most useful first. */
  values: TemplateValue[];
  /** Takes out of the preview what Discord would not get either. */
  limit?: (presence: RenderedPresence) => RenderedPresence;
  /** Shown under the card, for example that the values are examples. */
  note?: ReactNode;
  /** Shown under the fields. */
  children?: ReactNode;
}

function useRendered(template: PresenceTemplate, variables: Variables): RenderedPresence {
  const builtins = useStore((state) => state.live.builtins);
  const promote = useStore((state) => state.snapshot.settings.promote);
  const [since] = useState(() => Date.now() - 754_000);
  const presence = renderPresence(
    { type: "playing", ...template },
    { ...builtins, ...variables },
    { since, midnight: new Date().setHours(0, 0, 0, 0) },
  );
  if (promote && !presence.buttons.length && !template.buttons) {
    presence.buttons.push({ label: "Get xrpc", url: SITE });
  }
  return presence;
}

export function PresenceEditor({
  value,
  onChange,
  base,
  variables,
  values,
  limit = (presence) => presence,
  note,
  children,
}: EditorProps) {
  const full: PresenceTemplate = { ...base, ...value };
  const presence = limit(useRendered(full, variables));
  const promote = useStore((state) => state.snapshot.settings.promote);
  const [focused, setFocused] = useState<string | null>(null);
  const form = useRef<HTMLDivElement>(null);
  /** The field that a value from the list goes into. */
  const last = useRef<{ key: string; insert: (text: string) => void } | null>(null);

  const set = <K extends keyof PresenceTemplate>(key: K, next: PresenceTemplate[K] | undefined) => {
    const changed = { ...value, [key]: next };
    const same = base && JSON.stringify(next) === JSON.stringify(base[key]);
    // A plugin keeps an empty text, because it hides what the plugin would show there.
    if (next === undefined || same || (!base && next === "")) delete changed[key];
    onChange(changed);
  };
  const reset = (key: keyof PresenceTemplate) =>
    base && key in value ? () => set(key, undefined) : undefined;

  const field = (key: TextKey, label: string, hint?: string, placeholder?: string) => (
    <BoundInput
      key={key}
      name={key}
      label={label}
      hint={hint}
      placeholder={placeholder}
      value={(full[key] as string | undefined) ?? ""}
      onChange={(next) => set(key, next as never)}
      onReset={reset(key)}
      values={values}
      onFocus={(insert) => {
        setFocused(key);
        last.current = { key, insert };
      }}
      onBlur={() => setFocused(null)}
    />
  );

  const buttons = full.buttons ?? [];
  const setButton = (at: number, part: Partial<(typeof buttons)[number]>) =>
    set(
      "buttons",
      buttons.map((button, index) => (index === at ? { ...button, ...part } : button)),
    );
  const timer = full.timestamps ?? { mode: "none" };
  const has = (...keys: (keyof PresenceTemplate)[]) => keys.some((key) => full[key]);

  return (
    <div className="editor">
      <div className="editor-preview">
        <div className="editor-stage">
          <PresenceCard
            presence={presence}
            highlight={focused}
            onSelect={(part) => {
              const target = form.current?.querySelector<HTMLElement>(
                `[data-field="${part}"] :is(textarea, input, button)`,
              );
              target?.scrollIntoView({ block: "center", behavior: "smooth" });
              target?.focus({ preventScroll: true });
            }}
          />
          {note ? <p className="muted small">{note}</p> : null}
        </div>
        <Values values={values} insert={(text) => last.current?.insert(text)} />
      </div>
      <div className="editor-form" ref={form}>
        <div className="editor-top" data-field="type">
          <Segmented
            label="Type"
            wide
            value={full.type ?? "playing"}
            onChange={(type) => set("type", type)}
            options={types}
          />
        </div>
        <div className="editor-fields">
          {field("name", "Name", undefined, "xrpc")}
          {field("details", "First line")}
          {field("state", "Second line")}
          {field(
            "largeText",
            "Third line",
            full.type === "playing" || !full.type
              ? "Cards of the type Playing only show it as the tooltip of the large image."
              : undefined,
          )}
        </div>
        <Section title="Images" open={has("largeImage", "smallImage")}>
          {field(
            "largeImage",
            "Large image",
            "A public https address, or the key of a picture in your own Discord application.",
            "https://",
          )}
          {field("smallImage", "Small image", undefined, "https://")}
          {field("smallText", "Tooltip of the small image")}
        </Section>
        <Section title="Buttons" open={Boolean(full.buttons)}>
          <div className="editor-buttons" data-field="buttons">
            {full.buttons ? null : (
              <p className="muted small">
                {promote
                  ? "Without a button of your own, xrpc shows “Get xrpc”."
                  : "There is no button yet."}
              </p>
            )}
            {full.buttons?.length === 0 ? (
              <p className="muted small">This presence has no buttons, not even “Get xrpc”.</p>
            ) : (
              <p className="muted small">
                On your own profile, Discord leaves the buttons out. Everyone else sees them.
              </p>
            )}
            <AnimatePresence initial={false}>
              {buttons.map((button, at) => (
                <motion.div
                  // biome-ignore lint/suspicious/noArrayIndexKey: the position is what identifies a button
                  key={at}
                  className="editor-button"
                  initial={{ opacity: 0, y: -8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                >
                  <BoundInput
                    name="buttons"
                    label="Label"
                    value={button.label}
                    onChange={(label) => setButton(at, { label })}
                    values={values}
                    onFocus={(insert) => {
                      setFocused("buttons");
                      last.current = { key: `label${at}`, insert };
                    }}
                    onBlur={() => setFocused(null)}
                  />
                  <BoundInput
                    name="buttons"
                    label="Address"
                    placeholder="https://"
                    value={button.url}
                    onChange={(url) => setButton(at, { url })}
                    values={values}
                    onFocus={(insert) => {
                      setFocused("buttons");
                      last.current = { key: `url${at}`, insert };
                    }}
                    onBlur={() => setFocused(null)}
                  />
                  <IconButton
                    label="Remove this button"
                    onClick={() =>
                      set(
                        "buttons",
                        buttons.length === 1 && !base
                          ? undefined
                          : buttons.filter((_, index) => index !== at),
                      )
                    }
                  >
                    <Trash2 />
                  </IconButton>
                </motion.div>
              ))}
            </AnimatePresence>
            <div className="editor-row">
              {buttons.length < 2 ? (
                <Button onClick={() => set("buttons", [...buttons, { label: "", url: "" }])}>
                  <Plus /> Add a button
                </Button>
              ) : null}
              {full.buttons?.length === 0 ? null : (
                <Button kind="ghost" onClick={() => set("buttons", [])}>
                  Show no buttons
                </Button>
              )}
              {full.buttons && (!base || "buttons" in value) ? (
                <Button kind="ghost" onClick={() => set("buttons", undefined)}>
                  <RotateCcw /> Default
                </Button>
              ) : null}
            </div>
          </div>
        </Section>
        <Section title="Timer" open={timer.mode !== "none"}>
          <div className="editor-row" data-field="timestamps">
            <Segmented
              label="Timer"
              value={timer.mode}
              onChange={(mode) => set("timestamps", { ...timer, mode })}
              options={timers}
            />
            {reset("timestamps") ? (
              <IconButton label="Back to the default of the plugin" onClick={reset("timestamps")}>
                <RotateCcw />
              </IconButton>
            ) : null}
          </div>
          {timer.mode === "custom" ? (
            <>
              <BoundInput
                name="start"
                label="Start"
                hint="Unix milliseconds. A start alone counts up."
                value={timer.start ?? ""}
                onChange={(start) => set("timestamps", { ...timer, start })}
                values={values}
                onFocus={(insert) => {
                  setFocused("timestamps");
                  last.current = { key: "start", insert };
                }}
                onBlur={() => setFocused(null)}
              />
              <BoundInput
                name="end"
                label="End"
                hint="An end alone counts down. Both together can be a progress bar."
                value={timer.end ?? ""}
                onChange={(end) => set("timestamps", { ...timer, end })}
                values={values}
                onFocus={(insert) => {
                  setFocused("timestamps");
                  last.current = { key: "end", insert };
                }}
                onBlur={() => setFocused(null)}
              />
            </>
          ) : null}
        </Section>
        <Section
          title="Links, party and status line"
          open={has("detailsUrl", "stateUrl", "largeUrl", "smallUrl", "party", "statusDisplay")}
        >
          {field("detailsUrl", "Link of the first line", undefined, "https://")}
          {field("stateUrl", "Link of the second line", undefined, "https://")}
          {field("largeUrl", "Link of the large image", undefined, "https://")}
          {field("smallUrl", "Link of the small image", undefined, "https://")}
          <div className="editor-pair">
            {(["size", "max"] as const).map((key) => (
              <BoundInput
                key={key}
                name={key}
                label={key === "size" ? "People in the party" : "Places"}
                value={full.party?.[key] ?? ""}
                onChange={(next) => {
                  const party = { size: "", max: "", ...full.party, [key]: next };
                  set("party", party.size || party.max || base?.party ? party : undefined);
                }}
                values={values}
                onFocus={(insert) => {
                  setFocused("state");
                  last.current = { key, insert };
                }}
                onBlur={() => setFocused(null)}
              />
            ))}
          </div>
          <div className="field">
            <span className="field-label">Next to your name in the member list</span>
            <Select
              label="Line in the member list"
              value={full.statusDisplay ?? "name"}
              onChange={(next) => set("statusDisplay", next)}
              options={statusLines}
            />
          </div>
        </Section>
        {children}
      </div>
    </div>
  );
}

/** A field that knows how to put a value where the caret was. */
function BoundInput({
  name,
  onFocus,
  ...props
}: Omit<Parameters<typeof TemplateInput>[0], "onFocus" | "inputRef"> & {
  name: string;
  onFocus: (insert: (text: string) => void) => void;
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const insert = (text: string) => {
    const element = input.current as RefObject<HTMLTextAreaElement>["current"];
    const { value, onChange } = latest.current;
    const [start, end] = [element.selectionStart, element.selectionEnd];
    onChange(value.slice(0, start) + text + value.slice(end));
    requestAnimationFrame(() => {
      element.focus();
      element.setSelectionRange(start + text.length, start + text.length);
    });
  };
  return (
    <div data-field={name}>
      <TemplateInput {...props} inputRef={input} onFocus={() => onFocus(insert)} />
    </div>
  );
}

function Values({ values, insert }: { values: TemplateValue[]; insert: (text: string) => void }) {
  if (!values.length) return null;
  return (
    <section className="editor-values">
      <h2>Live values</h2>
      <p className="muted small">Type {"{"} in a field, or choose one to put it there.</p>
      <ul>
        {values.map(({ key, label, value }) => (
          <li key={key}>
            <button
              type="button"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => insert(`{${key}}`)}
              title={label}
            >
              <span className="mono">{key}</span>
              <span className="truncate">{value || "empty"}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
