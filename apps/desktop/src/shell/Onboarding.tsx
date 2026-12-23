import "./onboarding.css";
import { themePresets } from "@xrpc/tokens";
import { ArrowLeft, ArrowRight, PenLine, Store } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from "react";
import { createPresence } from "~/lib/actions";
import { backend, call } from "~/lib/backend";
import { go } from "~/lib/route";
import { attempt, changeSettings, set, useStore } from "~/lib/store";
import { revealTheme, useTheme } from "~/lib/theme";
import { Button, SwitchRow } from "~/ui";
import { Mark } from "./Mark";

/** Only says something when it is missing. Finding it takes a moment after the start. */
function Discord() {
  const missing = useStore(({ live }) => ["idle", "searching"].includes(live.discord.status));
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setWaited(true), 2000);
    return () => clearTimeout(timer);
  }, []);
  return (
    <p className="onboarding-missing" role="status">
      {missing && waited
        ? "Discord is not running. Start its desktop app, and xrpc finds it by itself."
        : null}
    </p>
  );
}

function Looks() {
  const accent = useTheme((state) => state.theme.accent);
  return (
    <ul className="onboarding-looks">
      {themePresets.map(({ id, name, theme }) => (
        <li key={id}>
          <button
            type="button"
            aria-pressed={(theme.accent ?? "#ff4f2b") === accent}
            style={{ "--own": theme.accent ?? "#ff4f2b" } as CSSProperties}
            onClick={(event) => {
              const base = themePresets[0]?.theme;
              revealTheme(
                {
                  mode: "system",
                  accent: "#ff4f2b",
                  tint: "#ff9a5c",
                  tintStrength: 0.35,
                  radius: 1,
                  density: "cozy",
                  font: "geist",
                  displayWidth: 118,
                  backdrop: "signal",
                  ...base,
                  ...theme,
                },
                event,
              );
            }}
          >
            <i />
            {name}
          </button>
        </li>
      ))}
    </ul>
  );
}

function Habits() {
  const autostart = useStore((state) => state.autostart);
  const settings = useStore((state) => state.snapshot.settings);
  const tray = backend.start.platform.os === "macos" ? "menu bar" : "tray";
  return (
    <div>
      <SwitchRow
        title="Start with the system"
        text={`Quietly, in the ${tray}`}
        checked={autostart}
        onChange={async (enabled) => {
          set({ autostart: enabled });
          await attempt(call("set_autostart", { enabled }));
        }}
      />
      <SwitchRow
        title={`Stay in the ${tray} when closed`}
        text="So that your presence stays, too"
        checked={settings.closeToTray}
        onChange={(closeToTray) => changeSettings({ closeToTray })}
      />
      <SwitchRow
        title="Add a “Get xrpc” button"
        text="Only where there is no other button. It helps others to find this app."
        checked={settings.promote}
        onChange={(promote) => changeSettings({ promote })}
      />
    </div>
  );
}

export function Onboarding() {
  const [step, setStep] = useState(0);
  const dialog = useRef<HTMLDivElement>(null);
  const finish = () => changeSettings({ onboarded: true });

  // biome-ignore lint/correctness/useExhaustiveDependencies: each step starts at its heading
  useEffect(() => {
    dialog.current?.focus();
  }, [step]);

  const steps: { title: string; text: string; content: ReactNode }[] = [
    {
      title: "Say it on your profile",
      text: "xrpc puts a line of your choice on your Discord profile. You write it, or a plugin fills it with what you are doing.",
      content: <Discord />,
    },
    {
      title: "Make it yours",
      text: "A look to begin with. Every colour, corner and movement can be changed later.",
      content: <Looks />,
    },
    {
      title: "Good habits",
      text: "How xrpc behaves when you are not looking.",
      content: <Habits />,
    },
    {
      title: "What comes first?",
      text: "You can do the other thing right after.",
      content: (
        <div className="onboarding-start">
          <button
            type="button"
            onClick={() => {
              void finish();
              void createPresence({ name: "My first presence" });
            }}
          >
            <PenLine aria-hidden="true" />
            <strong>Write something</strong>
            <span className="muted">Your own lines, with a picture and a button</span>
          </button>
          <button
            type="button"
            onClick={() => {
              void finish();
              go("marketplace");
            }}
          >
            <Store aria-hidden="true" />
            <strong>Pick a plugin</strong>
            <span className="muted">Music, code, games, weather and more</span>
          </button>
        </div>
      ),
    },
  ];
  const current = steps[step] as (typeof steps)[number];
  const last = step === steps.length - 1;
  return (
    <motion.div
      className="onboarding"
      role="dialog"
      aria-modal="true"
      aria-labelledby="onboarding-title"
      tabIndex={-1}
      ref={dialog}
      exit={{ opacity: 0, scale: 1.04 }}
    >
      <div
        className="onboarding-waves"
        style={{ "--step": step } as CSSProperties}
        aria-hidden="true"
      >
        <Mark />
      </div>
      <AnimatePresence mode="wait">
        <motion.div
          key={step}
          className="onboarding-step"
          initial={{ opacity: 0, x: 36 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: -36, transition: { duration: 0.14 } }}
        >
          <h1 className="display page-title" id="onboarding-title">
            <span>{current.title}</span>
          </h1>
          <p className="onboarding-text">{current.text}</p>
          {current.content}
        </motion.div>
      </AnimatePresence>
      <footer className="onboarding-foot">
        {step ? (
          <Button kind="ghost" onClick={() => setStep(step - 1)}>
            <ArrowLeft /> Back
          </Button>
        ) : (
          <Button kind="ghost" onClick={finish}>
            Skip
          </Button>
        )}
        <div
          className="onboarding-dots"
          aria-label={`Step ${step + 1} of ${steps.length}`}
          role="img"
        >
          {steps.map(({ title }, at) => (
            <i key={title} data-current={at === step ? "" : undefined} />
          ))}
        </div>
        {last ? (
          <Button kind="ghost" onClick={finish}>
            Just look around
          </Button>
        ) : (
          <Button kind="primary" onClick={() => setStep(step + 1)}>
            Next <ArrowRight />
          </Button>
        )}
      </footer>
    </motion.div>
  );
}
