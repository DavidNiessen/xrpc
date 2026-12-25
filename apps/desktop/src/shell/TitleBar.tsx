import { Pause, Play, Search } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { TitleButton } from "~/bindings/TitleButton";
import { backend, call } from "~/lib/backend";
import { attempt, set, useStore } from "~/lib/store";
import { IconButton } from "~/ui";
import { Mark } from "./Mark";

const { platform } = backend.start;
const names = { minimize: "Minimise", maximize: "Maximise", close: "Close" };

const glyphs = {
  minimize: "M0 5h10",
  maximize: "M.5.5h9v9h-9z",
  restore: "M2.5 2.5V.5h7v7h-2M.5 2.5h7v7h-7z",
  close: "M.5.5l9 9M9.5.5l-9 9",
  pause: "M2.5 0v10M7.5 0v10",
  resume: "M1.5.8l7.5 4.2-7.5 4.2z",
};

/** The symbols are drawn as each system draws them: hairlines on Windows, bolder on Linux. */
function Glyph({ name }: { name: keyof typeof glyphs }) {
  return (
    <svg viewBox="0 0 10 10" aria-hidden="true">
      <path d={glyphs[name]} />
    </svg>
  );
}

function WindowButtons({ buttons, maximized }: { buttons: TitleButton[]; maximized: boolean }) {
  const maximize = useRef<HTMLButtonElement>(null);
  const [state, setState] = useState<"hover" | "active" | null>(null);

  useEffect(() => {
    if (platform.os !== "windows") return;
    void backend.listen("maximize-button", setState);
  }, []);

  // Windows offers its snap layouts where this button is, so it has to know the place.
  useLayoutEffect(() => {
    const button = maximize.current;
    if (platform.os !== "windows" || !button) return;
    let last = "";
    const report = () => {
      const { x, y, width, height } = button.getBoundingClientRect();
      const area: [number, number, number, number] = [x, y, width, height];
      if (area.join() === last) return;
      last = area.join();
      void call("set_maximize_area", { area });
    };
    report();
    // The button moves with the width of the bar, and changes with styles that come late.
    const observer = new ResizeObserver(report);
    for (const element of [button, button.closest("header")])
      if (element) observer.observe(element);
    return () => {
      observer.disconnect();
      void call("set_maximize_area", { area: null });
    };
  }, []);

  if (!buttons.length) return null;
  const run = {
    minimize: backend.window.minimize,
    maximize: backend.window.toggleMaximize,
    close: backend.window.close,
  };
  return (
    <div className="window-buttons">
      {buttons.map((button) => (
        <button
          key={button}
          ref={button === "maximize" ? maximize : undefined}
          type="button"
          className="title-button"
          // The keyboard reaches the same through the menu of the window.
          tabIndex={-1}
          data-button={button}
          data-state={button === "maximize" ? (state ?? undefined) : undefined}
          aria-label={button === "maximize" && maximized ? "Restore" : names[button]}
          onClick={run[button]}
        >
          <Glyph name={button === "maximize" && maximized ? "restore" : button} />
        </button>
      ))}
    </div>
  );
}

export function TitleBar({ maximized }: { maximized: boolean }) {
  const paused = useStore((state) => state.snapshot.paused);
  const native = useStore((state) => state.snapshot.settings.nativeFrame);
  const onboarded = useStore((state) => state.snapshot.settings.onboarded);
  const own = !native && platform.os !== "macos";
  const mac = platform.os === "macos";
  const pause = {
    label: paused ? "Show my presence again" : "Pause: show nothing for now",
    "aria-pressed": paused,
    onClick: () => attempt(call("set_paused", { paused: !paused })),
  };
  return (
    <header className="title-bar" data-tauri-drag-region>
      {own ? <WindowButtons buttons={platform.left} maximized={maximized} /> : null}
      <div className="title-brand" data-tauri-drag-region>
        <Mark live={!paused} />
        <span data-tauri-drag-region>xrpc</span>
      </div>
      {onboarded ? (
        <>
          {" "}
          <button type="button" className="title-search" onClick={() => set({ palette: true })}>
            <Search aria-hidden="true" />
            <span>Search and commands</span>
            <kbd>{mac ? "⌘K" : "Ctrl K"}</kbd>
          </button>
          <div className="title-end" data-tauri-drag-region>
            {own ? (
              // It stands in line with the buttons of the window, so it is one of them.
              <IconButton {...pause} className="title-button">
                <Glyph name={paused ? "resume" : "pause"} />
              </IconButton>
            ) : (
              <IconButton {...pause}>{paused ? <Play /> : <Pause />}</IconButton>
            )}
          </div>
        </>
      ) : null}
      {own ? <WindowButtons buttons={platform.right} maximized={maximized} /> : null}
    </header>
  );
}
