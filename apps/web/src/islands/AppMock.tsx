import "./app-mock.css";
import { PresenceCard } from "@xrpc/preview";
import type { Theme } from "@xrpc/tokens";
import { useState } from "react";
import { demoPresence, type Example } from "~/lib/demo";

const pages = [
  { name: "Now", icon: "M4 6c3.5 3 3.5 9 0 12M20 6c-3.5 3-3.5 9 0 12M12 11.9v.2" },
  { name: "Presences", icon: "M5 5h14v14H5zM9 10h6M9 14h4" },
  { name: "Plugins", icon: "M9 4v5M15 4v5M6 9h12v3a6 6 0 0 1-12 0zM12 18v3" },
  { name: "Marketplace", icon: "M4 9l1.5-4h13L20 9M5 9v10h14V9M4 9h16M10 19v-5h4v5" },
  {
    name: "Appearance",
    icon: "M12 4a8 8 0 1 0 0 16c1.5 0 1.5-2 .5-3s0-2 1.5-2h2a4 4 0 0 0 4-4c0-4-3.5-7-8-7z",
  },
  { name: "Settings", icon: "M4 8h9M17 8h3M4 16h3M11 16h9M15 5.5v5M9 13.5v5" },
];

export interface MockSource {
  name: string;
  icon: string;
  text: string;
  example: Example;
}

/** The app, rebuilt from its own tokens so that it wears any theme. */
export default function AppMock({ sources, theme }: { sources: MockSource[]; theme: Theme }) {
  const [active, setActive] = useState(0);
  const [presences] = useState(() => sources.map(({ example }) => demoPresence(example)));
  return (
    <div className="mock" data-backdrop={theme.backdrop} data-navigation={theme.navigation}>
      <div className="mock-bar">
        <span>xrpc</span>
        <i />
        <i />
        <i />
      </div>
      <nav aria-label="Pages of the app, example">
        {pages.map(({ name, icon }, at) => (
          <span key={name} data-current={at === 0 ? "" : undefined}>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d={icon} />
            </svg>
            <b>{name}</b>
          </span>
        ))}
      </nav>
      <div className="mock-page">
        <div className="mock-title">
          <h3>Now</h3>
          <span className="mock-live">Connected to Discord</span>
        </div>
        <PresenceCard presence={presences[active] ?? null} />
        <ul>
          {sources.map(({ name, icon, text }, at) => (
            <li key={name} data-active={at === active ? "" : undefined}>
              <button type="button" aria-pressed={at === active} onClick={() => setActive(at)}>
                <img src={icon} alt="" width="36" height="36" loading="lazy" />
                <span>
                  <strong>{name}</strong>
                  {text}
                </span>
                <em>{at === active ? "Showing" : "Ready"}</em>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
