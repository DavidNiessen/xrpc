import "./appearance.css";
import {
  backdrops,
  defaultTheme,
  densities,
  findRequest,
  interfaceFonts,
  motionLevels,
  navigationStyles,
  normalizeTheme,
  resolveMode,
  type Theme,
  themeColors,
  themeModes,
  themePresets,
} from "@xrpc/tokens";
import { Download, FileUp, RotateCcw } from "lucide-react";
import type { CSSProperties } from "react";
import { exportTheme, importFile } from "~/lib/actions";
import { call } from "~/lib/backend";
import { attempt, toast } from "~/lib/store";
import { changeTheme, revealTheme, useTheme } from "~/lib/theme";
import { Button, ColorField, Group, Row, Segmented, Slider, useDraft } from "~/ui";
import { PageHead } from "~/ui/PageHead";

const names: Record<string, string> = {
  system: "System",
  dark: "Dark",
  light: "Light",
  black: "Black",
  compact: "Compact",
  cozy: "Cozy",
  roomy: "Roomy",
  full: "Full",
  calm: "Calm",
  off: "Off",
  signal: "Signal",
  aurora: "Aurora",
  dots: "Dots",
  none: "None",
  geist: "Geist",
  anybody: "Anybody",
  mono: "Mono",
  rail: "Icons",
};
const options = <T extends string>(values: readonly T[], own: Partial<Record<T, string>> = {}) =>
  values.map((value) => ({ value, label: own[value] ?? names[value] ?? value }));

const percent = (value: number) => `${Math.round(value * 100)} %`;

/** What stays when a preset is chosen: it is about taste, not about how somebody works. */
const kept = ["fontScale", "motion", "motionSpeed", "navigation", "customCss"] as const;

function presetTheme(preset: Partial<Theme>, current: Theme): Theme {
  const own = Object.fromEntries(kept.map((key) => [key, current[key]]));
  return normalizeTheme({ ...defaultTheme, ...own, ...preset });
}

function Presets({ theme }: { theme: Theme }) {
  const dark = matchMedia("(prefers-color-scheme: dark)").matches;
  return (
    <ul className="presets">
      {themePresets.map(({ id, name, theme: part }) => {
        const full = presetTheme(part, theme);
        const colors = themeColors(full, resolveMode(full.mode, dark));
        return (
          <li key={id}>
            <button
              type="button"
              aria-pressed={JSON.stringify(full) === JSON.stringify(theme)}
              onClick={(event) => revealTheme(full, event)}
              style={{ ...colors, "--own-radius": full.radius } as CSSProperties}
            >
              <span className="preset-window" aria-hidden="true">
                <i />
                <b>Aa</b>
                <i />
                <i />
              </span>
              <span
                className="display"
                style={{ fontStretch: `${full.displayWidth}%`, fontFamily: undefined }}
              >
                {name}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function CustomCss({ theme }: { theme: Theme }) {
  const [css, setCss] = useDraft(theme.customCss, (customCss) => changeTheme({ customCss }), 500);
  const request = findRequest(css);
  return (
    <Group title="Your own CSS">
      <p className="muted small">
        Applied after the styles of the app. Variables such as <code>--x-accent</code> are the
        stable part, and the{" "}
        <button
          type="button"
          className="link"
          onClick={() =>
            attempt(call("open_url", { url: "https://xrpc.niessen.dev/docs/appearance/" }))
          }
        >
          guide lists them all
        </button>
        . If a rule hides everything, press Shift F8 to remove your CSS.
      </p>
      {request ? (
        <p id="css-issue" className="field-issue">
          Not applied, because it would load something from outside: {request}. Put pictures and
          fonts in with a data: address.
        </p>
      ) : null}
      <textarea
        className="input css"
        aria-label="Your own CSS"
        aria-invalid={request ? true : undefined}
        aria-describedby={request ? "css-issue" : undefined}
        spellCheck={false}
        rows={9}
        placeholder={":root {\n  --x-accent: #ffd400;\n}"}
        value={css}
        onChange={(event) => setCss(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Tab" || event.shiftKey) return;
          event.preventDefault();
          const { selectionStart: start, selectionEnd: end } = event.currentTarget;
          event.currentTarget.setRangeText("  ", start, end, "end");
          setCss(event.currentTarget.value);
        }}
      />
    </Group>
  );
}

export function Appearance() {
  const theme = useTheme((state) => state.theme);
  const plain = JSON.stringify(theme) === JSON.stringify(defaultTheme);
  return (
    <>
      <PageHead
        title="Appearance"
        text="Everything applies at once, to the whole app."
        actions={
          <>
            <Button
              kind="ghost"
              disabled={plain}
              onClick={(event) => {
                const before = theme;
                revealTheme(defaultTheme, event);
                toast("Back to the start", {
                  action: { label: "Undo", run: () => revealTheme(before) },
                });
              }}
            >
              <RotateCcw /> Reset
            </Button>
            <Button onClick={importFile}>
              <FileUp /> Import
            </Button>
            <Button onClick={exportTheme}>
              <Download /> Export
            </Button>
          </>
        }
      />
      <div className="appearance">
        <Presets theme={theme} />
        <div className="appearance-groups">
          <Group title="Colour">
            <Row title="Mode" stack>
              <Segmented
                label="Mode"
                value={theme.mode}
                options={options(themeModes)}
                onChange={(mode, event) => revealTheme({ mode }, event)}
              />
            </Row>
            <Row title="Accent" text="Buttons, highlights and their shades" stack>
              <ColorField
                label="Accent"
                value={theme.accent}
                onChange={(accent) => changeTheme({ accent })}
              />
            </Row>
            <Row title="Tint" text="The colour that the greys lean towards" stack>
              <ColorField
                label="Tint"
                value={theme.tint}
                onChange={(tint) => changeTheme({ tint })}
              />
            </Row>
            <Row title="Strength of the tint">
              <Slider
                label="Strength of the tint"
                value={theme.tintStrength}
                min={0}
                max={1}
                step={0.05}
                format={percent}
                onChange={(tintStrength) => changeTheme({ tintStrength })}
              />
            </Row>
            <Row title="Contrast" text="Text stays readable at every setting">
              <Slider
                label="Contrast"
                value={theme.contrast}
                min={0}
                max={1}
                step={0.05}
                format={percent}
                onChange={(contrast) => changeTheme({ contrast })}
              />
            </Row>
          </Group>
          <Group title="Shape">
            <Row title="Corners">
              <Slider
                label="Corners"
                value={theme.radius}
                min={0}
                max={2}
                step={0.1}
                format={percent}
                onChange={(radius) => changeTheme({ radius })}
              />
            </Row>
            <Row title="Density" stack>
              <Segmented
                label="Density"
                value={theme.density}
                options={options(densities)}
                onChange={(density) => changeTheme({ density })}
              />
            </Row>
            <Row title="Navigation" text="Narrow windows always use icons" stack>
              <Segmented
                label="Navigation"
                value={theme.navigation}
                options={options(navigationStyles, { full: "With names" })}
                onChange={(navigation) => changeTheme({ navigation })}
              />
            </Row>
          </Group>
          <Group title="Type">
            <Row title="Font" stack>
              <Segmented
                label="Font"
                value={theme.font}
                options={options(interfaceFonts)}
                onChange={(font) => changeTheme({ font })}
              />
            </Row>
            <Row title="Size of the text">
              <Slider
                label="Size of the text"
                value={theme.fontScale}
                min={0.85}
                max={1.3}
                step={0.05}
                format={percent}
                onChange={(fontScale) => changeTheme({ fontScale })}
              />
            </Row>
            <Row title="Width of headings" text="Watch the one at the top">
              <Slider
                label="Width of headings"
                value={theme.displayWidth}
                min={50}
                max={150}
                step={1}
                format={(value) => `${value} %`}
                onChange={(displayWidth) => changeTheme({ displayWidth })}
              />
            </Row>
          </Group>
          <Group title="Backdrop">
            <Row title="Kind" stack>
              <Segmented
                label="Backdrop"
                value={theme.backdrop}
                options={options(backdrops)}
                onChange={(backdrop) => changeTheme({ backdrop })}
              />
            </Row>
            <Row title="Strength">
              <Slider
                label="Strength of the backdrop"
                value={theme.backdropStrength}
                min={0}
                max={1}
                step={0.05}
                format={percent}
                onChange={(backdropStrength) => changeTheme({ backdropStrength })}
              />
            </Row>
          </Group>
          <Group title="Motion">
            <Row title="Amount" text="Calm fades, without things moving around" stack>
              <Segmented
                label="Motion"
                value={theme.motion}
                options={options(motionLevels)}
                onChange={(motion) => changeTheme({ motion })}
              />
            </Row>
            <Row title="Speed">
              <Slider
                label="Speed of motion"
                value={theme.motionSpeed}
                min={0.5}
                max={2}
                step={0.1}
                format={percent}
                onChange={(motionSpeed) => changeTheme({ motionSpeed })}
              />
            </Row>
          </Group>
          <CustomCss theme={theme} />
        </div>
      </div>
    </>
  );
}
