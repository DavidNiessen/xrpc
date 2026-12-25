import "./ui.css";
import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import { Menu as BaseMenu } from "@base-ui/react/menu";
import { Select as BaseSelect } from "@base-ui/react/select";
import { Slider as BaseSlider } from "@base-ui/react/slider";
import { Switch as BaseSwitch } from "@base-ui/react/switch";
import { Tooltip as BaseTooltip } from "@base-ui/react/tooltip";
import { isHex } from "@xrpc/tokens";
import { Check, ChevronDown, X } from "lucide-react";
import { motion } from "motion/react";
import {
  type ComponentProps,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { Tone } from "~/lib/sources";

/** The mark, with a dot that breathes. */
export function Spinner() {
  return (
    <svg className="spinner" viewBox="0 0 64 64" role="img" aria-label="Loading">
      <path d="M4 7H24.5L32 17 39.5 7H60L44 28.333 47.648 33.197A14 14 0 0 0 36.086 45.448L32 40 23.75 51H3L20 28.333Z" />
      <circle cx="50" cy="47" r="10" />
    </svg>
  );
}

export function Button({
  kind = "plain",
  busy = false,
  children,
  ...rest
}: ComponentProps<"button"> & {
  kind?: "plain" | "primary" | "ghost" | "danger";
  busy?: boolean;
}) {
  return (
    <button
      type="button"
      className="button"
      data-kind={kind}
      data-busy={busy ? "" : undefined}
      aria-busy={busy || undefined}
      {...rest}
      disabled={busy || rest.disabled}
    >
      {children}
      {busy ? (
        <span className="button-spinner">
          <Spinner />
        </span>
      ) : null}
    </button>
  );
}

export function Tooltip({ text, children }: { text: ReactNode; children: ReactElement }) {
  return (
    <BaseTooltip.Root>
      <BaseTooltip.Trigger render={children} />
      <BaseTooltip.Portal>
        <BaseTooltip.Positioner className="positioner" sideOffset={8}>
          <BaseTooltip.Popup className="tooltip">{text}</BaseTooltip.Popup>
        </BaseTooltip.Positioner>
      </BaseTooltip.Portal>
    </BaseTooltip.Root>
  );
}

export function IconButton({ label, ...rest }: ComponentProps<"button"> & { label: string }) {
  return (
    <Tooltip text={label}>
      <button type="button" className="icon-button" aria-label={label} {...rest} />
    </Tooltip>
  );
}

export function Switch({
  checked,
  onChange,
  label,
  id,
  disabled,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** For switches without a visible text. */
  label?: string;
  id?: string;
  disabled?: boolean;
}) {
  return (
    <BaseSwitch.Root
      className="switch"
      checked={checked}
      onCheckedChange={onChange}
      aria-label={label}
      id={id}
      disabled={disabled}
    >
      <BaseSwitch.Thumb className="switch-thumb" />
    </BaseSwitch.Root>
  );
}

/** One setting: what it is on the left, the control on the right. */
export function Row({
  title,
  text,
  htmlFor,
  stack,
  children,
  below,
}: {
  title: ReactNode;
  text?: ReactNode;
  htmlFor?: string;
  /** Puts wide controls under the text on narrow windows. */
  stack?: boolean;
  children?: ReactNode;
  below?: ReactNode;
}) {
  return (
    <div className="row" data-stack={stack ? "" : undefined}>
      <div className="row-text">
        {htmlFor ? <label htmlFor={htmlFor}>{title}</label> : <span>{title}</span>}
        {text ? <span className="muted small">{text}</span> : null}
      </div>
      {children ? <div className="row-control">{children}</div> : null}
      {below ? <div className="row-wide">{below}</div> : null}
    </div>
  );
}

export function SwitchRow({
  title,
  text,
  ...control
}: {
  title: ReactNode;
  text?: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <Row title={title} text={text} htmlFor={id}>
      <Switch id={id} {...control} />
    </Row>
  );
}

export function Group({ title, children }: { title?: ReactNode; children: ReactNode }) {
  return (
    <section className="group">
      {title ? <h2>{title}</h2> : null}
      {children}
    </section>
  );
}

export interface FieldProps {
  label: ReactNode;
  hint?: ReactNode;
  issue?: string | null;
  /** Shown at the end of the label. */
  aside?: ReactNode;
}

export function Field({
  label,
  hint,
  issue,
  aside,
  children,
}: FieldProps & { children: (props: { id: string; describedBy: string }) => ReactNode }) {
  const id = useId();
  return (
    <div className="field">
      <div className="field-label">
        <label htmlFor={id}>{label}</label>
        {aside}
      </div>
      {children({ id, describedBy: `${id}-hint` })}
      <div id={`${id}-hint`} hidden={!issue && !hint}>
        {issue ? <p className="field-issue">{issue}</p> : null}
        {hint && !issue ? <p className="field-hint">{hint}</p> : null}
      </div>
    </div>
  );
}

/**
 * A text that belongs to someone else, such as a setting in the Rust part. It
 * is kept here while the user types and handed over after a short pause.
 */
export function useDraft<T>(
  value: T,
  commit: (value: T) => void,
  delay = 350,
): [T, (value: T) => void] {
  const [draft, setDraft] = useState(value);
  const pending = useRef<{ value: T; timer: ReturnType<typeof setTimeout> } | null>(null);
  const latest = useRef(commit);
  latest.current = commit;
  const seen = useRef(JSON.stringify(value));

  useEffect(() => {
    const text = JSON.stringify(value);
    if (text === seen.current) return;
    seen.current = text;
    // What the user is typing right now is newer than what comes back.
    if (!pending.current) setDraft(value);
  }, [value]);

  useEffect(
    () => () => {
      if (!pending.current) return;
      clearTimeout(pending.current.timer);
      latest.current(pending.current.value);
      pending.current = null;
    },
    [],
  );

  return [
    draft,
    (next) => {
      setDraft(next);
      if (pending.current) clearTimeout(pending.current.timer);
      const timer = setTimeout(() => {
        pending.current = null;
        latest.current(next);
      }, delay);
      pending.current = { value: next, timer };
    },
  ];
}

/**
 * For keys and passwords. The value stays in the field itself: React would write
 * it into an attribute, where a style sheet could read it.
 */
export function SecretField({
  onChange,
  placeholder,
  ...field
}: FieldProps & { onChange: (value: string) => void; placeholder?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const latest = useRef(onChange);
  latest.current = onChange;
  const saved = useRef("");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const save = useCallback((element: HTMLInputElement | null) => {
    clearTimeout(timer.current);
    if (!element?.value || element.value === saved.current) return;
    saved.current = element.value;
    latest.current(element.value);
  }, []);
  const leave = () => {
    save(input.current);
    saved.current = "";
    if (input.current) input.current.value = "";
  };
  // Leaving the page counts like leaving the field.
  useLayoutEffect(() => {
    const element = input.current;
    return () => save(element);
  }, [save]);
  return (
    <Field {...field}>
      {({ id, describedBy }) => (
        <input
          ref={input}
          id={id}
          type="password"
          className="input"
          spellCheck={false}
          autoComplete="off"
          aria-describedby={describedBy}
          placeholder={placeholder}
          onChange={(event) => {
            const { target } = event;
            clearTimeout(timer.current);
            timer.current = setTimeout(() => save(target), 600);
          }}
          onBlur={leave}
          onKeyDown={(event) => event.key === "Enter" && leave()}
        />
      )}
    </Field>
  );
}

export function TextField({
  value,
  onChange,
  multiline,
  label,
  hint,
  issue,
  aside,
  ...rest
}: FieldProps & {
  value: string;
  onChange: (value: string) => void;
  multiline?: boolean;
} & Omit<ComponentProps<"input">, "value" | "onChange">) {
  const [draft, setDraft] = useDraft(value, onChange);
  return (
    <Field label={label} hint={hint} issue={issue} aside={aside}>
      {({ id, describedBy }) =>
        multiline ? (
          <textarea
            id={id}
            className="input"
            rows={4}
            aria-describedby={describedBy}
            aria-invalid={issue ? true : undefined}
            placeholder={rest.placeholder}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />
        ) : (
          <input
            id={id}
            className="input"
            spellCheck={false}
            autoComplete="off"
            aria-describedby={describedBy}
            aria-invalid={issue ? true : undefined}
            {...rest}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />
        )
      }
    </Field>
  );
}

export function NumberInput({
  value,
  onChange,
  min,
  max,
  step,
  unit,
  ...rest
}: {
  value: number;
  onChange: (value: number) => void;
  unit?: string;
} & Omit<ComponentProps<"input">, "value" | "onChange" | "type">) {
  const [draft, setDraft] = useDraft(String(value), (text) => {
    const number = Number(text);
    if (text.trim() && Number.isFinite(number)) {
      onChange(Math.min(Number(max ?? Infinity), Math.max(Number(min ?? -Infinity), number)));
    }
  });
  return (
    <span className="input input-with" style={{ width: unit ? 128 : 96 }}>
      <input
        type="number"
        inputMode="decimal"
        {...rest}
        min={min}
        max={max}
        step={step ?? "any"}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
      />
      {unit ? <span className="muted small">{unit}</span> : null}
    </span>
  );
}

export function Slider({
  value,
  onChange,
  min,
  max,
  step = 1,
  label,
  format = String,
}: {
  value: number;
  onChange: (value: number) => void;
  min: number;
  max: number;
  step?: number;
  label: string;
  format?: (value: number) => string;
}) {
  return (
    <BaseSlider.Root
      className="slider"
      value={value}
      onValueChange={(next) => onChange(next as number)}
      min={min}
      max={max}
      step={step}
      thumbAlignment="edge"
    >
      <BaseSlider.Control className="slider-control">
        <BaseSlider.Track className="slider-track">
          <BaseSlider.Indicator className="slider-indicator" />
          <BaseSlider.Thumb
            className="slider-thumb"
            getAriaLabel={() => label}
            getAriaValueText={(_, current) => format(current)}
          />
        </BaseSlider.Track>
      </BaseSlider.Control>
      <span className="slider-value">{format(value)}</span>
    </BaseSlider.Root>
  );
}

export interface Option<T extends string> {
  value: T;
  label: ReactNode;
}

export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
  wide,
}: {
  value: T;
  onChange: (value: T, event: React.MouseEvent) => void;
  options: Option<T>[];
  label: string;
  wide?: boolean;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const move = (event: React.KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const at = options.findIndex((option) => option.value === value);
    const next = (at + step + options.length) % options.length;
    const button = root.current?.querySelectorAll("button")[next];
    button?.focus();
    button?.click();
  };
  return (
    <div
      className="segmented"
      role="radiogroup"
      aria-label={label}
      data-wide={wide ? "" : undefined}
      ref={root}
      onKeyDown={move}
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          // biome-ignore lint/a11y/useSemanticElements: radio inputs cannot hold the moving pill
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={active ? 0 : -1}
            className="segment"
            onClick={(event) => onChange(option.value, event)}
          >
            {active ? <motion.i layoutId={`${id}-pill`} className="segment-pill" /> : null}
            <span>{option.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function Select<T extends string>({
  value,
  onChange,
  options,
  label,
  id,
}: {
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: string }[];
  label?: string;
  id?: string;
}) {
  return (
    <BaseSelect.Root
      value={value}
      onValueChange={(next) => next !== null && onChange(next)}
      items={options}
    >
      <BaseSelect.Trigger className="input select" aria-label={label} id={id}>
        <BaseSelect.Value />
        <BaseSelect.Icon>
          <ChevronDown />
        </BaseSelect.Icon>
      </BaseSelect.Trigger>
      <BaseSelect.Portal>
        <BaseSelect.Positioner className="positioner" sideOffset={6} alignItemWithTrigger={false}>
          <BaseSelect.Popup className="popup">
            {options.map((option) => (
              <BaseSelect.Item key={option.value} value={option.value} className="item">
                <BaseSelect.ItemText>{option.label}</BaseSelect.ItemText>
                <BaseSelect.ItemIndicator className="item-check">
                  <Check />
                </BaseSelect.ItemIndicator>
              </BaseSelect.Item>
            ))}
          </BaseSelect.Popup>
        </BaseSelect.Positioner>
      </BaseSelect.Portal>
    </BaseSelect.Root>
  );
}

export type MenuEntry =
  | { label: string; icon?: ReactNode; run: () => void; danger?: boolean; disabled?: boolean }
  | "separator"
  | null
  | false;

export function Menu({ trigger, entries }: { trigger: ReactElement; entries: MenuEntry[] }) {
  return (
    <BaseMenu.Root>
      <BaseMenu.Trigger render={trigger} />
      <BaseMenu.Portal>
        <BaseMenu.Positioner className="positioner" sideOffset={6} align="end">
          <BaseMenu.Popup className="popup">
            {entries.map((entry, at) => {
              if (!entry) return null;
              if (entry === "separator") {
                // biome-ignore lint/suspicious/noArrayIndexKey: separators have nothing else
                return <BaseMenu.Separator key={at} className="separator" />;
              }
              return (
                <BaseMenu.Item
                  key={entry.label}
                  className="item"
                  onClick={entry.run}
                  disabled={entry.disabled}
                  data-danger={entry.danger ? "" : undefined}
                >
                  {entry.icon}
                  {entry.label}
                </BaseMenu.Item>
              );
            })}
          </BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.Root>
  );
}

export function Dialog({
  open,
  onClose,
  title,
  children,
  footer,
  width,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  width?: number;
}) {
  return (
    <BaseDialog.Root modal="trap-focus" open={open} onOpenChange={(next) => !next && onClose()}>
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className="dialog-backdrop" />
        <BaseDialog.Viewport className="dialog-viewport">
          <BaseDialog.Popup
            className="dialog"
            style={width ? ({ "--dialog-width": `${width}px` } as CSSProperties) : undefined}
          >
            <div className="dialog-head">
              <BaseDialog.Title className="dialog-title display">{title}</BaseDialog.Title>
              <BaseDialog.Close className="icon-button" aria-label="Close">
                <X />
              </BaseDialog.Close>
            </div>
            <div className="dialog-body">{children}</div>
            {footer ? <div className="dialog-foot">{footer}</div> : null}
          </BaseDialog.Popup>
        </BaseDialog.Viewport>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}

export function ColorField({
  value,
  onChange,
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
}) {
  const [text, setText] = useState(value);
  useEffect(() => {
    setText(value);
  }, [value]);
  return (
    <span className="color">
      <span className="color-well" style={{ background: value }}>
        <input
          type="color"
          aria-label={label}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      </span>
      <input
        className="input"
        aria-label={`${label}, as a hex code`}
        spellCheck={false}
        maxLength={7}
        value={text}
        onChange={(event) => {
          const next = event.target.value;
          setText(next);
          if (isHex(next)) onChange(next);
        }}
        onBlur={() => setText(value)}
      />
    </span>
  );
}

/** Several short texts, for example the names of programs. */
export function TagInput({
  values,
  onChange,
  placeholder,
  suggestions = [],
  id,
  describedBy,
  onFocus,
}: {
  values: string[];
  onChange: (values: string[]) => void;
  placeholder?: string;
  suggestions?: string[];
  id?: string;
  describedBy?: string;
  onFocus?: () => void;
}) {
  const [text, setText] = useState("");
  const list = useId();
  const add = (raw: string) => {
    const next = raw
      .split(",")
      .map((part) => part.trim())
      .filter((part) => part && !values.includes(part));
    if (next.length) onChange([...values, ...new Set(next)]);
    setText("");
  };
  return (
    <div className="input tags">
      {values.map((value) => (
        <span key={value} className="tag">
          <span className="truncate">{value}</span>
          <button
            type="button"
            aria-label={`Remove ${value}`}
            onClick={() => onChange(values.filter((other) => other !== value))}
          >
            <X />
          </button>
        </span>
      ))}
      <input
        id={id}
        aria-describedby={describedBy}
        list={list}
        value={text}
        spellCheck={false}
        placeholder={values.length ? "" : placeholder}
        onFocus={onFocus}
        onChange={(event) => {
          const next = event.target.value;
          // A choice from the list arrives as a whole, not letter by letter.
          const chosen = (event.nativeEvent as InputEvent).inputType !== "insertText";
          if (next.includes(",") || (chosen && suggestions.includes(next))) add(next);
          else setText(next);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && text) {
            event.preventDefault();
            add(text);
          }
          if (event.key === "Backspace" && !text && values.length) onChange(values.slice(0, -1));
        }}
        onBlur={() => text && add(text)}
      />
      <datalist id={list}>
        {suggestions
          .filter((name) => !values.includes(name))
          .map((name) => (
            <option key={name} value={name} />
          ))}
      </datalist>
    </div>
  );
}

export function Status({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span className="status" data-tone={tone}>
      {children}
    </span>
  );
}

export function SourceIcon({
  icon,
  name,
  size,
}: {
  icon: string | null | undefined;
  name: string;
  size?: number;
}) {
  return (
    <span
      className="source-icon"
      aria-hidden="true"
      style={size ? ({ "--size": `${size}px` } as CSSProperties) : undefined}
    >
      {icon ? (
        <img src={icon} alt="" draggable={false} loading="lazy" />
      ) : (
        ([...name.trim()][0]?.toUpperCase() ?? "?")
      )}
    </span>
  );
}

export function Empty({
  title,
  children,
  actions,
}: {
  title: string;
  children: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="empty">
      <h2 className="display">{title}</h2>
      <p className="muted">{children}</p>
      {actions ? <div className="empty-actions">{actions}</div> : null}
    </div>
  );
}
