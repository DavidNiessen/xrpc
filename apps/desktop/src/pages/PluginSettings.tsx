import type { PluginManifest, PluginSetting } from "@xrpc/schema";
import { Fragment } from "react";
import type { PluginView } from "~/bindings/PluginView";
import { call } from "~/lib/backend";
import { attempt, useStore } from "~/lib/store";
import {
  ColorField,
  Field,
  Group,
  NumberInput,
  Row,
  Select,
  Slider,
  SwitchRow,
  TagInput,
  TextField,
} from "~/ui";

/** The text of a field does not fit its pattern. The value is kept, so that nothing gets lost. */
function patternIssue(setting: PluginSetting, value: unknown): string | null {
  if (setting.type !== "text" || !setting.pattern || !value) return null;
  try {
    return new RegExp(`^(?:${setting.pattern})$`, "u").test(String(value))
      ? null
      : "This does not look right.";
  } catch {
    return null;
  }
}

function Setting({
  setting,
  value,
  saved,
  onChange,
}: {
  setting: PluginSetting;
  value: unknown;
  /** A secret that has a value, which the app never shows again. */
  saved: boolean;
  onChange: (value: unknown) => void;
}) {
  const { label, description, required } = setting;
  const name = required ? (
    <>
      {label} <span className="muted small">needed</span>
    </>
  ) : (
    label
  );
  switch (setting.type) {
    case "toggle":
      return (
        <SwitchRow title={label} text={description} checked={value === true} onChange={onChange} />
      );
    case "text":
      return (
        <TextField
          label={name}
          hint={description}
          issue={patternIssue(setting, value)}
          multiline={setting.multiline}
          placeholder={setting.placeholder}
          value={String(value ?? "")}
          onChange={onChange}
        />
      );
    case "secret":
      return (
        <TextField
          type="password"
          label={name}
          hint={
            <>
              {description} {saved ? "A value is saved. Type to replace it." : null}
            </>
          }
          aside={
            saved ? (
              <button type="button" className="link small" onClick={() => onChange("")}>
                Remove
              </button>
            ) : undefined
          }
          placeholder={saved ? "••••••••••••" : setting.placeholder}
          value=""
          onChange={(next) => next && onChange(next)}
        />
      );
    case "number":
      return (
        <Row title={label} text={description} stack>
          <NumberInput
            aria-label={label}
            value={Number(value ?? 0)}
            min={setting.min}
            max={setting.max}
            step={setting.step}
            unit={setting.unit}
            onChange={onChange}
          />
        </Row>
      );
    case "slider":
      return (
        <Row title={label} text={description}>
          <Slider
            label={label}
            value={Number(value ?? setting.min)}
            min={setting.min}
            max={setting.max}
            step={setting.step}
            format={(number) => `${number}${setting.unit ? ` ${setting.unit}` : ""}`}
            onChange={onChange}
          />
        </Row>
      );
    case "select":
      return (
        <Row title={label} text={description} stack>
          <Select
            label={label}
            value={String(value ?? "")}
            options={setting.options}
            onChange={onChange}
          />
        </Row>
      );
    case "multiselect": {
      const chosen = Array.isArray(value) ? (value as string[]) : [];
      return (
        <fieldset className="field">
          <legend className="field-label">{name}</legend>
          <div className="choices">
            {setting.options.map((option) => {
              const on = chosen.includes(option.value);
              return (
                <button
                  key={option.value}
                  type="button"
                  className="choice"
                  aria-pressed={on}
                  onClick={() =>
                    onChange(
                      setting.options
                        .map((other) => other.value)
                        .filter((other) => (other === option.value ? !on : chosen.includes(other))),
                    )
                  }
                >
                  {option.label}
                </button>
              );
            })}
          </div>
          {description ? <p className="field-hint">{description}</p> : null}
        </fieldset>
      );
    }
    case "color":
      return (
        <Row title={label} text={description} stack>
          <ColorField label={label} value={String(value || "#808080")} onChange={onChange} />
        </Row>
      );
    case "list":
      return (
        <Field label={name} hint={description}>
          {({ id, describedBy }) => (
            <TagInput
              id={id}
              describedBy={describedBy}
              values={Array.isArray(value) ? (value as string[]) : []}
              placeholder={setting.placeholder ?? "Type and press Enter"}
              onChange={(next) => onChange(next.slice(0, setting.maxItems))}
            />
          )}
        </Field>
      );
    case "date":
      return (
        <Field label={name} hint={description}>
          {({ id, describedBy }) => (
            <input
              id={id}
              aria-describedby={describedBy}
              type={setting.withTime ? "datetime-local" : "date"}
              className="input input-date"
              value={String(value ?? "")}
              onChange={(event) => onChange(event.target.value)}
            />
          )}
        </Field>
      );
  }
}

/** The form that a plugin describes in its manifest. */
export function PluginSettings({ plugin }: { plugin: PluginView & { manifest: PluginManifest } }) {
  const { id, manifest, settings, secrets } = plugin;
  const safe = useStore((state) => state.snapshot.secretsProtected);
  const visible = manifest.settings.filter(
    ({ visibleWhen: when }) => !when || settings[when.key] === when.equals,
  );
  const groups = Map.groupBy(visible, ({ group }) => group ?? "");
  const save = (key: string, value: unknown) => {
    // Two fields can change within the same moment, so the newest state counts.
    const now = useStore.getState().snapshot.plugins.find((other) => other.id === id);
    const values = { ...now?.settings, [key]: value };
    useStore.setState(({ snapshot }) => ({
      snapshot: {
        ...snapshot,
        plugins: snapshot.plugins.map((other) =>
          other.id === id && !manifest.settings.some((s) => s.key === key && s.type === "secret")
            ? { ...other, settings: values }
            : other,
        ),
      },
    }));
    return attempt(call("set_plugin_settings", { id, values }));
  };
  return (
    <div className="plugin-settings">
      {[...groups].map(([group, entries]) => (
        <Fragment key={group}>
          <Group title={group || undefined}>
            {entries.map((setting) => (
              <Setting
                key={setting.key}
                setting={setting}
                value={settings[setting.key]}
                saved={secrets.includes(setting.key)}
                onChange={(value) => save(setting.key, value)}
              />
            ))}
          </Group>
        </Fragment>
      ))}
      {safe || !manifest.settings.some(({ type }) => type === "secret") ? null : (
        <p className="muted small">
          This computer has no keychain that xrpc can use. Keys and passwords are kept in a file
          that only your user can read.
        </p>
      )}
    </div>
  );
}
