import { Pause, Play, Search } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { TitleButton } from "~/bindings/TitleButton";
import { backend, call } from "~/lib/backend";
import { attempt, set, useStore } from "~/lib/store";
import { IconButton } from "~/ui";
import { Mark } from "./Mark";

const { platform } = backend.start;
const names = { minimize: "Minimise", maximize: "Maximise", close: "Close" };

/** The symbols are drawn as each system draws them: hairlines on Windows, bolder on Linux. */
function Glyph({ button, maximized }: { button: TitleButton; maximized: boolean }) {
  const path = {
    minimize: "M0 5h10",
    maximize: maximized ? "M2.5 2.5V.5h7v7h-2M.5 2.5h7v7h-7z" : "M.5.5h9v9h-9z",
    close: "M.5.5l9 9M9.5.5l-9 9",
  }[button];
  return (
    <svg viewBox="0 0 10 10" aria-hidden="true">
      <path d={path} />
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
    if (platform.os !== "windows") return;
    const report = () => {
      const box = maximize.current?.getBoundingClientRect();
      const area = box ? ([box.x, box.y, box.width, box.height] as const) : null;
      void call("set_maximize_area", { area: area && [...area] });
    };
    report();
    addEventListener("resize", report);
    return () => {
      removeEventListener("resize", report);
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
          // The keyboard reaches the same through the menu of the window.
          tabIndex={-1}
          data-button={button}
          data-state={button === "maximize" ? (state ?? undefined) : undefined}
          aria-label={button === "maximize" && maximized ? "Restore" : names[button]}
          onClick={run[button]}
        >
          <Glyph button={button} maximized={maximized} />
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
  return (
    <header className="title-bar" data-tauri-drag-region>
      {own ? <WindowButtons buttons={platform.left} maximized={maximized} /> : null}
      <div className="title-brand" data-tauri-drag-region>
        <Mark />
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
            <IconButton
              label={paused ? "Show my presence again" : "Pause: show nothing for now"}
              aria-pressed={paused}
              onClick={() => attempt(call("set_paused", { paused: !paused }))}
            >
              {paused ? <Play /> : <Pause />}
            </IconButton>
          </div>
        </>
      ) : null}
      {own ? <WindowButtons buttons={platform.right} maximized={maximized} /> : null}
    </header>
  );
}
