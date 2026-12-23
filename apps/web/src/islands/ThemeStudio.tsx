import "./theme-studio.css";
import {
  defaultTheme,
  densities,
  normalizeTheme,
  type ResolvedMode,
  type Theme,
  themeColors,
  themeModes,
  themePresets,
  themeVariables,
} from "@xrpc/tokens";
import { type CSSProperties, useEffect, useId, useMemo, useState } from "react";
import { forgetPageTheme, readPageTheme, wearPageTheme } from "~/scripts/page-theme";
import AppMock, { type MockSource } from "./AppMock";

const modes = themeModes.filter((mode) => mode !== "system");
const starting = { ...defaultTheme, mode: "dark" } as Theme;
const names: Record<string, string> = {
  dark: "Dark",
  light: "Light",
  black: "Black",
  compact: "Compact",
  cozy: "Cozy",
  roomy: "Roomy",
};

function Choice<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly T[];
  value: T;
  onChange: (value: T) => void;
}) {
  const name = useId();
  return (
    <fieldset className="studio-choice">
      <legend>{label}</legend>
      <div>
        {options.map((option) => (
          <label key={option}>
            <input
              type="radio"
              name={name}
              checked={option === value}
              onChange={() => onChange(option)}
            />
            <span>{names[option]}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function Range({
  label,
  value,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="studio-range">
      <span>{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </label>
  );
}

/** Runs the theme engine of the app in the browser, on a copy of the app and on this page. */
export default function ThemeStudio({ sources }: { sources: MockSource[] }) {
  const [theme, setTheme] = useState(starting);
  const [onPage, setOnPage] = useState(false);
  const change = (part: Partial<Theme>) => setTheme((before) => ({ ...before, ...part }));

  useEffect(() => {
    const worn = readPageTheme();
    if (!worn) return;
    setTheme(worn);
    setOnPage(true);
  }, []);
  useEffect(() => {
    if (onPage) wearPageTheme(theme);
  }, [onPage, theme]);

  const mode = (theme.mode === "system" ? "dark" : theme.mode) as ResolvedMode;
  const variables = useMemo(() => themeVariables(theme, mode), [theme, mode]);
  const preset = themePresets.find(
    ({ theme: part }) =>
      JSON.stringify(normalizeTheme({ ...starting, ...part })) === JSON.stringify(theme),
  )?.id;

  return (
    <div className="studio">
      <div className="studio-app" style={variables as CSSProperties}>
        <AppMock sources={sources} theme={theme} />
      </div>
      <form className="studio-controls" onSubmit={(event) => event.preventDefault()}>
        <fieldset className="studio-presets">
          <legend>Start from a preset</legend>
          <div>
            {themePresets.map(({ id, name, theme: part }) => {
              const full = normalizeTheme({ ...starting, ...part });
              const colors = themeColors(full, full.mode as ResolvedMode);
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={preset === id}
                  onClick={() => setTheme(full)}
                >
                  <i style={{ background: colors["--x-bg"] }}>
                    <i style={{ background: colors["--x-accent"] }} />
                  </i>
                  {name}
                </button>
              );
            })}
          </div>
        </fieldset>
        <div className="studio-row">
          <label className="studio-color">
            <input
              type="color"
              value={theme.accent}
              onChange={(event) => change({ accent: event.target.value })}
            />
            <span>Accent</span>
          </label>
          <label className="studio-color">
            <input
              type="color"
              value={theme.tint}
              onChange={(event) => change({ tint: event.target.value })}
            />
            <span>Tint</span>
          </label>
        </div>
        <Choice
          label="Mode"
          options={modes}
          value={theme.mode}
          onChange={(next) => change({ mode: next })}
        />
        <Choice
          label="Density"
          options={densities}
          value={theme.density}
          onChange={(density) => change({ density })}
        />
        <Range
          label="Tint strength"
          value={theme.tintStrength}
          min={0}
          max={1}
          step={0.05}
          onChange={(tintStrength) => change({ tintStrength })}
        />
        <Range
          label="Corners"
          value={theme.radius}
          min={0}
          max={2}
          step={0.1}
          onChange={(radius) => change({ radius })}
        />
        <Range
          label="Width of headings"
          value={theme.displayWidth}
          min={50}
          max={150}
          step={1}
          onChange={(displayWidth) => change({ displayWidth })}
        />
        <div className="studio-page">
          <button
            type="button"
            onClick={() => {
              if (onPage) forgetPageTheme();
              setOnPage(!onPage);
            }}
          >
            {onPage ? "Give the page its colours back" : "Paint this page as well"}
          </button>
        </div>
      </form>
    </div>
  );
}
