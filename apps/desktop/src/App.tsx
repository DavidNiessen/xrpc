import "./shell/shell.css";
import { Tooltip } from "@base-ui/react/tooltip";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { useEffect, useState } from "react";
import { takeIntents } from "./lib/actions";
import { backend } from "./lib/backend";
import { type Page, useRoute } from "./lib/route";
import { useStore } from "./lib/store";
import { changeTheme, useTheme } from "./lib/theme";
import { Appearance } from "./pages/Appearance";
import { Marketplace } from "./pages/Marketplace";
import { Now } from "./pages/Now";
import { Plugins } from "./pages/Plugins";
import { Presences } from "./pages/Presences";
import { Settings } from "./pages/Settings";
import { Backdrop } from "./shell/Backdrop";
import { Broken } from "./shell/Broken";
import { CommandPalette } from "./shell/CommandPalette";
import { DropZone } from "./shell/DropZone";
import { ImportDialogs } from "./shell/ImportDialogs";
import { InstallDialog } from "./shell/InstallDialog";
import { Navigation } from "./shell/Navigation";
import { Onboarding } from "./shell/Onboarding";
import { setFocused } from "./shell/rest";
import { TitleBar } from "./shell/TitleBar";
import { Toasts } from "./shell/Toasts";

const views: Record<Page, () => React.ReactNode> = {
  now: Now,
  presences: Presences,
  plugins: Plugins,
  marketplace: Marketplace,
  appearance: Appearance,
  settings: Settings,
};
const { platform } = backend.start;
// Before anything is measured: the size of the window buttons depends on it.
document.documentElement.dataset.os = platform.os;

export function App() {
  const { page, parts } = useRoute();
  const { theme, motion: level } = useTheme();
  const native = useStore((state) => state.snapshot.settings.nativeFrame);
  const onboarded = useStore((state) => state.snapshot.settings.onboarded);
  const [state, setState] = useState({ maximized: false, focused: true, fullscreen: false });
  const View = views[page];

  useEffect(() => {
    backend.window.watch(setState);
    void takeIntents();
    void backend.listen("intent", takeIntents);
    const press = (event: KeyboardEvent) => {
      // The way out for a style sheet that hides everything.
      if (event.key === "F8" && event.shiftKey) changeTheme({ customCss: "" });
    };
    addEventListener("keydown", press);
    return () => removeEventListener("keydown", press);
  }, []);

  // On the root, because dialogs and menus live outside of the app.
  useEffect(() => {
    const root = document.documentElement;
    root.toggleAttribute("data-rounded", platform.rounded && !native && !state.maximized);
    root.toggleAttribute("data-focused", state.focused);
    root.toggleAttribute("data-fullscreen", state.fullscreen);
    setFocused(state.focused);
  }, [native, state]);

  const speed = theme.motionSpeed;
  return (
    <MotionConfig
      reducedMotion={level === "full" ? "never" : "always"}
      transition={
        level === "off"
          ? { duration: 0 }
          : { type: "spring", visualDuration: 0.34 / speed, bounce: 0.16 }
      }
    >
      <Tooltip.Provider delay={450}>
        <div className="app" data-rail={theme.navigation === "rail" ? "" : undefined}>
          <Backdrop />
          <TitleBar maximized={state.maximized} />
          <Navigation rail={theme.navigation === "rail"} inert={!onboarded} />
          <main className="main" key={page} inert={!onboarded}>
            <motion.div
              className="page"
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
            >
              <Broken at={parts.join("/")}>
                <View />
              </Broken>
            </motion.div>
          </main>
          <AnimatePresence>{onboarded ? null : <Onboarding key="onboarding" />}</AnimatePresence>
          <InstallDialog />
          <ImportDialogs />
          <CommandPalette />
          <DropZone />
          <Toasts />
        </div>
      </Tooltip.Provider>
    </MotionConfig>
  );
}
